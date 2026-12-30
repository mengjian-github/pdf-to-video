-- Align pay tables with lib/shipsite-auth.mjs paidSubject (o.plan, user_sub, mode)
-- and add business-effect dedupe shared by /api/pay/webhook and /api/pay/relay.
ALTER TABLE shipsite_pay_orders ADD COLUMN plan TEXT;
UPDATE shipsite_pay_orders SET plan = plan_key WHERE plan IS NULL AND plan_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS shipsite_pay_effects (
  effect_key TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  event_id TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS shipsite_pay_orders_payment_idx ON shipsite_pay_orders (payment_id);
CREATE INDEX IF NOT EXISTS shipsite_pay_orders_sub_idx ON shipsite_pay_orders (subscription_id);
