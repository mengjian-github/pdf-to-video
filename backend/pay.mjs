// Payment handlers: GET /api/pay/plan (bare, no auth), GET /api/pay/status and
// POST /api/pay/webhook (Stripe signature verified here). fulfillStripeEvent is
// shared with /api/pay/relay (lib/shipsite-relay.mjs) and receives an ALREADY
// VERIFIED Stripe event — it never checks signatures or relay secrets itself.

const PROJECT_META = "shipsite_project_id";
const TIER_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const PERIOD_SECONDS = { day: 86400, week: 7 * 86400, month: 30 * 86400, year: 365 * 86400 };

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function db(env) {
  if (!env.DB) throw new Error("db_unbound");
  return env.DB;
}

export async function handlePayPlan(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/pay/plan" || request.method !== "GET") return null;
  // Sales are paused (requiresBilling=false, publicSalesAllowed=false): no paid
  // plans are sold or invented here.
  return json({ paid: false, plan: null, limits: {}, plans: {} });
}

function envMode(env) {
  return env.SHIPSITE_ENVIRONMENT === "production" ? "live" : "test";
}

// Pure checkout parameter mapper used by offline fixtures with an injected mock
// provider. Never performs network calls. Rejects unknown plans, wrong billing
// periods and missing prices. Stamps project, order and tier metadata on the
// session and on subscription_data / payment_intent_data.
export function buildCheckoutSessionParams(input, contract, env = {}) {
  const projectId = input.projectId || env.SHIPSITE_PROJECT_ID;
  if (!projectId) throw new Error("missing_project");
  const rawPlans = Array.isArray(contract?.plans) ? contract.plans : [];
  const tierId = String(input.tierId || input.planId || "");
  const tier = rawPlans.find((p) => String(p.id ?? p.tier_id ?? p.key) === tierId);
  if (!tier) throw new Error("unknown_plan");

  const period = String(input.billingPeriod || input.period || tier.billing_period || tier.interval || "");
  const tierPeriod = String(tier.billing_period || tier.interval || (period ? tier[period]?.interval : "") || "");
  if (!period || (tierPeriod && period !== tierPeriod)) throw new Error("wrong_interval");

  const priceId = String(input.priceId || tier.price_id || tier.stripe_price_id || tier.prices?.[period]?.id || tier.prices?.[period] || "");
  if (!priceId) throw new Error("missing_price");

  const orderId = String(input.orderId || "");
  if (!orderId) throw new Error("missing_order_id");
  const metadata = { [PROJECT_META]: projectId, order_id: orderId, shipsite_tier_id: tierId };
  const mode = input.mode === "subscription" || tier.mode === "subscription" ? "subscription" : "payment";
  const params = {
    mode,
    line_items: [{ price: priceId, quantity: 1 }],
    metadata,
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
  };
  if (mode === "subscription") params.subscription_data = { metadata: { ...metadata } };
  else params.payment_intent_data = { metadata: { ...metadata } };
  if (input.userSub) params.client_reference_id = String(input.userSub);
  return params;
}

// ---------------------------------------------------------------------------
// Stripe-Signature verification (only /api/pay/webhook calls this).
// ---------------------------------------------------------------------------
function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function verifyStripeSignature(rawBody, signatureHeader, secret) {
  if (!secret) return false;
  const parts = String(signatureHeader ?? "").split(",").map((p) => p.split("="));
  const timestamp = parts.find((p) => p[0]?.trim() === "t")?.[1]?.trim();
  const given = parts.filter((p) => p[0]?.trim() === "v1").map((p) => p[1]?.trim());
  if (!timestamp || !given.length) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${rawBody}`));
  const expected = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return given.some((g) => timingSafeEqual(expected, g));
}

function idOf(value) {
  if (!value) return null;
  if (typeof value === "string") return value || null;
  if (typeof value === "object" && typeof value.id === "string") return value.id;
  return null;
}

function periodEndIso(session, existing, env) {
  const sub = session.subscription && typeof session.subscription === "object" ? session.subscription : null;
  const unix = sub?.current_period_end ?? sub?.items?.data?.[0]?.current_period_end ?? session.current_period_end;
  if (Number.isFinite(Number(unix)) && Number(unix) > Date.now() / 1000) {
    return new Date(Math.floor(Number(unix)) * 1000).toISOString();
  }
  if (existing?.current_period_end && Date.parse(existing.current_period_end) > Date.now()) return existing.current_period_end;
  const period = String(session.metadata?.billing_period || session.metadata?.billing_interval || "");
  const sec = PERIOD_SECONDS[period] || 365 * 86400;
  return new Date(Math.floor((Date.now() + sec * 1000) / 1000) * 1000).toISOString();
}

async function alreadyRecorded(dbi, eventId) {
  const row = await dbi.prepare("SELECT id FROM shipsite_pay_events WHERE id = ? LIMIT 1").bind(eventId).first();
  return Boolean(row);
}

async function recordEvent(dbi, eventId, type, orderId) {
  await dbi.prepare("INSERT OR IGNORE INTO shipsite_pay_events (id, provider, type, order_id, received_at) VALUES (?, 'stripe', ?, ?, ?)")
    .bind(eventId, type, orderId || "", new Date().toISOString()).run();
}

async function fulfillCheckoutSession(dbi, event, env) {
  const session = event.data?.object;
  if (!session || typeof session !== "object") return { received: true, ignored: true };
  const meta = session.metadata || {};
  if (meta[PROJECT_META] && env.SHIPSITE_PROJECT_ID && meta[PROJECT_META] !== env.SHIPSITE_PROJECT_ID) {
    return { received: true, ignored: true };
  }
  if (event.account && env.STRIPE_ACCOUNT_ID && event.account !== env.STRIPE_ACCOUNT_ID) {
    return { received: true, ignored: true };
  }
  const orderId = meta.order_id ? String(meta.order_id) : null;
  // Never infer an order from the latest pending row: a session id is not an order id.
  if (!orderId) return { received: true, ignored: true, reason: "missing_order_id" };
  if (await alreadyRecorded(dbi, event.id)) return { received: true, duplicate: true };

  const existing = await dbi.prepare("SELECT * FROM shipsite_pay_orders WHERE id = ? LIMIT 1").bind(orderId).first();
  if (existing && existing.project_id && existing.project_id !== (meta[PROJECT_META] || env.SHIPSITE_PROJECT_ID || "")) {
    throw new Error("order_project_conflict");
  }

  const projectId = meta[PROJECT_META] || env.SHIPSITE_PROJECT_ID || existing?.project_id || "";
  const isPaidEvent = event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded";
  const paid = isPaidEvent && session.payment_status === "paid";
  const now = new Date().toISOString();
  const tierId = String(meta.shipsite_tier_id || meta.tier_id || meta.plan || existing?.tier_id || "");
  const billingPeriod = String(meta.billing_period || meta.billing_interval || existing?.billing_period || "");
  const amountMinor = Number.isInteger(session.amount_total) ? session.amount_total : (existing?.amount_minor ?? null);
  const currency = String(session.currency || existing?.currency || "usd").toLowerCase();
  const customerId = idOf(session.customer) || existing?.customer_id || null;
  const paymentId = idOf(session.payment_intent) || existing?.payment_id || null;
  const subscriptionId = idOf(session.subscription) || existing?.subscription_id || null;
  const checkoutSessionId = session.id ? String(session.id) : existing?.checkout_session_id || null;
  const buyerEmail = session.customer_details?.email || session.customer_email || session.receipt_email || existing?.buyer_email || null;
  let userSub = meta.user_sub || meta.buyer_sub || existing?.user_sub || null;
  if (!userSub && session.client_reference_id && String(session.client_reference_id) !== orderId) userSub = String(session.client_reference_id);
  const mode = session.livemode === true ? "live" : session.livemode === false ? "test" : envMode(env);
  const status = paid ? "paid" : event.type === "checkout.session.async_payment_failed" ? "failed" : (existing?.status === "paid" || existing?.status === "refunded" ? existing.status : "pending");
  const periodEnd = periodEndIso(session, existing, env);
  const alreadyRefunded = existing?.status === "refunded";
  const effectiveStatus = alreadyRefunded && status === "paid" ? "refunded" : status;
  const effectivePlan = tierId || existing?.plan_key || existing?.plan || null;

  const statements = [
    dbi.prepare(
      `INSERT INTO shipsite_pay_orders
        (id, provider, project_id, mode, tier_id, plan_key, plan, billing_period, amount_minor, currency, buyer_email, user_sub, customer_id, payment_id, checkout_session_id, subscription_id, status, created_at, updated_at, granted_at, refunded_at)
       VALUES (?, 'stripe', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
       ON CONFLICT(id) DO UPDATE SET
         provider='stripe', project_id=excluded.project_id, mode=excluded.mode,
         tier_id=COALESCE(excluded.tier_id, shipsite_pay_orders.tier_id),
         plan_key=COALESCE(excluded.plan_key, shipsite_pay_orders.plan_key),
         plan=COALESCE(excluded.plan, shipsite_pay_orders.plan),
         billing_period=COALESCE(excluded.billing_period, shipsite_pay_orders.billing_period),
         amount_minor=COALESCE(excluded.amount_minor, shipsite_pay_orders.amount_minor),
         currency=excluded.currency,
         buyer_email=COALESCE(excluded.buyer_email, shipsite_pay_orders.buyer_email),
         user_sub=COALESCE(excluded.user_sub, shipsite_pay_orders.user_sub),
         customer_id=COALESCE(excluded.customer_id, shipsite_pay_orders.customer_id),
         payment_id=COALESCE(excluded.payment_id, shipsite_pay_orders.payment_id),
         checkout_session_id=COALESCE(excluded.checkout_session_id, shipsite_pay_orders.checkout_session_id),
         subscription_id=COALESCE(excluded.subscription_id, shipsite_pay_orders.subscription_id),
         status=CASE WHEN shipsite_pay_orders.status='refunded' THEN 'refunded' ELSE excluded.status END,
         updated_at=excluded.updated_at,
         granted_at=COALESCE(shipsite_pay_orders.granted_at, CASE WHEN excluded.status='paid' THEN excluded.updated_at ELSE NULL END)`,
    ).bind(
      orderId, projectId, mode, effectivePlan, effectivePlan, effectivePlan, billingPeriod || null, amountMinor, currency,
      buyerEmail, userSub, customerId, paymentId, checkoutSessionId, subscriptionId, effectiveStatus, now, now, paid ? now : null,
    ),
    dbi.prepare("INSERT OR IGNORE INTO shipsite_pay_events (id, provider, type, order_id, received_at) VALUES (?, 'stripe', ?, ?, ?)")
      .bind(event.id, event.type, orderId, now),
  ];

  let granted = false;
  const validTier = TIER_RE.test(effectivePlan || "") && effectivePlan !== "free";
  if (paid && !alreadyRefunded && validTier && userSub) {
    granted = true;
    statements.push(
      dbi.prepare(
        `INSERT INTO shipsite_entitlements
          (subject, order_id, plan_key, subscription_id, current_period_end, payment_id, user_sub, mode, provider, status, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'stripe', 'active', ?)
         ON CONFLICT(subject, order_id) DO UPDATE SET
           plan_key=excluded.plan_key, subscription_id=excluded.subscription_id, current_period_end=excluded.current_period_end,
           payment_id=excluded.payment_id, mode=excluded.mode, provider='stripe', status='active', updated_at=excluded.updated_at`,
      ).bind(`user:${userSub}`, orderId, effectivePlan, subscriptionId, periodEnd, paymentId, userSub, mode, now),
      dbi.prepare("INSERT OR IGNORE INTO shipsite_pay_effects (effect_key, order_id, event_id, created_at) VALUES (?, ?, ?, ?)")
        .bind(`checkout_paid:${checkoutSessionId || orderId}`, orderId, event.id, now),
    );
  }

  try {
    const results = await dbi.batch(statements);
    for (const r of results || []) {
      if (r && r.success === false) throw new Error(r.error || "batch statement failed");
    }
  } catch (err) {
    throw new Error(`fulfill_commit_failed: ${err?.message || String(err)}`);
  }
  return { received: true, granted, pending: !granted && effectiveStatus === "pending", subscription: Boolean(subscriptionId) };
}

async function fulfillRefund(dbi, event, env) {
  const obj = event.data?.object || {};
  if (event.type.startsWith("refund.") && obj.status && obj.status !== "succeeded") return { received: true, pending: true };
  if (event.account && env.STRIPE_ACCOUNT_ID && event.account !== env.STRIPE_ACCOUNT_ID) return { received: true, ignored: true };
  if (await alreadyRecorded(dbi, event.id)) return { received: true, duplicate: true };

  const refundId = event.type.startsWith("refund.") ? String(obj.id || event.id) : String(obj.refunds?.data?.[0]?.id || obj.id || event.id);
  const seen = await dbi.prepare("SELECT effect_key FROM shipsite_pay_effects WHERE effect_key = ? LIMIT 1").bind(`refund:${refundId}`).first();
  if (seen) {
    await recordEvent(dbi, event.id, event.type, obj.metadata?.order_id || "");
    return { received: true, duplicate: true };
  }

  const paymentId = idOf(obj.payment_intent);
  const orderId = obj.metadata?.order_id || null;
  let order = null;
  if (orderId) order = await dbi.prepare("SELECT id, project_id FROM shipsite_pay_orders WHERE id = ? LIMIT 1").bind(String(orderId)).first();
  if (!order && paymentId) order = await dbi.prepare("SELECT id, project_id FROM shipsite_pay_orders WHERE payment_id = ? LIMIT 1").bind(paymentId).first();
  if (!order) {
    await recordEvent(dbi, event.id, event.type, orderId || "");
    return { received: true, unmatched: true };
  }
  if (order.project_id && env.SHIPSITE_PROJECT_ID && order.project_id !== env.SHIPSITE_PROJECT_ID) {
    return { received: true, ignored: true };
  }

  const now = new Date().toISOString();
  const results = await dbi.batch([
    dbi.prepare("UPDATE shipsite_pay_orders SET status = 'refunded', refunded_at = ?, updated_at = ? WHERE id = ?").bind(now, now, order.id),
    dbi.prepare("UPDATE shipsite_entitlements SET status = 'revoked', updated_at = ? WHERE order_id = ?").bind(now, order.id),
    dbi.prepare("INSERT OR IGNORE INTO shipsite_pay_effects (effect_key, order_id, event_id, created_at) VALUES (?, ?, ?, ?)")
      .bind(`refund:${refundId}`, order.id, event.id, now),
    dbi.prepare("INSERT OR IGNORE INTO shipsite_pay_events (id, provider, type, order_id, received_at) VALUES (?, 'stripe', ?, ?, ?)")
      .bind(event.id, event.type, order.id, now),
  ]);
  for (const r of results || []) if (r && r.success === false) throw new Error(r.error || "refund statement failed");
  return { received: true, refunded: true, revoked: true };
}

async function fulfillSubscriptionChange(dbi, event) {
  const sub = event.data?.object || {};
  const subId = sub.id ? String(sub.id) : null;
  if (!subId) return { received: true, ignored: true };
  if (await alreadyRecorded(dbi, event.id)) return { received: true, duplicate: true };
  const canceled = event.type === "customer.subscription.deleted" || ["canceled", "unpaid", "incomplete_expired"].includes(sub.status);
  const now = new Date().toISOString();
  const statements = [
    dbi.prepare("INSERT OR IGNORE INTO shipsite_pay_events (id, provider, type, order_id, received_at) VALUES (?, 'stripe', ?, ?, ?)")
      .bind(event.id, event.type, subId, now),
  ];
  if (canceled) {
    statements.push(
      dbi.prepare("UPDATE shipsite_pay_orders SET status = 'canceled', updated_at = ? WHERE subscription_id = ? AND status != 'refunded'").bind(now, subId),
      dbi.prepare("UPDATE shipsite_entitlements SET status = 'revoked', updated_at = ? WHERE subscription_id = ? AND status != 'revoked'").bind(now, subId),
    );
  }
  const results = await dbi.batch(statements);
  for (const r of results || []) if (r && r.success === false) throw new Error(r.error || "subscription statement failed");
  return { received: true, revoked: canceled };
}

// Shared fulfillment for /api/pay/webhook (after signature verification) and
// /api/pay/relay (after handleShipsiteRelay verification). Throws on DB failure.
export async function fulfillStripeEvent(event, env) {
  if (!event || typeof event !== "object" || typeof event.type !== "string" || typeof event.id !== "string") {
    throw new Error("invalid_stripe_event");
  }
  const dbi = db(env);
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
    case "checkout.session.async_payment_failed":
      return await fulfillCheckoutSession(dbi, event, env);
    case "charge.refunded":
    case "refund.created":
    case "refund.updated":
      return await fulfillRefund(dbi, event, env);
    case "customer.subscription.deleted":
    case "customer.subscription.updated":
      return await fulfillSubscriptionChange(dbi, event);
    default:
      return { received: true, ignored: true };
  }
}

export async function handlePayApi(request, env) {
  const url = new URL(request.url);
  if (url.pathname === "/api/pay/plan") return handlePayPlan(request, env);

  if (url.pathname === "/api/pay/status" && request.method === "GET") {
    const key = env.STRIPE_SECRET_KEY || env.STRIPE_API_KEY || "";
    return json({
      keysBound: Boolean(key),
      mode: /^[sr]k_live_/.test(key) ? "live" : "test",
      project: env.SHIPSITE_PROJECT_ID || "",
      products: {},
    });
  }

  if (url.pathname === "/api/pay/webhook") {
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    if (!env.STRIPE_WEBHOOK_SECRET) return json({ received: false, error: "webhook_not_configured" }, 503);
    const raw = await request.text();
    const ok = await verifyStripeSignature(raw, request.headers.get("Stripe-Signature"), env.STRIPE_WEBHOOK_SECRET);
    if (!ok) return json({ received: false, error: "invalid_signature" }, 400);
    let event;
    try { event = JSON.parse(raw); } catch { return json({ received: false, error: "invalid_json" }, 400); }
    try {
      await fulfillStripeEvent(event, env);
    } catch (err) {
      return json({ received: false, error: "fulfillment_failed" }, 500);
    }
    return json({ received: true }, 200);
  }

  return null;
}
