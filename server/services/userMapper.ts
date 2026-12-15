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
}

export function toSafeUser(row: DbUserRow): SafeUser {
  let permissions: Record<string, boolean> = {};
  try {
    permissions = JSON.parse(row.permissions_json || '{}');
  } catch {
    permissions = {};
  }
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
    api_key: row.api_key,
    currency_code: row.currency_code,
    referral_code: row.referral_code,
    email_verified: row.email_verified,
    supabase_uid: row.supabase_uid ?? null,
    last_login_at: row.last_login_at,
    created_at: row.created_at,
  };
}
