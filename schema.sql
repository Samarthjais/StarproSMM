-- StarproSMM PostgreSQL Schema (Neon / Supabase / Cloud PostgreSQL)
-- Run this in your PostgreSQL SQL Editor, or let the server run it automatically on first boot.

BEGIN;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS currencies (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  symbol TEXT NOT NULL,
  rate_to_usd DOUBLE PRECISION NOT NULL CHECK (rate_to_usd > 0),
  is_default INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  first_name TEXT NOT NULL DEFAULT '',
  last_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'staff', 'superadmin')),
  permissions_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  balance DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (balance >= -debit_limit),
  spent DOUBLE PRECISION NOT NULL DEFAULT 0,
  debit_limit DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (debit_limit >= 0),
  api_key TEXT NOT NULL UNIQUE,
  currency_code TEXT NOT NULL DEFAULT 'USD',
  referral_code TEXT NOT NULL UNIQUE,
  referred_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  email_verified INTEGER NOT NULL DEFAULT 1,
  verify_token_hash TEXT,
  last_login_at TEXT,
  last_login_ip TEXT,
  supabase_uid TEXT,
  created_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ip_address TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS password_resets (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS categories (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'sparkles',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  is_secret INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS providers (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  api_url TEXT NOT NULL,
  api_key_enc TEXT NOT NULL DEFAULT '',
  balance DOUBLE PRECISION NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  last_sync_at TEXT,
  created_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS services (
  id SERIAL PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  provider_id INTEGER REFERENCES providers(id) ON DELETE SET NULL,
  provider_service_id TEXT,
  name TEXT NOT NULL,
  original_service_name TEXT NOT NULL DEFAULT '',
  custom_service_name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  package_type TEXT NOT NULL DEFAULT 'default' CHECK (package_type IN ('default', 'package', 'custom_comments', 'subscriptions')),
  rate_per_1000 DOUBLE PRECISION NOT NULL CHECK (rate_per_1000 >= 0),
  provider_rate DOUBLE PRECISION NOT NULL DEFAULT 0,
  min_qty INTEGER NOT NULL DEFAULT 10 CHECK (min_qty >= 1),
  max_qty INTEGER NOT NULL DEFAULT 10000 CHECK (max_qty >= min_qty),
  dripfeed_enabled INTEGER NOT NULL DEFAULT 0,
  refill_enabled INTEGER NOT NULL DEFAULT 0,
  cancel_enabled INTEGER NOT NULL DEFAULT 0,
  speed_badge TEXT NOT NULL DEFAULT 'Fast',
  is_featured INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  sync_price INTEGER NOT NULL DEFAULT 0,
  markup_pct DOUBLE PRECISION NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS user_custom_rates (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  custom_rate DOUBLE PRECISION NOT NULL CHECK (custom_rate >= 0),
  UNIQUE(user_id, service_id)
);

CREATE TABLE IF NOT EXISTS orders (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE RESTRICT,
  provider_id INTEGER REFERENCES providers(id) ON DELETE SET NULL,
  provider_order_id TEXT,
  link TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity >= 1),
  charge DOUBLE PRECISION NOT NULL CHECK (charge >= 0),
  cost DOUBLE PRECISION NOT NULL DEFAULT 0,
  profit DOUBLE PRECISION NOT NULL DEFAULT 0,
  start_count INTEGER NOT NULL DEFAULT 0,
  remains INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'in_progress', 'completed', 'partial', 'canceled', 'refunded')),
  package_type TEXT NOT NULL DEFAULT 'default',
  comments TEXT NOT NULL DEFAULT '',
  is_dripfeed INTEGER NOT NULL DEFAULT 0,
  dripfeed_runs INTEGER NOT NULL DEFAULT 0,
  dripfeed_interval INTEGER NOT NULL DEFAULT 0,
  dripfeed_delivered INTEGER NOT NULL DEFAULT 0,
  dripfeed_status TEXT NOT NULL DEFAULT 'none' CHECK (dripfeed_status IN ('none', 'active', 'completed', 'canceled')),
  is_subscription INTEGER NOT NULL DEFAULT 0,
  sub_username TEXT NOT NULL DEFAULT '',
  sub_posts INTEGER NOT NULL DEFAULT 0,
  sub_min INTEGER NOT NULL DEFAULT 0,
  sub_max INTEGER NOT NULL DEFAULT 0,
  sub_delay INTEGER NOT NULL DEFAULT 0,
  sub_expiry TEXT,
  sub_status TEXT NOT NULL DEFAULT 'none' CHECK (sub_status IN ('none', 'active', 'paused', 'completed', 'expired', 'canceled')),
  error_message TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  updated_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS order_tasks (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task_type TEXT NOT NULL CHECK (task_type IN ('refill', 'cancel')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'completed')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  updated_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS payment_methods (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL DEFAULT 'manual_bank' CHECK (type IN ('manual_bank', 'stripe', 'coinbase', 'paypal', 'payeer', 'razorpay', 'custom')),
  min_amount DOUBLE PRECISION NOT NULL DEFAULT 1,
  max_amount DOUBLE PRECISION NOT NULL DEFAULT 10000,
  fee_pct DOUBLE PRECISION NOT NULL DEFAULT 0,
  bonus_pct DOUBLE PRECISION NOT NULL DEFAULT 0,
  instructions TEXT NOT NULL DEFAULT '',
  config_enc TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS bank_accounts (
  id SERIAL PRIMARY KEY,
  bank_name TEXT NOT NULL,
  branch TEXT NOT NULL DEFAULT '',
  account_number TEXT NOT NULL DEFAULT '',
  iban TEXT NOT NULL DEFAULT '',
  account_holder TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS payments (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  method_id INTEGER REFERENCES payment_methods(id) ON DELETE SET NULL,
  amount DOUBLE PRECISION NOT NULL CHECK (amount > 0),
  bonus_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  fee_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  total_credited DOUBLE PRECISION NOT NULL DEFAULT 0,
  transaction_ref TEXT NOT NULL DEFAULT '',
  proof_note TEXT NOT NULL DEFAULT '',
  payment_reference TEXT NOT NULL DEFAULT '',
  proof_image_data TEXT NOT NULL DEFAULT '',
  failure_reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'rejected', 'failed')),
  ip_address TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  updated_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS fund_transfers (
  id SERIAL PRIMARY KEY,
  sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  receiver_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount DOUBLE PRECISION NOT NULL CHECK (amount > 0),
  fee DOUBLE PRECISION NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS referral_clicks (
  id SERIAL PRIMARY KEY,
  referrer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ip_hash TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS referral_commissions (
  id SERIAL PRIMARY KEY,
  referrer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  referred_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  payment_id INTEGER REFERENCES payments(id) ON DELETE SET NULL,
  amount DOUBLE PRECISION NOT NULL CHECK (amount >= 0),
  status TEXT NOT NULL DEFAULT 'credited' CHECK (status IN ('credited', 'reversed')),
  created_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS ticket_subjects (
  id SERIAL PRIMARY KEY,
  subject TEXT NOT NULL,
  auto_reply TEXT NOT NULL DEFAULT '',
  auto_reply_enabled INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS tickets (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'answered', 'closed')),
  unread_by_user INTEGER NOT NULL DEFAULT 0,
  unread_by_admin INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  updated_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS ticket_messages (
  id SERIAL PRIMARY KEY,
  ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  is_staff INTEGER NOT NULL DEFAULT 0,
  staff_name TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS child_panels (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  domain TEXT NOT NULL UNIQUE,
  currency_code TEXT NOT NULL DEFAULT 'USD',
  admin_username TEXT NOT NULL,
  monthly_price DOUBLE PRECISION NOT NULL DEFAULT 25,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'suspended', 'canceled')),
  expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS cms_pages (
  id SERIAL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  is_published INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS blog_posts (
  id SERIAL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  excerpt TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  cover_image TEXT NOT NULL DEFAULT '',
  is_published INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  updated_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS news_updates (
  id SERIAL PRIMARY KEY,
  badge TEXT NOT NULL DEFAULT 'Update',
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS modules (
  id SERIAL PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS activity_logs (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  ip_address TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS guard_logs (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical')),
  details TEXT NOT NULL DEFAULT '',
  ip_address TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower ON users(LOWER(username));
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON users(LOWER(email));
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_services_category ON services(category_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status);
CREATE INDEX IF NOT EXISTS idx_tickets_user ON tickets(user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_guard_created ON guard_logs(created_at);

-- Migration v2–v5 idempotent column & table additions for full StarProSMM API V2 & auto-sync parity
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS supabase_uid TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS updated_at TEXT;
UPDATE public.users SET updated_at = created_at WHERE COALESCE(updated_at, '') = '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_supabase_uid ON public.users(supabase_uid) WHERE supabase_uid IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_users_phone ON public.users(phone) WHERE phone != '';
CREATE INDEX IF NOT EXISTS idx_users_created_at ON public.users(created_at);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

ALTER TABLE currencies ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT '';
ALTER TABLE currencies ADD COLUMN IF NOT EXISTS decimal_places INTEGER NOT NULL DEFAULT 2;
ALTER TABLE currencies ADD COLUMN IF NOT EXISTS symbol_position TEXT NOT NULL DEFAULT 'prefix';
ALTER TABLE currencies ADD COLUMN IF NOT EXISTS rate_mode TEXT NOT NULL DEFAULT 'auto';
ALTER TABLE currencies ADD COLUMN IF NOT EXISTS auto_rate DOUBLE PRECISION NOT NULL DEFAULT 1;
ALTER TABLE currencies ADD COLUMN IF NOT EXISTS manual_rate DOUBLE PRECISION NOT NULL DEFAULT 1;
ALTER TABLE currencies ADD COLUMN IF NOT EXISTS margin_pct DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE currencies ADD COLUMN IF NOT EXISTS min_deposit DOUBLE PRECISION NOT NULL DEFAULT 1;
ALTER TABLE currencies ADD COLUMN IF NOT EXISTS max_deposit DOUBLE PRECISION NOT NULL DEFAULT 100000;
ALTER TABLE currencies ADD COLUMN IF NOT EXISTS deposit_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE currencies ADD COLUMN IF NOT EXISTS rate_updated_at TEXT;

ALTER TABLE payment_methods ADD COLUMN IF NOT EXISTS supported_currencies TEXT NOT NULL DEFAULT '';

ALTER TABLE orders ADD COLUMN IF NOT EXISTS refunded_amount DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS dispatch_state TEXT NOT NULL DEFAULT 'not_needed';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS dispatch_attempts INTEGER NOT NULL DEFAULT 0;

ALTER TABLE order_tasks ADD COLUMN IF NOT EXISTS provider_task_id TEXT NOT NULL DEFAULT '';
ALTER TABLE order_tasks ADD COLUMN IF NOT EXISTS provider_status TEXT NOT NULL DEFAULT '';

ALTER TABLE providers ADD COLUMN IF NOT EXISTS auto_sync_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS sync_interval_minutes INTEGER NOT NULL DEFAULT 15;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS auto_disable_missing INTEGER NOT NULL DEFAULT 1;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS auto_import_new INTEGER NOT NULL DEFAULT 0;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS default_markup_pct DOUBLE PRECISION NOT NULL DEFAULT 25;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS last_service_sync_at TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS last_order_sync_at TEXT;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS last_sync_error TEXT NOT NULL DEFAULT '';
ALTER TABLE providers ADD COLUMN IF NOT EXISTS api_version TEXT NOT NULL DEFAULT 'auto';
ALTER TABLE providers ADD COLUMN IF NOT EXISTS detected_format TEXT NOT NULL DEFAULT '';
ALTER TABLE providers ADD COLUMN IF NOT EXISTS last_fetched_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS unavailable_service_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE providers ADD COLUMN IF NOT EXISTS last_sync_error_at TEXT;

ALTER TABLE services ADD COLUMN IF NOT EXISTS margin_type TEXT NOT NULL DEFAULT 'percentage';
ALTER TABLE services ADD COLUMN IF NOT EXISTS fixed_margin DOUBLE PRECISION NOT NULL DEFAULT 0;
ALTER TABLE services ADD COLUMN IF NOT EXISTS custom_price_locked INTEGER NOT NULL DEFAULT 0;
ALTER TABLE services ADD COLUMN IF NOT EXISTS original_service_name TEXT NOT NULL DEFAULT '';
ALTER TABLE services ADD COLUMN IF NOT EXISTS custom_service_name TEXT NOT NULL DEFAULT '';
UPDATE services SET original_service_name = name WHERE COALESCE(original_service_name, '') = '';
CREATE INDEX IF NOT EXISTS idx_services_active_category ON services(is_active, category_id, sort_order, id);
CREATE INDEX IF NOT EXISTS idx_categories_active_secret ON categories(is_active, is_secret, sort_order, id);

ALTER TABLE payments ADD COLUMN IF NOT EXISTS gateway_type TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE payments ADD COLUMN IF NOT EXISTS gateway_session_id TEXT NOT NULL DEFAULT '';
ALTER TABLE payments ADD COLUMN IF NOT EXISTS gateway_payload TEXT NOT NULL DEFAULT '';
ALTER TABLE payments ADD COLUMN IF NOT EXISTS payment_reference TEXT NOT NULL DEFAULT '';
ALTER TABLE payments ADD COLUMN IF NOT EXISTS proof_image_data TEXT NOT NULL DEFAULT '';
ALTER TABLE payments ADD COLUMN IF NOT EXISTS failure_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE payments ADD COLUMN IF NOT EXISTS original_amount DOUBLE PRECISION;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS original_currency TEXT NOT NULL DEFAULT 'USD';
ALTER TABLE payments ADD COLUMN IF NOT EXISTS exchange_rate DOUBLE PRECISION NOT NULL DEFAULT 1;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS converted_amount DOUBLE PRECISION;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS settlement_currency TEXT NOT NULL DEFAULT 'USD';
DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'payments'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE payments DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE payments
  ADD CONSTRAINT payments_status_check
  CHECK (status IN ('pending', 'completed', 'rejected', 'failed'));
UPDATE payments SET payment_reference = 'PAY-' || id::TEXT WHERE COALESCE(payment_reference, '') = '';
CREATE INDEX IF NOT EXISTS idx_payments_gateway_session ON payments(gateway_session_id) WHERE gateway_session_id != '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_payment_reference ON payments(payment_reference) WHERE payment_reference != '';
CREATE INDEX IF NOT EXISTS idx_payments_user_status ON payments(user_id, status);
CREATE INDEX IF NOT EXISTS idx_services_original_name ON services(LOWER(TRIM(original_service_name)));

CREATE TABLE IF NOT EXISTS api_keys (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT 'Default Key',
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  last_used_at TEXT,
  created_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS api_request_logs (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  api_key_id INTEGER REFERENCES api_keys(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  http_status INTEGER NOT NULL,
  ip_address TEXT NOT NULL DEFAULT '',
  duration_ms INTEGER NOT NULL DEFAULT 0,
  outcome TEXT NOT NULL DEFAULT 'ok',
  error_message TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE TABLE IF NOT EXISTS api_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS api_idempotency_keys (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  status_code INTEGER NOT NULL DEFAULT 200,
  response_json TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  UNIQUE(user_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS provider_service_mappings (
  id SERIAL PRIMARY KEY,
  provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  provider_service_id TEXT NOT NULL,
  service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  last_remote_rate DOUBLE PRECISION NOT NULL DEFAULT 0,
  is_available INTEGER NOT NULL DEFAULT 1,
  last_seen_at TEXT,
  created_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  updated_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  UNIQUE(provider_id, provider_service_id)
);

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  amount DOUBLE PRECISION NOT NULL,
  balance_before DOUBLE PRECISION NOT NULL,
  balance_after DOUBLE PRECISION NOT NULL,
  reference_type TEXT NOT NULL DEFAULT '',
  reference_id INTEGER,
  note TEXT NOT NULL DEFAULT '',
  original_amount DOUBLE PRECISION,
  original_currency TEXT NOT NULL DEFAULT 'USD',
  exchange_rate DOUBLE PRECISION NOT NULL DEFAULT 1,
  settlement_currency TEXT NOT NULL DEFAULT 'USD',
  created_at TEXT NOT NULL DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys(user_id, status);
CREATE INDEX IF NOT EXISTS idx_api_logs_user ON api_request_logs(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_api_idempotency_exp ON api_idempotency_keys(expires_at);
CREATE INDEX IF NOT EXISTS idx_provider_mappings_svc ON provider_service_mappings(service_id);
CREATE INDEX IF NOT EXISTS idx_provider_mappings_lookup ON provider_service_mappings(provider_id, provider_service_id, is_available);
CREATE INDEX IF NOT EXISTS idx_wallet_tx_user ON wallet_transactions(user_id, created_at);

-- Supabase Auth linked profiles table with Row Level Security (RLS) and auto-sync trigger
-- Runs automatically on Supabase (where auth.users exists) and safely skips on plain PostgreSQL
DO $supabase$
BEGIN
  IF to_regclass('auth.users') IS NOT NULL THEN
    CREATE TABLE IF NOT EXISTS public.profiles (
      id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
      username TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      first_name TEXT NOT NULL DEFAULT '',
      last_name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      referral_code TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'profiles' AND policyname = 'Users can view own profile'
    ) THEN
      CREATE POLICY "Users can view own profile" ON public.profiles
        FOR SELECT USING (auth.uid() = id);
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'profiles' AND policyname = 'Users can update own profile'
    ) THEN
      CREATE POLICY "Users can update own profile" ON public.profiles
        FOR UPDATE USING (auth.uid() = id) WITH CHECK (auth.uid() = id);
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'profiles' AND policyname = 'Users can insert own profile'
    ) THEN
      CREATE POLICY "Users can insert own profile" ON public.profiles
        FOR INSERT WITH CHECK (auth.uid() = id);
    END IF;

    CREATE OR REPLACE FUNCTION public.handle_new_user()
    RETURNS TRIGGER
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = public
    AS $fn$
    BEGIN
      INSERT INTO public.profiles (id, username, email, first_name, last_name, phone, referral_code, updated_at)
      VALUES (
        NEW.id,
        COALESCE(NEW.raw_user_meta_data->>'username', ''),
        COALESCE(NEW.email, ''),
        COALESCE(NEW.raw_user_meta_data->>'first_name', ''),
        COALESCE(NEW.raw_user_meta_data->>'last_name', ''),
        COALESCE(NEW.raw_user_meta_data->>'phone', ''),
        COALESCE(NEW.raw_user_meta_data->>'referral_code', ''),
        NOW()
      )
      ON CONFLICT (id) DO UPDATE SET
        username = EXCLUDED.username,
        email = EXCLUDED.email,
        first_name = EXCLUDED.first_name,
        last_name = EXCLUDED.last_name,
        phone = EXCLUDED.phone,
        referral_code = EXCLUDED.referral_code,
        updated_at = NOW();
      RETURN NEW;
    END;
    $fn$;

    DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
    CREATE TRIGGER on_auth_user_created
      AFTER INSERT ON auth.users
      FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

    -- Lock down backend tables from direct PostgREST Data API access via publishable keys;
    -- Express server connections (postgres.* / service_role) bypass RLS safely.
    ALTER TABLE public.schema_migrations ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.currencies ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.password_resets ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.providers ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.services ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.user_custom_rates ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.order_tasks ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.payment_methods ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.bank_accounts ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.fund_transfers ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.referral_clicks ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.referral_commissions ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.ticket_subjects ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.tickets ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.ticket_messages ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.child_panels ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.cms_pages ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.blog_posts ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.news_updates ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.modules ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.guard_logs ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.api_keys ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.api_request_logs ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.api_rate_limits ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.api_idempotency_keys ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.provider_service_mappings ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.wallet_transactions ENABLE ROW LEVEL SECURITY;
  END IF;
END
$supabase$;

INSERT INTO schema_migrations (version, name, applied_at)
VALUES
  (1, 'initial_starprosmm_schema', TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  (2, 'add_users_supabase_uid', TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  (3, 'add_orders_refunded_amount', TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  (4, 'add_payment_gateway_and_provider_autosync', TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  (5, 'api_v2_enterprise_system', TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  (6, 'add_funds_catalog_diagnostics_and_service_renaming', TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  (7, 'v7_catalog_performance_indexes', TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  (8, 'multi_currency_add_funds_and_fx_ledger', TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')),
  (9, 'permanent_user_persistence_hardening', TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'))
ON CONFLICT (version) DO NOTHING;

COMMIT;
