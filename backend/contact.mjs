// POST /api/_site/contact — stores a visitor message in D1 and answers JSON.
// POST /api/_site/events — accepts the kit's aggregate event payload.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const hits = new Map(); // per-isolate rate limit: 5 messages per IP per 10 minutes
function rateLimited(ip) {
  const now = Date.now();
  const window = 10 * 60 * 1000;
  const list = (hits.get(ip) || []).filter((t) => now - t < window);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > 5;
}

function ipOf(request) {
  return request.headers.get("cf-connecting-ip") || "unknown";
}

export async function handleSiteApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (request.method !== "POST" || !path.startsWith("/api/_site/")) return null;
  if (path === "/api/_site/contact") return handleContact(request, env);
  if (path === "/api/_site/events") return handleEvents(request, env);
  return null;
}

async function handleContact(request, env) {
  if (!env.DB) {
    return json({ ok: false, error: "storage_unavailable" }, 503);
  }
  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: "invalid_body" }, 400); }
  const email = String(body?.email ?? "").trim().slice(0, 200);
  const message = String(body?.message ?? "").trim().slice(0, 5000);
  const path = String(body?.path ?? "").slice(0, 300) || null;
  if (!EMAIL_RE.test(email)) return json({ ok: false, error: "invalid_email" }, 400);
  if (!message) return json({ ok: false, error: "empty_message" }, 400);
  if (rateLimited(ipOf(request))) return json({ ok: false, error: "rate_limited" }, 429);
  try {
    await env.DB
      .prepare("CREATE TABLE IF NOT EXISTS shipsite_contact_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL, message TEXT NOT NULL, path TEXT, user_agent TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))")
      .run();
    await env.DB
      .prepare("INSERT INTO shipsite_contact_messages (email, message, path, user_agent) VALUES (?,?,?,?)")
      .bind(email, message, path, request.headers.get("user-agent")?.slice(0, 300) ?? null)
      .run();
    return json({ ok: true });
  } catch (err) {
    console.error("contact storage failed", err);
    return json({ ok: false, error: "storage_failed" }, 500);
  }
}

async function handleEvents(request, env) {
  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: "invalid_body" }, 400); }
  const events = Array.isArray(body) ? body : [body];
  if (!env.DB) return json({ ok: true });
  const stmt = env.DB.prepare("INSERT INTO shipsite_events (name, path, props) VALUES (?,?,?)");
  const batch = [];
  for (const e of events.slice(0, 50)) {
    if (!e || typeof e.name !== "string" || !e.name) continue;
    batch.push(stmt.bind(e.name.slice(0, 100), String(e.path ?? "").slice(0, 300) || null, JSON.stringify(e.props ?? {}).slice(0, 2000)));
  }
  if (batch.length) await env.DB.batch(batch);
  return json({ ok: true });
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}
