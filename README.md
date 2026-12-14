# StarproSMM

Independent, full-stack Social Media Marketing (SMM) panel built with **Node.js, TypeScript, Express, SQLite (`node:sqlite`), React, Vite, and Tailwind CSS**.

## Key Features
- **Public Storefront & Auth**: Landing + Sign In, Sign Up (with referral tracking), Password Reset, Services Catalog, FAQ, Terms, Blog, and Reseller API v2 docs.
- **User Panel**: New Order (Default, Package, Custom Comments, Drip-feed, Auto-Subscriptions), Mass Order, Order History with Refill/Cancel requests, Add Funds, Transactions, P2P Fund Transfers, Support Tickets with preset auto-replies, Affiliate Program, Child Panels, and Account/API key management.
- **Super Admin Control Center**: KPI Reports, User & RBAC Permission Management, Custom Per-User Service Pricing, Categories & Services CRUD, External SMM Provider Integration, Order Queue & Atomic Refunds, Deposit Approval (with bonuses & referral commissions), Bank Accounts & Gateways, Ticket Desk, Appearance/CMS (Logo & Favicon upload, colors, pages, blog, announcements), Module Toggles, Guard & Activity Logs, and one-click SQLite Database Backups.
- **Reseller API v2 (`/api/v2`)**: Standard JSON API (`services`, `add`, `status`, multi-order `orders`, `balance`, `refill`, `cancel`).

## Quick Start

```bash
# 1. Install dependencies
pnpm install

# 2. Configure environment variables
cp .env.example .env
# Edit .env and set strong SESSION_SECRET and ENCRYPTION_KEY values

# 3. Create your Super Admin account (or use /setup-admin on first visit)
pnpm run seed:admin -- admin you@yourdomain.com StrongPassword123

# 4. Start development servers (API on :4000 + Vite web on :5173)
pnpm run dev
```

## Production Build & Start

```bash
pnpm run build
NODE_ENV=production pnpm start
```

## Testing

```bash
pnpm run typecheck
pnpm test
```
