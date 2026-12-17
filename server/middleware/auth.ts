import type { Request, Response, NextFunction } from 'express';
import type { DbClient } from '../db/adapter.js';
import { nowSqlStr } from '../db/adapter.js';
import type { AdminPermission, SafeUser } from '../../shared/types.js';
import { verifySignedSessionId } from '../utils/crypto.js';
import { toSafeUser, type DbUserRow } from '../services/userMapper.js';
import { logGuard } from '../services/audit.js';

export const SESSION_COOKIE_NAME = 'starpro_sid';
export const CSRF_COOKIE_NAME = 'starpro_csrf';

declare global {
  namespace Express {
    interface Request {
      db: DbClient;
      user?: SafeUser;
      sessionId?: string;
      rawBody?: Buffer;
    }
  }
}

export type AuthedRequest = Request;

export function getClientIp(req: Request): string {
  const raw = req.ip || req.socket.remoteAddress || 'unknown';
  return raw.startsWith('::ffff:') ? raw.slice(7) : raw;
}

export function attachDbAndSession(db: DbClient) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      req.db = db;

      const rawCookie = req.cookies?.[SESSION_COOKIE_NAME];
      if (typeof rawCookie === 'string' && rawCookie) {
        const sid = verifySignedSessionId(rawCookie);
        if (sid) {
          const session = await db.queryOne<{ id: string; user_id: number }>(
            'SELECT id, user_id FROM sessions WHERE id = ? AND expires_at > ?',
            [sid, nowSqlStr()]
          );

          if (session) {
            const userRow = await db.queryOne<DbUserRow>('SELECT * FROM users WHERE id = ?', [
              session.user_id,
            ]);
            if (userRow && userRow.status === 'active') {
              const keyRow = await db.queryOne<{ key_prefix: string; status: 'active' | 'revoked' }>(
                'SELECT key_prefix, status FROM api_keys WHERE user_id = ? ORDER BY id DESC LIMIT 1',
                [userRow.id]
              );
              req.user = toSafeUser(
                userRow,
                keyRow ? { prefix: keyRow.key_prefix, status: keyRow.status } : undefined
              );
              req.sessionId = session.id;
            }
          }
        }
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function csrfProtection(req: Request, res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }
  if (
    req.path === '/api/v2' ||
    req.originalUrl.startsWith('/api/v2') ||
    req.originalUrl.startsWith('/api/webhooks/') ||
    req.originalUrl.startsWith('/api/cron/')
  ) {
    next();
    return;
  }
  const hasSessionCookie = Boolean(req.cookies?.[SESSION_COOKIE_NAME]);
  if (!hasSessionCookie) {
    next();
    return;
  }
  const csrfCookie = req.cookies?.[CSRF_COOKIE_NAME];
  const csrfHeader = req.headers['x-csrf-token'];
  if (
    typeof csrfCookie === 'string' &&
    csrfCookie.length >= 16 &&
    typeof csrfHeader === 'string' &&
    csrfCookie === csrfHeader
  ) {
    next();
    return;
  }
  res.status(403).json({ error: 'Invalid or missing CSRF token.' });
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (req.user.role !== 'superadmin' && req.user.role !== 'staff') {
    void logGuard(
      req.db,
      req.user.id,
      'unauthorized_admin_access',
      'warning',
      `Attempted ${req.method} ${req.originalUrl}`,
      getClientIp(req)
    );
    res.status(403).json({ error: 'Administrator privileges required.' });
    return;
  }
  next();
}

export function requirePermission(perm: AdminPermission) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (req.user.role === 'superadmin') {
      next();
      return;
    }
    if (req.user.role === 'staff' && (req.user.permissions.all || req.user.permissions[perm])) {
      next();
      return;
    }
    void logGuard(
      req.db,
      req.user.id,
      'forbidden_permission',
      'warning',
      `Missing permission "${perm}" for ${req.originalUrl}`,
      getClientIp(req)
    );
    res.status(403).json({ error: `Permission denied: ${perm}` });
  };
}
