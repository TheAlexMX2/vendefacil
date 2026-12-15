CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS users (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name         TEXT NOT NULL,
  email             TEXT NOT NULL UNIQUE,
  password_hash     TEXT,
  whatsapp_phone    TEXT,
  email_verified_at TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at        TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS sessions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash        TEXT NOT NULL UNIQUE,
  user_agent        TEXT,
  ip_address        INET,
  expires_at        TIMESTAMPTZ NOT NULL,
  revoked_at        TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id, expires_at);

CREATE TABLE IF NOT EXISTS auth_tokens (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose           TEXT NOT NULL CHECK (purpose IN ('magic_link', 'password_reset')),
  token_hash        TEXT NOT NULL UNIQUE,
  expires_at        TIMESTAMPTZ NOT NULL,
  consumed_at       TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_auth_tokens_user ON auth_tokens(user_id, purpose);

CREATE TABLE IF NOT EXISTS stores (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id                  UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  brand_name                TEXT NOT NULL CHECK (char_length(brand_name) BETWEEN 2 AND 40),
  slug                      TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]{3,40}$'),
  category_title            TEXT NOT NULL DEFAULT 'Catálogo destacado',
  theme_id                  TEXT NOT NULL DEFAULT 'pine',
  theme_hex                 TEXT NOT NULL DEFAULT '#156563',
  logo_url                  TEXT,
  whatsapp_alerts_enabled   BOOLEAN NOT NULL DEFAULT false,
  custom_domain             TEXT UNIQUE,
  custom_domain_status      TEXT NOT NULL DEFAULT 'none'
                              CHECK (custom_domain_status IN ('none', 'pending_dns', 'issuing_ssl', 'active', 'error')),
  cf_custom_hostname_id     TEXT,
  status                    TEXT NOT NULL DEFAULT 'draft'
                              CHECK (status IN ('draft', 'active', 'paused', 'suspended')),
  published_at              TIMESTAMPTZ,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS products (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id          UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name              TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  description       TEXT,
  price_mxn_cents   INTEGER NOT NULL CHECK (price_mxn_cents >= 100 AND price_mxn_cents <= 99999900),
  image_url         TEXT NOT NULL,
  thumbnail_url     TEXT NOT NULL,
  sort_order        INTEGER NOT NULL DEFAULT 0,
  is_active         BOOLEAN NOT NULL DEFAULT true,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_products_store_active ON products(store_id, is_active, sort_order);

CREATE TABLE IF NOT EXISTS subscriptions (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id              UUID NOT NULL UNIQUE REFERENCES stores(id) ON DELETE RESTRICT,
  plan_code             TEXT NOT NULL DEFAULT 'lite_99_mxn',
  amount_mxn_cents      INTEGER NOT NULL DEFAULT 9900,
  mp_preapproval_id     TEXT UNIQUE,
  status                TEXT NOT NULL DEFAULT 'incomplete'
                          CHECK (status IN ('incomplete', 'authorized', 'paused', 'cancelled', 'past_due')),
  current_period_start  TIMESTAMPTZ,
  current_period_end    TIMESTAMPTZ,
  cancel_at_period_end  BOOLEAN NOT NULL DEFAULT false,
  cancelled_at          TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mercadopago_connections (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id                  UUID NOT NULL UNIQUE REFERENCES stores(id) ON DELETE CASCADE,
  mp_user_id                TEXT NOT NULL,
  access_token_encrypted    TEXT NOT NULL,
  refresh_token_encrypted   TEXT NOT NULL,
  token_expires_at          TIMESTAMPTZ NOT NULL,
  live_mode                 BOOLEAN NOT NULL DEFAULT true,
  connected_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS orders (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id              UUID NOT NULL REFERENCES stores(id) ON DELETE RESTRICT,
  order_number          TEXT NOT NULL,
  buyer_name            TEXT NOT NULL,
  buyer_email           TEXT NOT NULL,
  buyer_phone           TEXT,
  total_mxn_cents       INTEGER NOT NULL CHECK (total_mxn_cents > 0),
  payment_status        TEXT NOT NULL DEFAULT 'pending'
                          CHECK (payment_status IN ('pending', 'in_process', 'approved', 'rejected', 'cancelled', 'refunded')),
  fulfillment_status    TEXT NOT NULL DEFAULT 'new'
                          CHECK (fulfillment_status IN ('new', 'preparing', 'shipped', 'delivered', 'cancelled')),
  mp_preference_id      TEXT UNIQUE,
  mp_payment_id         TEXT UNIQUE,
  payment_method_type   TEXT,
  paid_at               TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (store_id, order_number)
);

CREATE INDEX IF NOT EXISTS idx_orders_store_created ON orders(store_id, created_at DESC);

CREATE TABLE IF NOT EXISTS order_items (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id              UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id            UUID REFERENCES products(id) ON DELETE SET NULL,
  product_name_snapshot TEXT NOT NULL,
  unit_price_mxn_cents  INTEGER NOT NULL,
  quantity              INTEGER NOT NULL CHECK (quantity >= 1 AND quantity <= 99)
);

CREATE TABLE IF NOT EXISTS notification_logs (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id            UUID NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  order_id            UUID REFERENCES orders(id) ON DELETE SET NULL,
  channel             TEXT NOT NULL CHECK (channel IN ('whatsapp', 'email')),
  recipient           TEXT NOT NULL,
  template_name       TEXT NOT NULL,
  provider_message_id TEXT,
  status              TEXT NOT NULL CHECK (status IN ('queued', 'sent', 'delivered', 'failed')),
  error_detail        TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider            TEXT NOT NULL CHECK (provider IN ('mercadopago', 'whatsapp', 'cloudflare')),
  external_event_id   TEXT NOT NULL,
  topic               TEXT NOT NULL,
  payload             JSONB NOT NULL,
  processed_at        TIMESTAMPTZ,
  status              TEXT NOT NULL DEFAULT 'received'
                        CHECK (status IN ('received', 'processed', 'ignored', 'failed')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, external_event_id)
);
