export type UserRole = 'user' | 'staff' | 'superadmin';

export const ADMIN_PERMISSIONS = [
  'reports',
  'users',
  'orders',
  'services',
  'providers',
  'payments',
  'tickets',
  'child_panels',
  'appearance',
  'settings',
  'logs',
] as const;

export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];

export type OrderPackageType = 'default' | 'package' | 'custom_comments' | 'subscriptions';

export type OrderStatus =
  | 'pending'
  | 'processing'
  | 'in_progress'
  | 'completed'
  | 'partial'
  | 'canceled'
  | 'refunded';

export interface PublicSiteConfig {
  site_name: string;
  site_title: string;
  site_description: string;
  site_keywords: string;
  tagline: string;
  logo_url: string;
  favicon_url: string;
  primary_color: string;
  accent_color: string;
  theme_mode: 'dark' | 'light';
  default_currency: string;
  contact_email: string;
  support_phone: string;
  whatsapp_url: string;
  telegram_url: string;
  instagram_url: string;
  footer_text: string;
  maintenance_mode: boolean;
  registration_enabled: boolean;
  ticket_system_enabled: boolean;
  email_verification_required: boolean;
  referral_enabled: boolean;
  referral_commission_pct: number;
  child_panel_enabled: boolean;
  child_panel_price: number;
  transfer_funds_enabled: boolean;
  recaptcha_enabled: boolean;
  recaptcha_site_key: string;
  neon_auth_url: string;
  supabase_auth_enabled?: boolean;
  supabase_url?: string;
  supabase_publishable_key?: string;
  exchange_rate_provider?: 'open_er_api' | 'exchangerate_api_pro' | 'manual';
  fx_last_synced_at?: string | null;
}

export interface CurrencyItem {
  id: number;
  code: string;
  name?: string;
  symbol: string;
  decimal_places?: number;
  symbol_position?: 'prefix' | 'suffix';
  rate_to_usd: number;
  rate_mode?: 'auto' | 'manual';
  auto_rate?: number;
  manual_rate?: number;
  margin_pct?: number;
  min_deposit?: number;
  max_deposit?: number;
  deposit_enabled?: number;
  is_default: number;
  is_active: number;
  rate_updated_at?: string | null;
}

export interface SafeUser {
  id: number;
  username: string;
  email: string;
  first_name: string;
  last_name: string;
  phone: string;
  role: UserRole;
  permissions: Record<string, boolean>;
  status: 'active' | 'suspended';
  balance: number;
  spent: number;
  debit_limit: number;
  api_key: string;
  api_key_prefix?: string;
  api_key_status?: 'active' | 'revoked' | 'none';
  currency_code: string;
  referral_code: string;
  email_verified: number;
  supabase_uid?: string | null;
  last_login_at: string | null;
  created_at: string;
  updated_at?: string | null;
  total_deposited?: number;
  orders_count?: number;
  wallet_tx_count?: number;
}

export interface AdminInstallStatus {
  locked: boolean;
  single_slot_remaining: 0 | 1;
  requires_token: boolean;
}

