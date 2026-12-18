import type { SafeUser, UserRole } from '../../shared/types.js';

export interface DbUserRow {
  id: number;
  username: string;
  email: string;
  password_hash: string;
  first_name: string;
  last_name: string;
  phone: string;
  role: UserRole;
  permissions_json: string;
  status: 'active' | 'suspended';
  balance: number;
  spent: number;
  debit_limit: number;
  api_key: string;
  currency_code: string;
  referral_code: string;
  referred_by: number | null;
  email_verified: number;
  supabase_uid?: string | null;
  last_login_at: string | null;
  last_login_ip: string | null;
  created_at: string;
  updated_at?: string | null;
  total_deposited?: number | string | null;
  orders_count?: number | string | null;
  wallet_tx_count?: number | string | null;
}

export function toSafeUser(
  row: DbUserRow,
  keyMeta?: { prefix?: string; status?: 'active' | 'revoked' | 'none' }
): SafeUser {
  let permissions: Record<string, boolean> = {};
  try {
    permissions = JSON.parse(row.permissions_json || '{}');
  } catch {
    permissions = {};
  }
  const raw = String(row.api_key || '');
  const inferredStatus: 'active' | 'revoked' | 'none' =
    keyMeta?.status ||
    (raw.startsWith('revoked:') ? 'revoked' : raw ? 'active' : 'none');

  return {
    id: row.id,
    username: row.username,
    email: row.email,
    first_name: row.first_name,
    last_name: row.last_name,
    phone: row.phone,
    role: row.role,
    permissions,
    status: row.status,
    balance: Number(row.balance),
    spent: Number(row.spent),
    debit_limit: Number(row.debit_limit),
    api_key: '',
    api_key_prefix: keyMeta?.prefix,
    api_key_status: inferredStatus,
    currency_code: row.currency_code,
    referral_code: row.referral_code,
    email_verified: row.email_verified,
    supabase_uid: row.supabase_uid ?? null,
    last_login_at: row.last_login_at,
    created_at: row.created_at,
    updated_at: row.updated_at ?? row.created_at,
    ...(row.total_deposited !== undefined ? { total_deposited: Number(row.total_deposited || 0) } : {}),
    ...(row.orders_count !== undefined ? { orders_count: Number(row.orders_count || 0) } : {}),
    ...(row.wallet_tx_count !== undefined ? { wallet_tx_count: Number(row.wallet_tx_count || 0) } : {}),
  };
}
