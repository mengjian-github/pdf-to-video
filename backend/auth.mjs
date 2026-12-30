// The site's own session and Google sign-in fallback handlers. They run only
// when lib/shipsite-auth.mjs returned null (its unified broker is not bound
// yet) and keep the same session contract: the shipsite_sessions table keyed
// by the SHA-256 hex of the shipsite_session cookie token.

const SESSION_COOKIE = "shipsite_session";
const SESSION_HINT_COOKIE = "shipsite_session_hint";
const STATE_COOKIE = "shipsite_google_state";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const GOOGLE_AUTH_BASE = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

function json(body, status = 200, headers = undefined) {
  const out = new Headers(headers || undefined);
  out.set("Content-Type", "application/json");
  out.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(body), { status, headers: out });
}

function cookieValues(request, name) {
  const header = request.headers.get("Cookie") ?? "";
  const out = [];
  for (const part of header.split(/;\s*/)) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) out.push(part.slice(eq + 1).trim());
  }
  return out;
}

function isBrowserNavigation(request) {
  if ((request.headers.get("X-Requested-With") ?? "").toLowerCase() === "fetch") return false;
  const mode = (request.headers.get("Sec-Fetch-Mode") ?? "").toLowerCase();
  if (mode) return mode === "navigate";
  return (request.headers.get("Accept") ?? "").includes("text/html");
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function sessionCookies(token, maxAge) {
  const attrs = `Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
  return [
    `${SESSION_COOKIE}=${token}; ${attrs}`,
    `${SESSION_HINT_COOKIE}=1; Path=/; Secure; SameSite=Lax; Max-Age=${maxAge}`,
  ];
}

function clearedCookies() {
  const cleared = `Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
  return [
    `${SESSION_COOKIE}=; ${cleared}`,
    `${SESSION_HINT_COOKIE}=; Path=/; SameSite=Lax; Max-Age=0`,
    `${STATE_COOKIE}=; ${cleared}`,
  ];
}

function googleCredentials(env) {
  const clientId = env.GOOGLE_CLIENT_ID;
  const clientSecret = env.GOOGLE_CLIENT_SECRET;
  return typeof clientId === "string" && clientId.trim() && typeof clientSecret === "string" && clientSecret.trim()
    ? { clientId: clientId.trim(), clientSecret: clientSecret.trim() }
    : null;
}

function safeDestination(raw, origin) {
  if (typeof raw !== "string" || !raw || raw.length > 400) return "/";
  try {
    const url = new URL(raw, origin);
    if (url.origin !== new URL(origin).origin) return "/";
    return url.pathname + url.search + url.hash;
  } catch {
    return "/";
  }
}

function unavailable(request, origin, reason) {
  if (isBrowserNavigation(request)) {
    return new Response(null, { status: 302, headers: { Location: new URL(`/?sign_in=${encodeURIComponent(reason)}`, origin).toString(), "Cache-Control": "no-store" } });
  }
  return json({ error: reason }, 409);
}

async function ensureSessionTable(db) {
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS shipsite_sessions (
       id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL, user_sub TEXT NOT NULL,
       user_email TEXT, expires_at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  ).run();
}

// Reads the plan/subscription a signed-in buyer holds. Optional by design:
// on a site with no sold plans yet every signed-in visitor is free.
async function planFor(db, row) {
  const { results } = await db.prepare(
    "SELECT name FROM main.sqlite_master WHERE type='table' AND name IN ('shipsite_entitlements','shipsite_pay_orders')",
  ).all();
  const names = new Set(results.map((r) => r.name));
  if (!names.has("shipsite_entitlements") || !names.has("shipsite_pay_orders")) return { plan: "free", subscription: false };
  const now = Date.now();
  const grant = await db.prepare(
    "SELECT e.plan_key, e.subscription_id, e.current_period_end, o.status AS order_status FROM main.shipsite_entitlements e " +
    "JOIN main.shipsite_pay_orders o ON o.id = e.order_id " +
    "WHERE e.user_sub = ? AND e.status = 'active' AND o.status = 'paid' AND o.user_sub = ? " +
    "ORDER BY e.updated_at DESC LIMIT 1",
  ).bind(row.user_sub, row.user_sub).first();
  if (!grant || !grant.plan_key) return { plan: "free", subscription: false };
  const period = grant.current_period_end ? Date.parse(grant.current_period_end) : NaN;
  const expired = Number.isFinite(period) && period < now;
  if (expired) return { plan: "free", subscription: false };
  return { plan: grant.plan_key, subscription: Boolean(grant.subscription_id) };
}

async function handleMe(request, env) {
  const token = cookieValues(request, SESSION_COOKIE)[0] ?? "";
  if (!token || !/^[A-Za-z0-9_-]{8,256}$/.test(token) || !env.DB) return json({ signedIn: false }, 401);
  const tokenHash = await sha256Hex(token);
  let row;
  try {
    row = await env.DB.prepare("SELECT id, user_sub, user_email, expires_at FROM shipsite_sessions WHERE token_hash = ? LIMIT 1")
      .bind(tokenHash).first();
  } catch {
    return json({ signedIn: false }, 401);
  }
  if (!row) return json({ signedIn: false }, 401);
  const expires = typeof row.expires_at === "number" ? row.expires_at : Date.parse(String(row.expires_at ?? ""));
  if (!Number.isFinite(expires) || expires <= Date.now()) {
    try { await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?").bind(tokenHash).run(); } catch { /* best effort */ }
    return json({ signedIn: false }, 401);
  }
  let name = null;
  let picture = null;
  try {
    const identity = await env.DB.prepare(
      "SELECT name, picture FROM shipsite_auth_identities WHERE user_sub = ? LIMIT 1",
    ).bind(row.user_sub).first();
    if (identity) { name = identity.name || null; picture = identity.picture || null; }
  } catch { /* identity table optional */ }
  let plan = "free";
  let subscription = false;
  try {
    ({ plan, subscription } = await planFor(env.DB, row));
  } catch { /* plan tables optional */ }
  return json({
    signedIn: true,
    user: { email: row.user_email ?? null, name: name ?? (row.user_email ? row.user_email.split("@")[0] : null), picture },
    plan,
    subscription,
  }, 200);
}

async function handleLogout(request, env) {
  const token = cookieValues(request, SESSION_COOKIE)[0] ?? "";
  if (token && env.DB) {
    try {
      const tokenHash = await sha256Hex(token);
      await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?").bind(tokenHash).run();
    } catch { /* best-effort session cleanup */ }
  }
  if (isBrowserNavigation(request)) {
    const headers = new Headers({ Location: "/", "Cache-Control": "no-store", Pragma: "no-cache" });
    for (const cookie of clearedCookies()) headers.append("Set-Cookie", cookie);
    return new Response(null, { status: 303, headers });
  }
  const headers = new Headers();
  for (const cookie of clearedCookies()) headers.append("Set-Cookie", cookie);
  return json({ ok: true }, 200, headers);
}

// GET /api/auth/config — sign-in readiness flag only (owner-accounts.md and
// components/AccountArea.tsx read sign_in_ready).
async function handleConfig(request, env) {
  return json({ sign_in_ready: Boolean(googleCredentials(env)) }, 200);
}

// GET /api/auth/google/start — same-origin Google OAuth when the owner's
// client is configured; an explicit "sign-in unavailable" state when not.
async function handleGoogleStart(request, env) {
  const credentials = googleCredentials(env);
  if (!credentials) return unavailable(request, request.url, "google_auth_not_configured");
  const origin = new URL(request.url).origin;
  const url = new URL(request.url);
  const destination = safeDestination(url.searchParams.get("destination"), origin);
  const state = randomToken();
  const redirectUri = `${origin}/api/auth/google/callback`;
  const authorize = new URL(GOOGLE_AUTH_BASE);
  authorize.searchParams.set("client_id", credentials.clientId);
  authorize.searchParams.set("redirect_uri", redirectUri);
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("scope", "openid email profile");
  authorize.searchParams.set("state", state);
  authorize.searchParams.set("prompt", "select_account");
  const headers = new Headers({ Location: authorize.toString(), "Cache-Control": "no-store", "Set-Cookie":
    `${STATE_COOKIE}=${state}.${encodeURIComponent(destination)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600` });
  return new Response(null, { status: 303, headers });
}

function stateCookieValue(request) {
  const raw = cookieValues(request, STATE_COOKIE)[0] ?? "";
  const dot = raw.indexOf(".");
  if (dot <= 0) return null;
  return { state: raw.slice(0, dot), destination: safeDestination(decodeURIComponent(raw.slice(dot + 1)), new URL(request.url).origin) };
}

// GET /api/auth/google/callback — exchanges the code, verifies the state and
// the email, then writes one shipsite_sessions row. A failed callback never
// creates a session.
async function handleGoogleCallback(request, env) {
  const credentials = googleCredentials(env);
  const fail = () => unavailable(request, request.url, "google_auth_failed");
  if (!credentials) return unavailable(request, request.url, "google_auth_not_configured");
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const stored = stateCookieValue(request);
  if (!code || !state || !stored || state !== stored.state) return fail();
  const redirectUri = `${url.origin}/api/auth/google/callback`;
  let tokenResponse;
  try {
    tokenResponse = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    });
  } catch {
    return fail();
  }
  if (!tokenResponse.ok) return fail();
  const tokens = await tokenResponse.json().catch(() => null);
  if (!tokens?.id_token) return fail();
  const payloadPart = String(tokens.id_token).split(".")[1];
  if (!payloadPart) return fail();
  let claims;
  try {
    claims = JSON.parse(atob(payloadPart.replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return fail();
  }
  if (!claims || typeof claims.sub !== "string" || !claims.sub.trim() ||
      typeof claims.email !== "string" || !claims.email.includes("@") || claims.email_verified === false) {
    return fail();
  }
  const sub = claims.sub.trim();
  if (sub.length > 200 || /^(?:guest|anonymous|null|undefined)$/i.test(sub)) return fail();
  const token = randomToken();
  const tokenHash = await sha256Hex(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  const db = env.DB;
  try {
    await ensureSessionTable(db);
    const id = crypto.randomUUID();
    await db.prepare(
      "INSERT INTO shipsite_sessions (id, token_hash, user_sub, user_email, expires_at) VALUES (?, ?, ?, ?, ?)",
    ).bind(id, tokenHash, sub, claims.email, expiresAt).run();
    try {
      const nowMs = Date.now();
      const name = typeof claims.name === "string" ? claims.name : null;
      const picture = typeof claims.picture === "string" ? claims.picture : null;
      await db.prepare(
        "CREATE TABLE IF NOT EXISTS shipsite_auth_identities (sub TEXT PRIMARY KEY, email TEXT NOT NULL, user_sub TEXT NOT NULL, name TEXT, picture TEXT, created_at_ms INTEGER NOT NULL, updated_at_ms INTEGER NOT NULL)",
      ).run();
      await db.prepare(
        "INSERT INTO shipsite_auth_identities (sub, email, user_sub, name, picture, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT(sub) DO UPDATE SET email = excluded.email, user_sub = excluded.user_sub, name = excluded.name, picture = excluded.picture, updated_at_ms = excluded.updated_at_ms",
      ).bind(sub, claims.email, sub, name, picture, nowMs, nowMs).run();
    } catch { /* optional identity table with another schema */ }
  } catch {
    return fail();
  }
  const headers = new Headers({ Location: stored.destination, "Cache-Control": "no-store", Pragma: "no-cache" });
  for (const cookie of [...sessionCookies(token, SESSION_TTL_MS), `${STATE_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`]) {
    headers.append("Set-Cookie", cookie);
  }
  return new Response(null, { status: 303, headers });
}

// Returns a Response for the site's own /api/auth/* routes, or null when the
// path belongs to someone else.
export async function handleAuthApi(request, env) {
  const pathname = new URL(request.url).pathname;
  if (pathname === "/api/auth/me") {
    if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
    try { return await handleMe(request, env); } catch { return json({ signedIn: false }, 500); }
  }
  if (pathname === "/api/auth/logout") {
    if (request.method !== "GET" && request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    try { return await handleLogout(request, env); } catch { return json({ ok: false }, 500); }
  }
  if (pathname === "/api/auth/config") {
    if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
    return handleConfig(request, env);
  }
  if (pathname === "/api/auth/google/start") {
    if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
    return handleGoogleStart(request, env);
  }
  if (pathname === "/api/auth/google/callback") {
    if (request.method !== "GET") return json({ error: "method_not_allowed" }, 405);
    return handleGoogleCallback(request, env);
  }
  return null;
}
