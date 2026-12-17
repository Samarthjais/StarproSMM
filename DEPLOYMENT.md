# StarproSMM Deployment, Ownership & Operations Guide

## 1. Free Deployment on Vercel + Neon/Supabase PostgreSQL
1. Push `starpro-smm` to a GitHub repository.
2. Create a free PostgreSQL database at [neon.tech](https://neon.tech) or [supabase.com](https://supabase.com) and copy its connection string (`DATABASE_URL`) or Session Pooler parameters (`PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`).
3. Import the GitHub repo at [vercel.com](https://vercel.com) (`vercel.json` builds the frontend with `npm run build:web` and routes `/api/*` and `/uploads/*` to `api/index.ts` automatically).
4. Recommended Environment Variables in Vercel Project Settings:
   - `DATABASE_URL=<your-neon-or-supabase-postgres-url>` OR set `PGHOST=aws-1-ap-south-1.pooler.supabase.com`, `PGPORT=5432`, `PGDATABASE=postgres`, `PGUSER=postgres.rtozjlngticxogxaqfbe`, and `PGPASSWORD=<your-db-password>` (without it, Vercel boots with ephemeral `/tmp` SQLite for previews)
   - `DB_STRICT_POSTGRES=true` (optional: fail startup immediately if PostgreSQL is unreachable)
   - `SESSION_SECRET=<64-char-random-hex>` (recommended for persistent sessions across cold starts; safe runtime fallback is used if unset)
   - `ENCRYPTION_KEY=<64-char-random-hex>` (recommended for persistent encryption of provider keys & SMTP passwords; safe runtime fallback is used if unset)
   - `COOKIE_SECURE=true` (auto-detected over HTTPS as well)
   - `APP_URL=https://<your-project>.vercel.app`
   - `CORS_ORIGIN=https://<your-project>.vercel.app`
5. Deploy and open `https://<your-project>.vercel.app/admin/install` once with your `ADMIN_SETUP_TOKEN` to create your Super Admin.

## 2. Environment Variables (`.env`)
Copy `.env.example` to `.env` before running locally or deploying. Generate strong cryptographic secrets:
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```
Recommended in production (`NODE_ENV=production`):
- `SESSION_SECRET`: >= 32 chars random hex string for signing session cookies.
- `ENCRYPTION_KEY`: >= 32 chars random hex string for AES-256-GCM encryption of provider API keys, SMTP passwords, and reCAPTCHA secrets in the database.
- `APP_URL` and `CORS_ORIGIN`: Your public HTTPS domain (e.g. `https://starprosmm.com`).
- `COOKIE_SECURE=true`: Enable when served behind HTTPS / reverse proxy.
- `DB_PATH` & `BACKUP_DIR`: Persistent storage paths outside ephemeral deploy folders (for VPS/Docker SQLite deployments).

## 3. Database Schema & Migrations
Migrations live in `server/db/migrations.ts` and run automatically on server boot (`schema_migrations` tracks applied versions with PostgreSQL advisory locking so concurrent Vercel cold starts stay race-free). Clean default StarproSMM settings, currencies, modules, starter catalog, and CMS pages are seeded via `server/db/seed.ts` without any external user data or hardcoded passwords.

## 4. Super Admin Creation Procedure
Option A — **CLI**:
```bash
npm run seed:admin -- superadmin admin@yourdomain.com YourStrongPassword
```
Option B — **First-Run Web Setup**:
If no `superadmin` exists in the database, visit `/setup-admin` in the browser to create the initial Super Admin once. That route automatically locks (`403`) as soon as one `superadmin` account exists.

## 5. Backup & Recovery
- **Via Admin Dashboard**: Go to **Admin -> Logs & Backups -> Create SQLite Snapshot** and download the `.db` snapshot.
- **Via CLI**:
  ```bash
  npm run db:backup
  ```
  Snapshots are written to `BACKUP_DIR` (`./backups/` by default) using SQLite `VACUUM INTO` for consistent online hot backups.
- **Recovery**: Stop the server, replace `DB_PATH` with the desired `.db` backup file, and restart.

## 5. External Services Requiring Your Own Accounts
StarproSMM ships with zero third-party keys or original-owner integrations. Configure your own accounts for:
1. **Upstream SMM Provider(s)**: Add your own provider API URL & API key in **Admin -> Providers**.
2. **SMTP Email Provider** (for password resets & alerts): Configure in `.env` or **Admin -> Settings**.
3. **Payment Gateways & Bank Accounts**: Configure your own bank account details, crypto wallets, or Stripe/PayPal/Coinbase keys in **Admin -> Payments**.
4. **Google reCAPTCHA v2** (optional bot protection): Add your own Site Key & Secret Key in `.env` or **Admin -> Settings**.

## 6. Security Audit Summary (vs. Audited ZIP)
- **Clean-room independent codebase**: Eliminated proprietary Glycon license locks, `ionCube` binary dependencies (`Service.php`), `RkRentalPanel` references, and all original-owner domains/database dumps.
- **Removed active malware/exfiltration**: Replaced code that had Telegram bot credential exfiltration (`login.php`, `clients.php`), hardcoded `webhook.site` redirects, and insecure HTTP key fetches (`recaptcha.php`).
- **Implemented protections**: `scrypt` password hashing, HttpOnly HMAC-signed sessions, double-submit CSRF protection, rate limiting, strict `zod` input validation, parameterized SQLite queries, atomic transactions for balances/refunds, AES-256-GCM secret encryption at rest, and RBAC permission guards.
