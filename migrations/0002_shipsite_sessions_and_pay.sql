-- Session storage shared with lib/shipsite-auth.mjs (which creates the same
-- table itself when it can) and the site's own fallback session handlers.
CREATE TABLE IF NOT EXISTS shipsite_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT UNIQUE NOT NULL,
  user_sub TEXT NOT NULL,
  user_email TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_shipsite_sessions_sub ON shipsite_sessions (user_sub);

-- Orders (one row per checkout, inserted before redirect) and the grants the
-- verified Stripe webhook / owner relay settle. Column names match what
-- lib/shipsite-auth.mjs paidSubject() joins on.
CREATE TABLE IF NOT EXISTS shipsite_pay_orders (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL DEFAULT 'stripe',
  project_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  tier_id TEXT,
  plan_key TEXT,
  billing_period TEXT,
  amount_minor INTEGER,
  currency TEXT,
  buyer_email TEXT,
  user_sub TEXT,
  customer_id TEXT,
  payment_id TEXT,
  checkout_session_id TEXT,
  subscription_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  granted_at TEXT,
  refunded_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_shipsite_pay_orders_session ON shipsite_pay_orders (checkout_session_id);
CREATE INDEX IF NOT EXISTS idx_shipsite_pay_orders_payment ON shipsite_pay_orders (payment_id);
CREATE INDEX IF NOT EXISTS idx_shipsite_pay_orders_sub ON shipsite_pay_orders (subscription_id);

CREATE TABLE IF NOT EXISTS shipsite_pay_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL DEFAULT 'stripe',
  type TEXT,
  order_id TEXT,
  received_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS shipsite_entitlements (
  subject TEXT NOT NULL,
  order_id TEXT NOT NULL,
  plan_key TEXT NOT NULL,
  subscription_id TEXT,
  current_period_end TEXT,
  payment_id TEXT,
  user_sub TEXT,
  mode TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'stripe',
  status TEXT NOT NULL DEFAULT 'active',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (subject, order_id)
);
CREATE INDEX IF NOT EXISTS idx_shipsite_entitlements_sub ON shipsite_entitlements (user_sub);
