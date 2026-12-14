import type { DbClient } from '../db/adapter.js';

export async function logActivity(
  db: DbClient,
  userId: number | null,
  action: string,
  details: string,
  ipAddress: string
): Promise<void> {
  await db.execute(
    'INSERT INTO activity_logs (user_id, action, details, ip_address) VALUES (?, ?, ?, ?)',
    [userId, action, details.slice(0, 1000), ipAddress]
  );
}

export async function logGuard(
  db: DbClient,
  userId: number | null,
  eventType: string,
  severity: 'info' | 'warning' | 'critical',
  details: string,
  ipAddress: string
): Promise<void> {
  await db.execute(
    'INSERT INTO guard_logs (user_id, event_type, severity, details, ip_address) VALUES (?, ?, ?, ?, ?)',
    [userId, eventType, severity, details.slice(0, 1000), ipAddress]
  );
}
