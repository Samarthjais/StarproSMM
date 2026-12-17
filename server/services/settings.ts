import type { DbClient } from '../db/adapter.js';
import type { PublicSiteConfig } from '../../shared/types.js';
import { config } from '../config.js';

export async function getSettingsMap(db: DbClient): Promise<Record<string, string>> {
  const rows = await db.query<{ key: string; value: string }>('SELECT key, value FROM settings');
  const map: Record<string, string> = {};
  for (const r of rows) {
    map[r.key] = r.value;
  }
  return map;
}

export async function setSetting(db: DbClient, key: string, value: string): Promise<void> {
  await db.execute(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, value]
  );
}

export async function getPublicSiteConfig(db: DbClient): Promise<PublicSiteConfig> {
  const s = await getSettingsMap(db);
  const supabaseAuthEnabled = Boolean(
    config.supabaseAuthSyncEnabled && config.supabaseUrl && config.supabasePublishableKey
  );
  return {
    site_name: s.site_name || 'StarproSMM',
    site_title: s.site_title || 'StarproSMM',
    site_description: s.site_description || '',
    site_keywords: s.site_keywords || '',
    tagline: s.tagline || '',
    logo_url: s.logo_url || '/starpro-logo.svg',
    favicon_url: s.favicon_url || '/starpro-favicon.svg',
    primary_color: s.primary_color || '#6366f1',
    accent_color: s.accent_color || '#06b6d4',
    theme_mode: s.theme_mode === 'light' ? 'light' : 'dark',
    default_currency: s.default_currency || 'INR',
    contact_email: s.contact_email || '',
    support_phone: s.support_phone || '',
    whatsapp_url: s.whatsapp_url || '',
    telegram_url: s.telegram_url || '',
    instagram_url: s.instagram_url || '',
    footer_text: s.footer_text || 'StarproSMM. All rights reserved.',
    maintenance_mode: s.maintenance_mode === '1',
    registration_enabled: s.registration_enabled !== '0',
    ticket_system_enabled: s.ticket_system_enabled !== '0',
    email_verification_required: s.email_verification_required === '1',
    referral_enabled: s.referral_enabled !== '0',
    referral_commission_pct: Number(s.referral_commission_pct || 5),
    child_panel_enabled: s.child_panel_enabled !== '0',
    child_panel_price: Number(s.child_panel_price || 25),
    transfer_funds_enabled: s.transfer_funds_enabled !== '0',
    recaptcha_enabled: s.recaptcha_enabled === '1',
    recaptcha_site_key: s.recaptcha_site_key || '',
    neon_auth_url: process.env.NEON_AUTH_BASE_URL || '',
    supabase_auth_enabled: supabaseAuthEnabled,
    supabase_url: supabaseAuthEnabled ? config.supabaseUrl : '',
    supabase_publishable_key: supabaseAuthEnabled ? config.supabasePublishableKey : '',
    exchange_rate_provider: (s.exchange_rate_provider as PublicSiteConfig['exchange_rate_provider']) || 'open_er_api',
    fx_last_synced_at: s.fx_last_synced_at || null,
  };
}

export async function isModuleEnabled(db: DbClient, key: string): Promise<boolean> {
  const row = await db.queryOne<{ enabled: number }>('SELECT enabled FROM modules WHERE key = ?', [key]);
  return row ? Number(row.enabled) === 1 : true;
}
