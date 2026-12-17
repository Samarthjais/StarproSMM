import crypto from 'node:crypto';
import type { DbClient } from '../db/adapter.js';
import { nowSqlStr } from '../db/adapter.js';

export const SETUP_LOCKED_SETTING = 'superadmin_setup_locked';
export const SETUP_COMPLETED_AT_SETTING = 'superadmin_setup_completed_at';
export const MIN_INSTALL_TOKEN_LENGTH = 16;

export function getConfiguredInstallToken(): string {
  const token = process.env.ADMIN_SETUP_TOKEN?.trim() || '';
  if (token.length < MIN_INSTALL_TOKEN_LENGTH) {
    return '';
  }
  return token;
}

export function verifyInstallToken(provided: string): boolean {
  const expected = getConfiguredInstallToken();
  const candidate = provided.trim();
  if (!expected || candidate.length < MIN_INSTALL_TOKEN_LENGTH) {
    return false;
  }
  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  const candidateDigest = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  return crypto.timingSafeEqual(expectedDigest, candidateDigest);
}

export async function isInitialSetupPermanentlyLocked(db: DbClient): Promise<boolean> {
  const lockRow = await db.queryOne<{ value: string }>(
    'SELECT value FROM settings WHERE key = ?',
    [SETUP_LOCKED_SETTING]
  );
  if (lockRow?.value === '1') {
    return true;
  }
  const adminRow = await db.queryOne<{ c: number | string }>(
    "SELECT COUNT(*) as c FROM users WHERE role = 'superadmin'"
  );
  return Number(adminRow?.c || 0) > 0;
}

export async function getAdminInstallStatus(db: DbClient): Promise<{
  locked: boolean;
  single_slot_remaining: 0 | 1;
  requires_token: boolean;
}> {
  const locked = await isInitialSetupPermanentlyLocked(db);
  return {
    locked,
    single_slot_remaining: locked ? 0 : 1,
    requires_token: Boolean(getConfiguredInstallToken()),
  };
}

export async function markInitialSetupLocked(db: DbClient): Promise<void> {
  const now = nowSqlStr();
  await db.execute(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [SETUP_LOCKED_SETTING, '1']
  );
  await db.execute(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [SETUP_COMPLETED_AT_SETTING, now]
  );
}
