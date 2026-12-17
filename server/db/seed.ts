import type { DbClient } from './adapter.js';
import { config } from '../config.js';
import { generateApiKey, generateReferralCode, hashPassword, encryptSecret } from '../utils/crypto.js';
import { markInitialSetupLocked } from '../services/adminInstall.js';

const DEFAULT_SETTINGS: Record<string, string> = {
  site_name: 'StarproSMM',
  site_title: 'StarproSMM — Professional Social Media Marketing Panel',
  site_description:
    'StarproSMM is an independent, automated SMM panel for high-speed social growth, API reselling, drip-feed campaigns, and transparent analytics.',
  site_keywords: 'StarproSMM, SMM Panel, Social Media Marketing, Reseller Panel, API v2',
  tagline: 'Fast, reliable social growth infrastructure — built for creators & resellers.',
  logo_url: '/starpro-logo.svg',
  favicon_url: '/starpro-favicon.svg',
  primary_color: '#6366f1',
  accent_color: '#06b6d4',
  theme_mode: 'dark',
  default_currency: 'INR',
  exchange_rate_provider: 'open_er_api',
  contact_email: 'support@starprosmm.example',
  support_phone: '',
  whatsapp_url: '',
  telegram_url: '',
  instagram_url: '',
  footer_text: 'StarproSMM. All rights reserved.',
  maintenance_mode: '0',
  registration_enabled: '1',
  ticket_system_enabled: '1',
  email_verification_required: '0',
  referral_enabled: '1',
  referral_commission_pct: '5',
  child_panel_enabled: '1',
  child_panel_price: '25',
  transfer_funds_enabled: '1',
  recaptcha_enabled: '0',
  recaptcha_site_key: process.env.RECAPTCHA_SITE_KEY || '',
  recaptcha_secret_key_enc: process.env.RECAPTCHA_SECRET_KEY
    ? encryptSecret(process.env.RECAPTCHA_SECRET_KEY)
    : '',
  smtp_host: process.env.SMTP_HOST || '',
  smtp_port: process.env.SMTP_PORT || '587',
  smtp_user: process.env.SMTP_USER || '',
  smtp_pass_enc: process.env.SMTP_PASS ? encryptSecret(process.env.SMTP_PASS) : '',
  smtp_from: process.env.SMTP_FROM || 'no-reply@starprosmm.example',
  custom_header_html: '',
  custom_footer_html: '',
};

export async function seedDatabase(db: DbClient): Promise<void> {
  await db.transaction(async (tx) => {
    if (tx.dialect === 'postgres') {
      await tx.query('SELECT pg_advisory_xact_lock(742910422)');
    }
    await seedWithClient(tx);
  });
}

async function seedWithClient(db: DbClient): Promise<void> {
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    await db.execute(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING',
      [k, v]
    );
  }

  const currencyRow = await db.queryOne<{ c: number | string }>('SELECT COUNT(*) as c FROM currencies');
  if (Number(currencyRow?.c || 0) === 0) {
    const sql = `
      INSERT INTO currencies (
        code, name, symbol, decimal_places, symbol_position,
        rate_to_usd, rate_mode, auto_rate, manual_rate, margin_pct,
        min_deposit, max_deposit, deposit_enabled, is_default, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 1, ?, 1) ON CONFLICT (code) DO NOTHING
    `;
    await db.execute(sql, ['INR', 'Indian Rupee', '₹', 2, 'prefix', 84.5, 'auto', 84.5, 84.5, 50, 500000, 1]);
    await db.execute(sql, ['USD', 'US Dollar', '$', 2, 'prefix', 1, 'manual', 1, 1, 5, 10000, 0]);
    await db.execute(sql, ['EUR', 'Euro', '€', 2, 'prefix', 0.92, 'auto', 0.92, 0.92, 5, 10000, 0]);
    await db.execute(sql, ['GBP', 'British Pound', '£', 2, 'prefix', 0.79, 'auto', 0.79, 0.79, 5, 10000, 0]);
    await db.execute(sql, ['AED', 'UAE Dirham', 'د.إ', 2, 'prefix', 3.6725, 'auto', 3.6725, 3.6725, 20, 40000, 0]);
    await db.execute(sql, ['BDT', 'Bangladeshi Taka', '৳', 2, 'prefix', 119.5, 'auto', 119.5, 119.5, 200, 500000, 0]);
    await db.execute(sql, ['PKR', 'Pakistani Rupee', '₨', 2, 'prefix', 278.5, 'auto', 278.5, 278.5, 500, 1000000, 0]);
    await db.execute(sql, ['NPR', 'Nepalese Rupee', 'रु', 2, 'prefix', 135.2, 'auto', 135.2, 135.2, 200, 500000, 0]);
  }

  const moduleRow = await db.queryOne<{ c: number | string }>('SELECT COUNT(*) as c FROM modules');
  if (Number(moduleRow?.c || 0) === 0) {
    const sql =
      'INSERT INTO modules (key, name, description, enabled) VALUES (?, ?, ?, ?) ON CONFLICT (key) DO NOTHING';
    await db.execute(sql, ['affiliates', 'Affiliate & Referral Program', 'Earn commission on referred user deposits.', 1]);
    await db.execute(sql, ['child_panels', 'Child Panels', 'Allow users to order white-label reseller panels.', 1]);
    await db.execute(sql, ['transfer_funds', 'Transfer Funds', 'Allow peer-to-peer wallet balance transfers.', 1]);
    await db.execute(sql, ['dripfeed', 'Drip-feed Campaigns', 'Split orders into timed delivery runs.', 1]);
    await db.execute(sql, ['subscriptions', 'Auto Subscriptions', 'Automated engagement for upcoming posts.', 1]);
    await db.execute(sql, ['mass_order', 'Mass Order', 'Place bulk orders in one submission.', 1]);
    await db.execute(sql, ['blog', 'Blog & Guides', 'Publish announcements and growth articles.', 1]);
    await db.execute(sql, ['tickets', 'Support Tickets', 'Built-in ticket desk with preset subjects.', 1]);
    await db.execute(sql, ['api_v2', 'Reseller API v2', 'JSON API endpoint for automated reselling.', 1]);
  }

  const catRow = await db.queryOne<{ c: number | string }>('SELECT COUNT(*) as c FROM categories');
  if (Number(catRow?.c || 0) === 0) {
    const insCat =
      'INSERT INTO categories (name, icon, sort_order, is_active, is_secret) VALUES (?, ?, ?, 1, 0)';
    const igCat = (await db.execute(insCat, ['Instagram Growth', 'instagram', 1])).lastInsertRowid;
    const ytCat = (await db.execute(insCat, ['YouTube Promotion', 'youtube', 2])).lastInsertRowid;
    const ttCat = (await db.execute(insCat, ['TikTok Engagement', 'music', 3])).lastInsertRowid;
    const tgCat = (await db.execute(insCat, ['Telegram & Discord', 'send', 4])).lastInsertRowid;

    const insSvc = `
      INSERT INTO services (
        category_id, name, description, package_type, rate_per_1000, provider_rate,
        min_qty, max_qty, dripfeed_enabled, refill_enabled, cancel_enabled,
        speed_badge, is_featured, sort_order, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `;
    await db.execute(insSvc, [igCat, 'Instagram Followers [High Retention • 30D Refill]', 'Start: 0-1h | Speed: 5k/day | 30-day automatic refill guarantee.', 'default', 1.85, 1.1, 50, 50000, 1, 1, 1, 'Fast', 1, 1]);
    await db.execute(insSvc, [igCat, 'Instagram Custom Comments [Verified Style]', 'Provide one comment per line. Natural pacing and high stick rate.', 'custom_comments', 4.5, 2.4, 10, 2000, 0, 0, 1, 'Instant', 0, 2]);
    await db.execute(insSvc, [igCat, 'Instagram Auto-Likes Subscription [Per Post]', 'Automatically delivers likes to your future Instagram posts.', 'subscriptions', 1.4, 0.8, 50, 10000, 0, 0, 1, 'Auto', 0, 3]);
    await db.execute(insSvc, [ytCat, 'YouTube High-Retention Views [Suggested Traffic]', 'Ideal for long-form videos. Drip-feed supported for organic curves.', 'default', 2.9, 1.75, 500, 500000, 1, 1, 0, 'Steady', 1, 1]);
    await db.execute(insSvc, [ttCat, 'TikTok Starter Growth Package [1K Views + 100 Likes]', 'Fixed-price promotional bundle for new TikTok clips.', 'package', 1.25, 0.65, 1, 1, 0, 0, 0, 'Instant', 1, 1]);
    await db.execute(insSvc, [tgCat, 'Telegram Channel Members [Real-Looking Profiles]', 'Fast channel member delivery. Public channel link required.', 'default', 2.1, 1.2, 100, 100000, 1, 1, 1, 'Fast', 0, 1]);
  }

  const pmRow = await db.queryOne<{ c: number | string }>('SELECT COUNT(*) as c FROM payment_methods');
  if (Number(pmRow?.c || 0) === 0) {
    const insPm = `
      INSERT INTO payment_methods (
        name, slug, type, min_amount, max_amount, fee_pct, bonus_pct, instructions, is_active, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (slug) DO NOTHING
    `;
    await db.execute(insPm, ['Bank Transfer / Manual Deposit', 'manual-bank', 'manual_bank', 5, 10000, 0, 5, 'Transfer to the bank account below and submit your transaction reference. Admin verification credits your wallet with a 5% bonus.', 1, 1]);
    await db.execute(insPm, ['Crypto / USDT (Configure Wallet in Admin)', 'crypto-manual', 'custom', 10, 25000, 0, 3, 'Configure your own USDT TRC20/ERC20 wallet or Coinbase Commerce API key inside Admin -> Payments.', 1, 2]);
    await db.execute(insPm, ['Stripe Card Checkout (Requires Keys)', 'stripe', 'stripe', 5, 5000, 2.9, 0, 'Add your Stripe Secret & Webhook keys in Admin -> Payment Methods to enable live card checkout.', 0, 3]);
  }

  const bankRow = await db.queryOne<{ c: number | string }>('SELECT COUNT(*) as c FROM bank_accounts');
  if (Number(bankRow?.c || 0) === 0) {
    await db.execute(
      'INSERT INTO bank_accounts (bank_name, branch, account_number, iban, account_holder, is_active) VALUES (?, ?, ?, ?, ?, 1)',
      ['Configure Your Bank in Admin', 'Main Branch', '0000000000', 'CONFIGURE-IBAN-IN-ADMIN', 'StarproSMM Operations']
    );
  }

  const subjRow = await db.queryOne<{ c: number | string }>('SELECT COUNT(*) as c FROM ticket_subjects');
  if (Number(subjRow?.c || 0) === 0) {
    const insSubj = 'INSERT INTO ticket_subjects (subject, auto_reply, auto_reply_enabled) VALUES (?, ?, ?)';
    await db.execute(insSubj, ['Order Refill / Speed Inquiry', 'Please include your Order ID so our team can inspect delivery logs immediately.', 1]);
    await db.execute(insSubj, ['Payment / Add Funds Verification', 'Share your payment method, amount, and transaction reference ID.', 1]);
    await db.execute(insSubj, ['API Integration & Reselling', 'Our API v2 endpoint is available at /api/v2. Never share your secret API key.', 0]);
    await db.execute(insSubj, ['Child Panel & Custom Pricing', '', 0]);
  }

  const pageRow = await db.queryOne<{ c: number | string }>('SELECT COUNT(*) as c FROM cms_pages');
  if (Number(pageRow?.c || 0) === 0) {
    const insPage = 'INSERT INTO cms_pages (slug, title, content, is_published) VALUES (?, ?, ?, 1) ON CONFLICT (slug) DO NOTHING';
    await db.execute(insPage, [
      'faq',
      'Frequently Asked Questions',
      `<h3>What is StarproSMM?</h3>
<p>StarproSMM is an automated social media marketing platform offering instant order processing, drip-feed campaigns, subscriptions, and a full Reseller API v2.</p>
<h3>How do I place an order?</h3>
<p>Create an account, add funds using any active payment method, choose a category and service on the New Order page, enter your target link and quantity, and submit.</p>
<h3>What does Partial or Canceled mean?</h3>
<p>If an order is canceled, the full charge is automatically refunded to your StarproSMM wallet. If an order finishes Partial, the undelivered remainder is refunded proportionally.</p>
<h3>Do you offer an API for resellers?</h3>
<p>Yes! Generate or rotate your API key under Account Settings and use our standard JSON API v2 at <code>/api/v2</code>.</p>`,
    ]);
    await db.execute(insPage, [
      'terms',
      'Terms of Service & Privacy Policy',
      `<h3>1. Service Usage</h3>
<p>By registering and placing orders on StarproSMM, you agree to comply with the terms of all relevant social platforms and applicable laws.</p>
<h3>2. Payments & Refunds</h3>
<p>Deposits added to your StarproSMM balance are used exclusively for ordering platform services. Undelivered or canceled orders are refunded directly to your account balance.</p>
<h3>3. Account Security</h3>
<p>Keep your password and API key confidential. You can rotate your API key at any time from Account Settings.</p>`,
    ]);
  }

  const blogRow = await db.queryOne<{ c: number | string }>('SELECT COUNT(*) as c FROM blog_posts');
  if (Number(blogRow?.c || 0) === 0) {
    await db.execute(
      'INSERT INTO blog_posts (slug, title, excerpt, content, is_published) VALUES (?, ?, ?, ?, 1) ON CONFLICT (slug) DO NOTHING',
      [
        'welcome-to-starprosmm',
        'Welcome to StarproSMM: Built for Speed & Transparency',
        'Discover how StarproSMM delivers reliable campaign pacing, drip-feed controls, and reseller automation.',
        '<p>StarproSMM provides creators, agencies, and resellers with a unified dashboard for managing multi-network campaigns, tracking order progress in real time, and automating orders via API v2.</p><p>You can customize every service, payment gateway, and branding element directly from the Super Admin dashboard.</p>',
      ]
    );
  }

  const newsRow = await db.queryOne<{ c: number | string }>('SELECT COUNT(*) as c FROM news_updates');
  if (Number(newsRow?.c || 0) === 0) {
    await db.execute('INSERT INTO news_updates (badge, title, content) VALUES (?, ?, ?)', [
      'Launch',
      'StarproSMM Platform Live',
      'All core SMM workflows, API v2, Drip-feed, Affiliates, and Support Desk are ready. Configure your brand & payment gateways in Admin Settings.',
    ]);
  }

  const envUser = process.env.ADMIN_USERNAME?.trim();
  const envPass = process.env.ADMIN_PASSWORD?.trim();
  const envEmail = process.env.ADMIN_EMAIL?.trim() || (envUser ? `${envUser}@starprosmm.live` : '');
  if (envUser && envPass && envPass.length >= 8 && config.nodeEnv !== 'test') {
    const existing = await db.queryOne<{ id: number }>(
      'SELECT id FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)',
      [envUser, envEmail]
    );
    if (!existing) {
      await db.execute(
        `INSERT INTO users (
          username, email, password_hash, first_name, last_name, role, permissions_json,
          status, balance, api_key, currency_code, referral_code, email_verified
        ) VALUES (?, ?, ?, 'Super', 'Admin', 'superadmin', '{"all":true}', 'active', 0, ?, 'USD', ?, 1)`,
        [envUser, envEmail, hashPassword(envPass), `hashed:${generateApiKey()}`, generateReferralCode(envUser)]
      );
    } else {
      await db.execute(
        `UPDATE users
         SET role = 'superadmin',
             permissions_json = '{"all":true}',
             status = 'active',
             password_hash = ?
         WHERE id = ?`,
        [hashPassword(envPass), existing.id]
      );
    }
    await markInitialSetupLocked(db);
  }

  // If any superadmin already exists (e.g. existing deployment), ensure first-run setup is permanently locked
  const existingAdminRow = await db.queryOne<{ c: number | string }>(
    "SELECT COUNT(*) as c FROM users WHERE role = 'superadmin'"
  );
  if (Number(existingAdminRow?.c || 0) > 0) {
    await markInitialSetupLocked(db);
  }
}
