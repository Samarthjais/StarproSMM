import type { DbClient } from './adapter.js';
import { nowSqlStr } from './adapter.js';
import { sha256 } from '../utils/crypto.js';

function maskKeyForPrefix(rawKey: string): string {
  const s = rawKey.trim();
  if (s.length <= 10) return `${s.slice(0, 4)}••••`;
  return `${s.slice(0, 7)}••••${s.slice(-4)}`;
}

interface Migration {
  version: number;
  name: string;
  up: (db: DbClient) => Promise<void>;
}

const migrations: Migration[] = [
  {
    version: 1,
    name: 'initial_starprosmm_schema',
    up: async (db) => {
      const isPg = db.dialect === 'postgres';
      const pk = isPg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
      const real = isPg ? 'DOUBLE PRECISION' : 'REAL';
      const nowDefault = isPg ? "DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')" : "DEFAULT (datetime('now'))";

      await db.execRaw(`
        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS currencies (
          id ${pk},
          code TEXT NOT NULL UNIQUE,
          symbol TEXT NOT NULL,
          rate_to_usd ${real} NOT NULL CHECK (rate_to_usd > 0),
          is_default INTEGER NOT NULL DEFAULT 0,
          is_active INTEGER NOT NULL DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS users (
          id ${pk},
          username TEXT NOT NULL UNIQUE,
          email TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          first_name TEXT NOT NULL DEFAULT '',
          last_name TEXT NOT NULL DEFAULT '',
          phone TEXT NOT NULL DEFAULT '',
          role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'staff', 'superadmin')),
          permissions_json TEXT NOT NULL DEFAULT '{}',
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
          balance ${real} NOT NULL DEFAULT 0 CHECK (balance >= -debit_limit),
          spent ${real} NOT NULL DEFAULT 0,
          debit_limit ${real} NOT NULL DEFAULT 0 CHECK (debit_limit >= 0),
          api_key TEXT NOT NULL UNIQUE,
          currency_code TEXT NOT NULL DEFAULT 'USD',
          referral_code TEXT NOT NULL UNIQUE,
          referred_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          email_verified INTEGER NOT NULL DEFAULT 1,
          verify_token_hash TEXT,
          last_login_at TEXT,
          last_login_ip TEXT,
          created_at TEXT NOT NULL ${nowDefault}
        );

        CREATE TABLE IF NOT EXISTS sessions (
          id TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          ip_address TEXT NOT NULL DEFAULT '',
          user_agent TEXT NOT NULL DEFAULT '',
          expires_at TEXT NOT NULL,
          created_at TEXT NOT NULL ${nowDefault}
        );

        CREATE TABLE IF NOT EXISTS password_resets (
          id ${pk},
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          token_hash TEXT NOT NULL UNIQUE,
          expires_at TEXT NOT NULL,
          used_at TEXT,
          created_at TEXT NOT NULL ${nowDefault}
        );

        CREATE TABLE IF NOT EXISTS categories (
          id ${pk},
          name TEXT NOT NULL,
          icon TEXT NOT NULL DEFAULT 'sparkles',
          sort_order INTEGER NOT NULL DEFAULT 0,
          is_active INTEGER NOT NULL DEFAULT 1,
          is_secret INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS providers (
          id ${pk},
          name TEXT NOT NULL,
          api_url TEXT NOT NULL,
          api_key_enc TEXT NOT NULL DEFAULT '',
          balance ${real} NOT NULL DEFAULT 0,
          currency TEXT NOT NULL DEFAULT 'USD',
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
          last_sync_at TEXT,
          created_at TEXT NOT NULL ${nowDefault}
        );

        CREATE TABLE IF NOT EXISTS services (
          id ${pk},
          category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
          provider_id INTEGER REFERENCES providers(id) ON DELETE SET NULL,
          provider_service_id TEXT,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          package_type TEXT NOT NULL DEFAULT 'default' CHECK (package_type IN ('default', 'package', 'custom_comments', 'subscriptions')),
          rate_per_1000 ${real} NOT NULL CHECK (rate_per_1000 >= 0),
          provider_rate ${real} NOT NULL DEFAULT 0,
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
          markup_pct ${real} NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS user_custom_rates (
          id ${pk},
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
          custom_rate ${real} NOT NULL CHECK (custom_rate >= 0),
          UNIQUE(user_id, service_id)
        );

        CREATE TABLE IF NOT EXISTS orders (
          id ${pk},
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE RESTRICT,
          provider_id INTEGER REFERENCES providers(id) ON DELETE SET NULL,
          provider_order_id TEXT,
          link TEXT NOT NULL,
          quantity INTEGER NOT NULL CHECK (quantity >= 1),
          charge ${real} NOT NULL CHECK (charge >= 0),
          cost ${real} NOT NULL DEFAULT 0,
          profit ${real} NOT NULL DEFAULT 0,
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
          created_at TEXT NOT NULL ${nowDefault},
          updated_at TEXT NOT NULL ${nowDefault}
        );

        CREATE TABLE IF NOT EXISTS order_tasks (
          id ${pk},
          order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          task_type TEXT NOT NULL CHECK (task_type IN ('refill', 'cancel')),
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'completed')),
          note TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL ${nowDefault},
          updated_at TEXT NOT NULL ${nowDefault}
        );

        CREATE TABLE IF NOT EXISTS payment_methods (
          id ${pk},
          name TEXT NOT NULL,
          slug TEXT NOT NULL UNIQUE,
          type TEXT NOT NULL DEFAULT 'manual_bank' CHECK (type IN ('manual_bank', 'stripe', 'coinbase', 'paypal', 'payeer', 'razorpay', 'custom')),
          min_amount ${real} NOT NULL DEFAULT 1,
          max_amount ${real} NOT NULL DEFAULT 10000,
          fee_pct ${real} NOT NULL DEFAULT 0,
          bonus_pct ${real} NOT NULL DEFAULT 0,
          instructions TEXT NOT NULL DEFAULT '',
          config_enc TEXT NOT NULL DEFAULT '',
          is_active INTEGER NOT NULL DEFAULT 1,
          sort_order INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS bank_accounts (
          id ${pk},
          bank_name TEXT NOT NULL,
          branch TEXT NOT NULL DEFAULT '',
          account_number TEXT NOT NULL DEFAULT '',
          iban TEXT NOT NULL DEFAULT '',
          account_holder TEXT NOT NULL,
          is_active INTEGER NOT NULL DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS payments (
          id ${pk},
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          method_id INTEGER REFERENCES payment_methods(id) ON DELETE SET NULL,
          amount ${real} NOT NULL CHECK (amount > 0),
          bonus_amount ${real} NOT NULL DEFAULT 0,
          fee_amount ${real} NOT NULL DEFAULT 0,
          total_credited ${real} NOT NULL DEFAULT 0,
          transaction_ref TEXT NOT NULL DEFAULT '',
          proof_note TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'rejected')),
          ip_address TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL ${nowDefault},
          updated_at TEXT NOT NULL ${nowDefault}
        );

        CREATE TABLE IF NOT EXISTS fund_transfers (
          id ${pk},
          sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          receiver_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          amount ${real} NOT NULL CHECK (amount > 0),
          fee ${real} NOT NULL DEFAULT 0,
          note TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL ${nowDefault}
        );

        CREATE TABLE IF NOT EXISTS referral_clicks (
          id ${pk},
          referrer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          ip_hash TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL ${nowDefault}
        );

        CREATE TABLE IF NOT EXISTS referral_commissions (
          id ${pk},
          referrer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          referred_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          payment_id INTEGER REFERENCES payments(id) ON DELETE SET NULL,
          amount ${real} NOT NULL CHECK (amount >= 0),
          status TEXT NOT NULL DEFAULT 'credited' CHECK (status IN ('credited', 'reversed')),
          created_at TEXT NOT NULL ${nowDefault}
        );

        CREATE TABLE IF NOT EXISTS ticket_subjects (
          id ${pk},
          subject TEXT NOT NULL,
          auto_reply TEXT NOT NULL DEFAULT '',
          auto_reply_enabled INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS tickets (
          id ${pk},
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          subject TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'answered', 'closed')),
          unread_by_user INTEGER NOT NULL DEFAULT 0,
          unread_by_admin INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL ${nowDefault},
          updated_at TEXT NOT NULL ${nowDefault}
        );

        CREATE TABLE IF NOT EXISTS ticket_messages (
          id ${pk},
          ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
          user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          is_staff INTEGER NOT NULL DEFAULT 0,
          staff_name TEXT NOT NULL DEFAULT '',
          message TEXT NOT NULL,
          created_at TEXT NOT NULL ${nowDefault}
        );

        CREATE TABLE IF NOT EXISTS child_panels (
          id ${pk},
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          domain TEXT NOT NULL UNIQUE,
          currency_code TEXT NOT NULL DEFAULT 'USD',
          admin_username TEXT NOT NULL,
          monthly_price ${real} NOT NULL DEFAULT 25,
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'suspended', 'canceled')),
          expires_at TEXT,
          created_at TEXT NOT NULL ${nowDefault}
        );

        CREATE TABLE IF NOT EXISTS cms_pages (
          id ${pk},
          slug TEXT NOT NULL UNIQUE,
          title TEXT NOT NULL,
          content TEXT NOT NULL DEFAULT '',
          is_published INTEGER NOT NULL DEFAULT 1,
          updated_at TEXT NOT NULL ${nowDefault}
        );

        CREATE TABLE IF NOT EXISTS blog_posts (
          id ${pk},
          slug TEXT NOT NULL UNIQUE,
          title TEXT NOT NULL,
          excerpt TEXT NOT NULL DEFAULT '',
          content TEXT NOT NULL DEFAULT '',
          cover_image TEXT NOT NULL DEFAULT '',
          is_published INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL ${nowDefault},
          updated_at TEXT NOT NULL ${nowDefault}
        );

        CREATE TABLE IF NOT EXISTS news_updates (
          id ${pk},
          badge TEXT NOT NULL DEFAULT 'Update',
          title TEXT NOT NULL,
          content TEXT NOT NULL,
          created_at TEXT NOT NULL ${nowDefault}
        );

        CREATE TABLE IF NOT EXISTS modules (
          id ${pk},
          key TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          enabled INTEGER NOT NULL DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS activity_logs (
          id ${pk},
          user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          action TEXT NOT NULL,
          details TEXT NOT NULL DEFAULT '',
          ip_address TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL ${nowDefault}
        );

        CREATE TABLE IF NOT EXISTS guard_logs (
          id ${pk},
          user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          event_type TEXT NOT NULL,
          severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical')),
          details TEXT NOT NULL DEFAULT '',
          ip_address TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL ${nowDefault}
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
      `);
    },
  },
  {
    version: 2,
    name: 'add_users_supabase_uid',
    up: async (db) => {
      if (db.dialect === 'postgres') {
        await db.execRaw(`
          ALTER TABLE users ADD COLUMN IF NOT EXISTS supabase_uid TEXT;
          CREATE UNIQUE INDEX IF NOT EXISTS idx_users_supabase_uid ON users(supabase_uid) WHERE supabase_uid IS NOT NULL;
        `);
      } else {
        const cols = await db.query<{ name: string }>('PRAGMA table_info(users)');
        if (!cols.some((c) => c.name === 'supabase_uid')) {
          await db.execRaw('ALTER TABLE users ADD COLUMN supabase_uid TEXT;');
        }
        await db.execRaw(
          'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_supabase_uid ON users(supabase_uid) WHERE supabase_uid IS NOT NULL;'
        );
      }
    },
  },
  {
    version: 3,
    name: 'add_orders_refunded_amount',
    up: async (db) => {
      if (db.dialect === 'postgres') {
        await db.execRaw(
          'ALTER TABLE orders ADD COLUMN IF NOT EXISTS refunded_amount DOUBLE PRECISION NOT NULL DEFAULT 0;'
        );
      } else {
        const cols = await db.query<{ name: string }>('PRAGMA table_info(orders)');
        if (!cols.some((c) => c.name === 'refunded_amount')) {
          await db.execRaw('ALTER TABLE orders ADD COLUMN refunded_amount REAL NOT NULL DEFAULT 0;');
        }
      }

      await db.execute(
        "UPDATE orders SET refunded_amount = charge WHERE status IN ('canceled', 'refunded') AND refunded_amount = 0"
      );

      const partials = await db.query<{
        id: number;
        charge: number;
        quantity: number;
        remains: number;
      }>(
        "SELECT id, charge, quantity, remains FROM orders WHERE status = 'partial' AND remains > 0 AND remains < quantity AND refunded_amount = 0"
      );
      for (const p of partials) {
        const refundedAmt = Number(((Number(p.remains) / Number(p.quantity)) * Number(p.charge)).toFixed(4));
        if (refundedAmt > 0) {
          await db.execute('UPDATE orders SET refunded_amount = ? WHERE id = ?', [refundedAmt, p.id]);
        }
      }
    },
  },
  {
    version: 4,
    name: 'add_payment_gateway_and_provider_autosync',
    up: async (db) => {
      if (db.dialect === 'postgres') {
        await db.execRaw(`
          ALTER TABLE providers ADD COLUMN IF NOT EXISTS auto_sync_enabled INTEGER NOT NULL DEFAULT 1;
          ALTER TABLE providers ADD COLUMN IF NOT EXISTS sync_interval_minutes INTEGER NOT NULL DEFAULT 15;
          ALTER TABLE providers ADD COLUMN IF NOT EXISTS auto_disable_missing INTEGER NOT NULL DEFAULT 1;
          ALTER TABLE providers ADD COLUMN IF NOT EXISTS auto_import_new INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE providers ADD COLUMN IF NOT EXISTS default_markup_pct DOUBLE PRECISION NOT NULL DEFAULT 25;
          ALTER TABLE providers ADD COLUMN IF NOT EXISTS last_service_sync_at TEXT;
          ALTER TABLE providers ADD COLUMN IF NOT EXISTS last_order_sync_at TEXT;
          ALTER TABLE providers ADD COLUMN IF NOT EXISTS last_sync_error TEXT NOT NULL DEFAULT '';

          ALTER TABLE payments ADD COLUMN IF NOT EXISTS gateway_type TEXT NOT NULL DEFAULT 'manual';
          ALTER TABLE payments ADD COLUMN IF NOT EXISTS gateway_session_id TEXT NOT NULL DEFAULT '';
          ALTER TABLE payments ADD COLUMN IF NOT EXISTS gateway_payload TEXT NOT NULL DEFAULT '';
          CREATE INDEX IF NOT EXISTS idx_payments_gateway_session ON payments(gateway_session_id) WHERE gateway_session_id != '';
        `);
      } else {
        const provCols = await db.query<{ name: string }>('PRAGMA table_info(providers)');
        const provHas = new Set(provCols.map((c) => c.name));
        if (!provHas.has('auto_sync_enabled')) {
          await db.execRaw('ALTER TABLE providers ADD COLUMN auto_sync_enabled INTEGER NOT NULL DEFAULT 1;');
        }
        if (!provHas.has('sync_interval_minutes')) {
          await db.execRaw('ALTER TABLE providers ADD COLUMN sync_interval_minutes INTEGER NOT NULL DEFAULT 15;');
        }
        if (!provHas.has('auto_disable_missing')) {
          await db.execRaw('ALTER TABLE providers ADD COLUMN auto_disable_missing INTEGER NOT NULL DEFAULT 1;');
        }
        if (!provHas.has('auto_import_new')) {
          await db.execRaw('ALTER TABLE providers ADD COLUMN auto_import_new INTEGER NOT NULL DEFAULT 0;');
        }
        if (!provHas.has('default_markup_pct')) {
          await db.execRaw('ALTER TABLE providers ADD COLUMN default_markup_pct REAL NOT NULL DEFAULT 25;');
        }
        if (!provHas.has('last_service_sync_at')) {
          await db.execRaw('ALTER TABLE providers ADD COLUMN last_service_sync_at TEXT;');
        }
        if (!provHas.has('last_order_sync_at')) {
          await db.execRaw('ALTER TABLE providers ADD COLUMN last_order_sync_at TEXT;');
        }
        if (!provHas.has('last_sync_error')) {
          await db.execRaw("ALTER TABLE providers ADD COLUMN last_sync_error TEXT NOT NULL DEFAULT '';");
        }

        const payCols = await db.query<{ name: string }>('PRAGMA table_info(payments)');
        const payHas = new Set(payCols.map((c) => c.name));
        if (!payHas.has('gateway_type')) {
          await db.execRaw("ALTER TABLE payments ADD COLUMN gateway_type TEXT NOT NULL DEFAULT 'manual';");
        }
        if (!payHas.has('gateway_session_id')) {
          await db.execRaw("ALTER TABLE payments ADD COLUMN gateway_session_id TEXT NOT NULL DEFAULT '';");
        }
        if (!payHas.has('gateway_payload')) {
          await db.execRaw("ALTER TABLE payments ADD COLUMN gateway_payload TEXT NOT NULL DEFAULT '';");
        }
        await db.execRaw(
          "CREATE INDEX IF NOT EXISTS idx_payments_gateway_session ON payments(gateway_session_id) WHERE gateway_session_id != '';"
        );
      }
    },
  },
  {
    version: 5,
    name: 'api_v2_enterprise_system',
    up: async (db) => {
      const isPg = db.dialect === 'postgres';
      const pk = isPg ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT';
      const real = isPg ? 'DOUBLE PRECISION' : 'REAL';
      const nowDefault = isPg
        ? "DEFAULT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')"
        : "DEFAULT (datetime('now'))";

      await db.execRaw(`
        CREATE TABLE IF NOT EXISTS api_keys (
          id ${pk},
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          label TEXT NOT NULL DEFAULT 'Default Key',
          key_prefix TEXT NOT NULL,
          key_hash TEXT NOT NULL UNIQUE,
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
          last_used_at TEXT,
          created_at TEXT NOT NULL ${nowDefault},
          revoked_at TEXT
        );

        CREATE TABLE IF NOT EXISTS api_request_logs (
          id ${pk},
          user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          api_key_id INTEGER REFERENCES api_keys(id) ON DELETE SET NULL,
          action TEXT NOT NULL,
          http_status INTEGER NOT NULL,
          ip_address TEXT NOT NULL DEFAULT '',
          duration_ms INTEGER NOT NULL DEFAULT 0,
          outcome TEXT NOT NULL DEFAULT 'ok',
          error_message TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL ${nowDefault}
        );

        CREATE TABLE IF NOT EXISTS api_rate_limits (
          bucket_key TEXT PRIMARY KEY,
          window_start INTEGER NOT NULL,
          request_count INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS api_idempotency_keys (
          id ${pk},
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          idempotency_key TEXT NOT NULL,
          request_hash TEXT NOT NULL,
          order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
          status_code INTEGER NOT NULL DEFAULT 200,
          response_json TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          created_at TEXT NOT NULL ${nowDefault},
          UNIQUE(user_id, idempotency_key)
        );

        CREATE TABLE IF NOT EXISTS provider_service_mappings (
          id ${pk},
          provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
          provider_service_id TEXT NOT NULL,
          service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
          last_remote_rate ${real} NOT NULL DEFAULT 0,
          is_available INTEGER NOT NULL DEFAULT 1,
          last_seen_at TEXT,
          created_at TEXT NOT NULL ${nowDefault},
          updated_at TEXT NOT NULL ${nowDefault},
          UNIQUE(provider_id, provider_service_id)
        );

        CREATE TABLE IF NOT EXISTS wallet_transactions (
          id ${pk},
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          type TEXT NOT NULL,
          amount ${real} NOT NULL,
          balance_before ${real} NOT NULL,
          balance_after ${real} NOT NULL,
          reference_type TEXT NOT NULL DEFAULT '',
          reference_id INTEGER,
          note TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL ${nowDefault}
        );

        CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys(user_id, status);
        CREATE INDEX IF NOT EXISTS idx_api_logs_user ON api_request_logs(user_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_api_idempotency_exp ON api_idempotency_keys(expires_at);
        CREATE INDEX IF NOT EXISTS idx_provider_mappings_svc ON provider_service_mappings(service_id);
        CREATE INDEX IF NOT EXISTS idx_wallet_tx_user ON wallet_transactions(user_id, created_at);
      `);

      if (isPg) {
        await db.execRaw(`
          ALTER TABLE providers ADD COLUMN IF NOT EXISTS api_version TEXT NOT NULL DEFAULT 'auto';
          ALTER TABLE providers ADD COLUMN IF NOT EXISTS detected_format TEXT NOT NULL DEFAULT '';

          ALTER TABLE services ADD COLUMN IF NOT EXISTS margin_type TEXT NOT NULL DEFAULT 'percentage';
          ALTER TABLE services ADD COLUMN IF NOT EXISTS fixed_margin DOUBLE PRECISION NOT NULL DEFAULT 0;
          ALTER TABLE services ADD COLUMN IF NOT EXISTS custom_price_locked INTEGER NOT NULL DEFAULT 0;

          ALTER TABLE orders ADD COLUMN IF NOT EXISTS dispatch_state TEXT NOT NULL DEFAULT 'not_needed';
          ALTER TABLE orders ADD COLUMN IF NOT EXISTS dispatch_attempts INTEGER NOT NULL DEFAULT 0;

          ALTER TABLE order_tasks ADD COLUMN IF NOT EXISTS provider_task_id TEXT NOT NULL DEFAULT '';
          ALTER TABLE order_tasks ADD COLUMN IF NOT EXISTS provider_status TEXT NOT NULL DEFAULT '';
        `);
      } else {
        const provCols = await db.query<{ name: string }>('PRAGMA table_info(providers)');
        const provHas = new Set(provCols.map((c) => c.name));
        if (!provHas.has('api_version')) {
          await db.execRaw("ALTER TABLE providers ADD COLUMN api_version TEXT NOT NULL DEFAULT 'auto';");
        }
        if (!provHas.has('detected_format')) {
          await db.execRaw("ALTER TABLE providers ADD COLUMN detected_format TEXT NOT NULL DEFAULT '';");
        }

        const svcCols = await db.query<{ name: string }>('PRAGMA table_info(services)');
        const svcHas = new Set(svcCols.map((c) => c.name));
        if (!svcHas.has('margin_type')) {
          await db.execRaw("ALTER TABLE services ADD COLUMN margin_type TEXT NOT NULL DEFAULT 'percentage';");
        }
        if (!svcHas.has('fixed_margin')) {
          await db.execRaw('ALTER TABLE services ADD COLUMN fixed_margin REAL NOT NULL DEFAULT 0;');
        }
        if (!svcHas.has('custom_price_locked')) {
          await db.execRaw('ALTER TABLE services ADD COLUMN custom_price_locked INTEGER NOT NULL DEFAULT 0;');
        }

        const ordCols = await db.query<{ name: string }>('PRAGMA table_info(orders)');
        const ordHas = new Set(ordCols.map((c) => c.name));
        if (!ordHas.has('dispatch_state')) {
          await db.execRaw("ALTER TABLE orders ADD COLUMN dispatch_state TEXT NOT NULL DEFAULT 'not_needed';");
        }
        if (!ordHas.has('dispatch_attempts')) {
          await db.execRaw('ALTER TABLE orders ADD COLUMN dispatch_attempts INTEGER NOT NULL DEFAULT 0;');
        }

        const taskCols = await db.query<{ name: string }>('PRAGMA table_info(order_tasks)');
        const taskHas = new Set(taskCols.map((c) => c.name));
        if (!taskHas.has('provider_task_id')) {
          await db.execRaw("ALTER TABLE order_tasks ADD COLUMN provider_task_id TEXT NOT NULL DEFAULT '';");
        }
        if (!taskHas.has('provider_status')) {
          await db.execRaw("ALTER TABLE order_tasks ADD COLUMN provider_status TEXT NOT NULL DEFAULT '';");
        }
      }

      // Migrate any existing plaintext user API keys into SHA-256 hashed api_keys rows
      const existingUsers = await db.query<{ id: number; api_key: string }>(
        'SELECT id, api_key FROM users'
      );
      for (const u of existingUsers) {
        const raw = String(u.api_key || '').trim();
        if (!raw || raw.startsWith('hashed:') || raw.startsWith('revoked:')) continue;
        const hash = sha256(raw);
        await db.execute(
          `INSERT INTO api_keys (user_id, label, key_prefix, key_hash, status)
           VALUES (?, 'Default Key', ?, ?, 'active')
           ON CONFLICT (key_hash) DO NOTHING`,
          [u.id, maskKeyForPrefix(raw), hash]
        );
        await db.execute('UPDATE users SET api_key = ? WHERE id = ?', [`hashed:${hash}`, u.id]);
      }

      // Backfill provider_service_mappings for all existing provider-linked services
      const linkedServices = await db.query<{
        id: number;
        provider_id: number;
        provider_service_id: string;
        provider_rate: number;
        is_active: number;
      }>(
        'SELECT id, provider_id, provider_service_id, provider_rate, is_active FROM services WHERE provider_id IS NOT NULL AND provider_service_id IS NOT NULL'
      );
      const now = nowSqlStr();
      for (const s of linkedServices) {
        await db.execute(
          `INSERT INTO provider_service_mappings (
            provider_id, provider_service_id, service_id, last_remote_rate, is_available, last_seen_at
          ) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT (provider_id, provider_service_id) DO NOTHING`,
          [s.provider_id, String(s.provider_service_id), s.id, Number(s.provider_rate || 0), s.is_active ? 1 : 0, now]
        );
      }
    },
  },
];

export async function runMigrations(db: DbClient): Promise<void> {
  const executeMigrations = async (runner: DbClient) => {
    if (runner.dialect === 'postgres') {
      await runner.query('SELECT pg_advisory_xact_lock(742910421)');
    }

    await runner.execRaw(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    const rows = await runner.query<{ version: number }>('SELECT version FROM schema_migrations');
    const applied = new Set<number>(rows.map((r) => Number(r.version)));

    for (const m of migrations) {
      if (!applied.has(m.version)) {
        await m.up(runner);
        await runner.execute(
          'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?) ON CONFLICT (version) DO NOTHING',
          [m.version, m.name, nowSqlStr()]
        );
      }
    }
  };

  await db.transaction(executeMigrations);
}
