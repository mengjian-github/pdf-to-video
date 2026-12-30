// The payment handler: GET /api/pay/plan (bare, no auth) and POST
// /api/pay/webhook (Stripe signature verified here), plus the shared
// fulfillStripeEvent that the platform relay also calls (its event arrives
// already verified — no signature work inside).

const PROJECT_META = "shipsite_project_id";

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
}

function db(env) {
  if (!env.DB) throw new Error("db_unbound");
  return env.DB;
}

// ---------------------------------------------------------------------------
// GET /api/pay/plan — bare endpoint, no auth. Answers the plan an anonymous or
// signed-in visitor may use. This site sells nothing while sales are paused,
// so plans is the empty contract and paid is false; it never invents tiers.
// ---------------------------------------------------------------------------
export async function handlePayPlan(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/pay/plan" || request.method !== "GET") return null;
  // No pricing contract tiers exist yet, so there is nothing to look up:
  // answer the bare contract honestly.
  return json({ paid: false, plan: null, limits: {}, plans: {} });
}

// ---------------------------------------------------------------------------
// Stripe signature verification (no SDK): Stripe-Signature: t=...,v1=...
// over `${t}.${rawBody}` with HMAC-SHA-256 of STRIPE_WEBHOOK_SECRET.
// ---------------------------------------------------------------------------
function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function verifyStripeSignature(rawBody, signatureHeader, secret) {
  const parts = Object.fromEntries(String(signatureHeader ?? "").split(",").map((p) => p.split("=").map((s) => s.trim())));
  const timestamp = parts.t;
  const given = parts.v1;
  if (!timestamp || !given) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${rawBody}`));
  const hex = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return timingSafeEqual(hex, given);
}

// ---------------------------------------------------------------------------
// POST /api/pay/webhook — verifies STRIPE_WEBHOOK_SECRET, then fulfills.
// ---------------------------------------------------------------------------
export async function handlePayWebhook(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== "/api/pay/webhook") return null;
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const secret = env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return json({ error: "webhook_secret_missing" }, 409);
  const rawBody = await request.text();
  const ok = await verifyStripeSignature(rawBody, request.headers.get("Stripe-Signature"), secret);
  if (!ok) return json({ error: "invalid_signature" }, 400);
  let event;
  try { event = JSON.parse(rawBody); } catch { return json({ error: "invalid_payload" }, 400); }
  await fulfillStripeEvent(event, env);
  return json({ received: true });
}

// ---------------------------------------------------------------------------
// fulfillStripeEvent(event, env) — an ALREADY VERIFIED Stripe event (from
// /api/pay/webhook above, or the platform relay via handleShipsiteRelay).
// Returns {received:true} only after the DB writes commit; throws on failure.
// ---------------------------------------------------------------------------
export async function fulfillStripeEvent(event, env) {
  const object = event?.data?.object ?? {};
  const type = String(event?.type ?? "");
  const metadata = object.metadata ?? object.subscription_details?.metadata ?? {};

  // A notification that names another project (or none) is acknowledged
  // without any side effect, never granted. Refund and subscription-deleted
  // events carry no checkout metadata; they are matched against this
  // project's saved orders instead, so nothing outside them is touched.
  const accountLevel = type === "charge.refunded" || type === "customer.subscription.deleted";
  if (!accountLevel && metadata[PROJECT_META] !== env.SHIPSITE_PROJECT_ID) {
    return { received: true, ignored: true };
  }

  const dbi = db(env);

  // Dedupe by Stripe event id across webhook and relay: the second delivery
  // of the same event is answered without a second grant. The insert below
  // conflicts on the primary key, so the duplicate path and the writes are
  // serialized on the events table.
  let firstDelivery = true;
  try {
    await dbi.prepare("INSERT INTO shipsite_pay_events (id, provider, type, created_at) VALUES (?, 'stripe', ?, ?)")
      .bind(String(event.id ?? ""), type, new Date().toISOString()).run();
  } catch (err) {
    // Only a real duplicate (primary-key conflict) is answered as one; any
    // other insert failure means the writes are not safe, so rethrow: the
    // caller never answers {received:true} before the writes commit.
    const msg = String((err && err.message) || err);
    if (!/UNIQUE|constraint|PRIMARY KEY/i.test(msg)) throw err;
    firstDelivery = false;
  }
  if (!firstDelivery) return { received: true, duplicate: true };

  if (type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") {
    // An unpaid session stays pending: no grant until Stripe says paid.
    if (object.payment_status !== "paid") {
      await markOrder(dbi, { checkoutSessionId: object.id }, { status: "pending" });
      return { received: true, status: "pending" };
    }
    return grantCheckoutSession(dbi, object, metadata);
  }

  if (type === "charge.refunded") {
    return revokeByPaymentIntent(dbi, object, "refunded");
  }

  if (type === "customer.subscription.deleted") {
    return revokeBySubscription(dbi, object);
  }

  // Other event kinds are acknowledged; nothing else grants or revokes.
  return { received: true };
}

async function markOrder(dbi, by, patch) {
  const sets = [];
  const values = [];
  for (const [key, value] of Object.entries(patch)) { sets.push(`${key} = ?`); values.push(value); }
  sets.push("updated_at = ?");
  values.push(new Date().toISOString());
  if (by.checkoutSessionId) {
    await dbi.prepare(`UPDATE shipsite_pay_orders SET ${sets.join(", ")} WHERE provider_checkout_session_id = ?`)
      .bind(...values, by.checkoutSessionId).run();
  } else if (by.paymentIntent) {
    await dbi.prepare(`UPDATE shipsite_pay_orders SET ${sets.join(", ")} WHERE provider_payment_intent_id = ?`)
      .bind(...values, by.paymentIntent).run();
  } else if (by.subscriptionId) {
    await dbi.prepare(`UPDATE shipsite_pay_orders SET ${sets.join(", ")} WHERE provider_subscription_id = ?`)
      .bind(...values, by.subscriptionId).run();
  }
}

// Find the saved order for a completed checkout session: by the checkout's
// metadata order_id first, then by the provider session id. A session that
// matches no order this project saved is acknowledged and never granted.
async function findOrderForSession(dbi, session, metadata) {
  let row = null;
  if (metadata.order_id) {
    row = (await dbi.prepare("SELECT * FROM shipsite_pay_orders WHERE id = ? AND provider = 'stripe' LIMIT 1").bind(String(metadata.order_id)).first());
  }
  if (!row && session.id) {
    row = (await dbi.prepare("SELECT * FROM shipsite_pay_orders WHERE provider_checkout_session_id = ? LIMIT 1").bind(String(session.id)).first());
  }
  return row;
}

async function grantCheckoutSession(dbi, session, metadata) {
  const order = await findOrderForSession(dbi, session, metadata);
  if (!order) return { received: true, unmatched: true };

  // The provider order must match this project's saved checkout: amount and
  // currency are compared against the order; a mismatched payment is left
  // ungranted and marked so a human can look at it.
  const amountMatches = order.amount_minor === null || order.amount_minor === Number(session.amount_total);
  const currencyMatches = !order.currency || String(order.currency).toLowerCase() === String(session.currency ?? "").toLowerCase();
  if (!amountMatches || !currencyMatches) {
    await markOrder(dbi, { checkoutSessionId: session.id }, { status: "mismatched" });
    return { received: true, mismatched: true };
  }

  const buyerSub = order.buyer_sub ?? (metadata.buyer_sub ? String(metadata.buyer_sub) : null);
  const subject = buyerSub ?? `stripe:${session.customer ?? session.id}`;
  const isSubscription = Boolean(session.subscription ?? order.provider_subscription_id);
  const now = new Date().toISOString();

  // Atomic, idempotent grant: the order flips pending -> paid in the same
  // statement that gates the entitlement write, so a replay (or the relay and
  // the webhook arriving together) grants once.
  const claimed = await dbi.prepare(
    "UPDATE shipsite_pay_orders SET status = 'paid', payment_id = ?, provider_payment_intent_id = ?, granted_at = ?, updated_at = ? " +
    "WHERE id = ? AND status NOT IN ('paid', 'refunded', 'canceled') RETURNING id",
  ).bind(String(session.payment_intent ?? session.payment_link ?? "checkout"), session.payment_intent ? String(session.payment_intent) : null, now, now, order.id).first();
  if (!claimed) return { received: true, duplicate: true };

  await dbi.prepare(
    "INSERT INTO shipsite_entitlements (subject, plan_key, subscription_id, current_period_end, payment_id, user_sub, order_id, mode, provider, status, updated_at) " +
    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'stripe', 'active', ?) " +
    "ON CONFLICT (subject) DO UPDATE SET plan_key = excluded.plan_key, subscription_id = excluded.subscription_id, " +
    "current_period_end = excluded.current_period_end, payment_id = excluded.payment_id, order_id = excluded.order_id, " +
    "mode = excluded.mode, status = 'active', updated_at = excluded.updated_at",
  ).bind(
    subject,
    order.plan ?? order.tier_id ?? metadata.shipsite_tier_id ?? null,
    session.subscription ? String(session.subscription) : null,
    session.expires_at ? new Date(Number(session.expires_at) * 1000).toISOString() : null,
    session.payment_intent ? String(session.payment_intent) : null,
    buyerSub,
    order.id,
    order.mode ?? (session.livemode ? "live" : "test"),
    now,
  ).run();

  return { received: true, granted: true, subscription: isSubscription };
}

async function revokeByPaymentIntent(dbi, charge, status) {
  const paymentIntent = charge.payment_intent ? String(charge.payment_intent) : null;
  if (!paymentIntent) return { received: true, ignored: true };
  const order = await dbi.prepare("SELECT * FROM shipsite_pay_orders WHERE provider_payment_intent_id = ? LIMIT 1").bind(paymentIntent).first();
  if (!order) return { received: true, unmatched: true };
  const now = new Date().toISOString();
  await dbi.batch([
    dbi.prepare("UPDATE shipsite_pay_orders SET status = ?, refunded_at = ?, updated_at = ? WHERE id = ? AND status != ?")
      .bind(status, now, now, order.id, status),
    dbi.prepare("UPDATE shipsite_entitlements SET status = 'revoked', updated_at = ? WHERE order_id = ? AND status != 'revoked'")
      .bind(now, order.id),
  ]);
  return { received: true, revoked: true };
}

async function revokeBySubscription(dbi, subscription) {
  const id = subscription.id ? String(subscription.id) : null;
  if (!id) return { received: true, ignored: true };
  const now = new Date().toISOString();
  await dbi.batch([
    dbi.prepare("UPDATE shipsite_pay_orders SET status = 'canceled', updated_at = ? WHERE provider_subscription_id = ? AND status != 'canceled'").bind(now, id),
    dbi.prepare("UPDATE shipsite_entitlements SET status = 'revoked', updated_at = ? WHERE subscription_id = ? AND status != 'revoked'").bind(now, id),
  ]);
  return { received: true, revoked: true };
}
