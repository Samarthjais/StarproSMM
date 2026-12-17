import { Router } from 'express';
import { getPublicSiteConfig } from '../services/settings.js';
import { getAdminInstallStatus } from '../services/adminInstall.js';
import { sha256 } from '../utils/crypto.js';
import { getClientIp } from '../middleware/auth.js';

export const publicRouter = Router();

publicRouter.get('/bootstrap', async (req, res) => {
  const [site, currencies, modules, news, adminInstall] = await Promise.all([
    getPublicSiteConfig(req.db),
    req.db.query(
      `SELECT id, code, name, symbol, decimal_places, symbol_position,
              rate_to_usd, rate_mode, auto_rate, manual_rate, margin_pct,
              min_deposit, max_deposit, deposit_enabled, is_default, is_active, rate_updated_at
       FROM currencies
       WHERE is_active = 1
       ORDER BY is_default DESC, id ASC`
    ),
    req.db.query('SELECT key, name, description, enabled FROM modules'),
    req.db.query(
      'SELECT id, badge, title, content, created_at FROM news_updates ORDER BY id DESC LIMIT 10'
    ),
    getAdminInstallStatus(req.db),
  ]);

  res.json({ site, currencies, modules, news, admin_install: adminInstall });
});

publicRouter.get('/services', async (req, res) => {
  const startedAt = Date.now();
  const search = String(req.query.q || '').trim().toLowerCase();
  const categoryId = Number(req.query.category_id || 0);

  let sql = `
    SELECT s.id, s.category_id, s.name, s.description, s.package_type,
           s.rate_per_1000, s.min_qty, s.max_qty, s.dripfeed_enabled,
           s.refill_enabled, s.cancel_enabled, s.speed_badge, s.is_featured, s.sort_order,
           c.name as category_name
    FROM services s
    JOIN categories c ON c.id = s.category_id
    LEFT JOIN providers p ON p.id = s.provider_id
    LEFT JOIN provider_service_mappings psm
      ON psm.provider_id = s.provider_id AND psm.provider_service_id = s.provider_service_id
    WHERE s.is_active = 1
      AND c.is_active = 1
      AND c.is_secret = 0
      AND (s.provider_id IS NULL OR (p.id IS NOT NULL AND p.status = 'active' AND COALESCE(psm.is_available, 1) = 1))
  `;
  const params: (string | number)[] = [];
  if (categoryId > 0) {
    sql += ' AND s.category_id = ?';
    params.push(categoryId);
  }
  if (search) {
    const numId = Number(search);
    if (Number.isInteger(numId) && numId > 0) {
      sql += ' AND (LOWER(s.name) LIKE ? OR LOWER(s.description) LIKE ? OR s.id = ?)';
      params.push(`%${search}%`, `%${search}%`, numId);
    } else {
      sql += ' AND (LOWER(s.name) LIKE ? OR LOWER(s.description) LIKE ?)';
      params.push(`%${search}%`, `%${search}%`);
    }
  }
  sql += ' ORDER BY c.sort_order ASC, s.sort_order ASC, s.id ASC';

  const [categories, services] = await Promise.all([
    req.db.query(
      'SELECT id, name, icon, sort_order FROM categories WHERE is_active = 1 AND is_secret = 0 ORDER BY sort_order ASC, id ASC'
    ),
    req.db.query(sql, params),
  ]);
  res.json({
    categories,
    services,
    meta: { query_ms: Date.now() - startedAt, total_active: services.length },
  });
});

publicRouter.get('/pages/:slug', async (req, res) => {
  const page = await req.db.queryOne(
    'SELECT slug, title, content, updated_at FROM cms_pages WHERE slug = ? AND is_published = 1',
    [req.params.slug]
  );
  if (!page) {
    res.status(404).json({ error: 'Page not found.' });
    return;
  }
  res.json({ page });
});

publicRouter.get('/blog', async (req, res) => {
  const posts = await req.db.query(
    'SELECT id, slug, title, excerpt, cover_image, created_at FROM blog_posts WHERE is_published = 1 ORDER BY id DESC'
  );
  res.json({ posts });
});

publicRouter.get('/blog/:slug', async (req, res) => {
  const post = await req.db.queryOne(
    'SELECT id, slug, title, excerpt, content, cover_image, created_at FROM blog_posts WHERE slug = ? AND is_published = 1',
    [req.params.slug]
  );
  if (!post) {
    res.status(404).json({ error: 'Blog post not found.' });
    return;
  }
  res.json({ post });
});

publicRouter.post('/referral-click', async (req, res) => {
  const code = String(req.body?.code || '').trim();
  if (!code) {
    res.json({ ok: false });
    return;
  }
  const ref = await req.db.queryOne<{ id: number }>(
    'SELECT id FROM users WHERE referral_code = ?',
    [code]
  );
  if (ref) {
    await req.db.execute('INSERT INTO referral_clicks (referrer_id, ip_hash) VALUES (?, ?)', [
      ref.id,
      sha256(getClientIp(req)),
    ]);
  }
  res.json({ ok: true });
});
