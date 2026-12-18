import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { getClientIp } from '../middleware/auth.js';
import {
  getAdminInstallStatus,
  getConfiguredInstallToken,
  isInitialSetupPermanentlyLocked,
  markInitialSetupLocked,
  verifyInstallToken,
} from '../services/adminInstall.js';
import { generateApiKey, generateReferralCode, hashPassword } from '../utils/crypto.js';
import { logGuard } from '../services/audit.js';
import { nowSqlStr } from '../db/adapter.js';
import { toSafeUser, type DbUserRow } from '../services/userMapper.js';
import { createSessionCookies } from './auth.js';

export const adminInstallRouter = Router();

const installLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
  message: { error: 'Too many installation verification attempts. Try again later.' },
});

const verifySchema = z.object({
  install_token: z.string().trim().max(256).optional().default(''),
});

const completeSchema = z.object({
  install_token: z.string().trim().max(256).optional().default(''),
  username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9_.-]+$/),
  email: z.string().trim().email().max(180),
  password: z.string().min(8).max(128),
  first_name: z.string().trim().max(60).optional().default('Super'),
  last_name: z.string().trim().max(60).optional().default('Admin'),
});

adminInstallRouter.get('/status', async (req, res) => {
  const status = await getAdminInstallStatus(req.db);
  res.json(status);
});

async function enforcePreGate(req: Request, res: Response): Promise<boolean> {
  const ip = getClientIp(req);

  // Logged-in regular customers or existing sessions may never access owner installation
  if (req.user) {
    await logGuard(
      req.db,
      req.user.id,
      'unauthorized_install_access',
      'warning',
      `Signed-in user "${req.user.username}" (${req.user.role}) attempted ${req.originalUrl}`,
      ip
    );
    res.status(403).json({
      error: 'Owner installation is not available for active user accounts.',
    });
    return false;
  }

  // Permanently block once initial Super Admin has been installed
  if (await isInitialSetupPermanentlyLocked(req.db)) {
    await logGuard(
      req.db,
      null,
      'blocked_locked_install_attempt',
      'warning',
      `Attempted ${req.originalUrl} after first-run setup was permanently locked`,
      ip
    );
    res.status(403).json({
      error: 'First-run Super Admin installation is permanently disabled.',
      locked: true,
    });
    return false;
  }

  return true;
}

async function enforceOwnerTokenIfConfigured(
  req: Request,
  res: Response,
  providedToken: string
): Promise<boolean> {
  if (!getConfiguredInstallToken()) {
    return true;
  }
  const ip = getClientIp(req);
  if (!verifyInstallToken(providedToken)) {
    await logGuard(
      req.db,
      null,
      'invalid_install_token',
      'warning',
      `Invalid owner installation token submitted to ${req.originalUrl}`,
      ip
    );
    res.status(403).json({ error: 'Invalid owner installation token.' });
    return false;
  }
  return true;
}

adminInstallRouter.post('/verify', installLimiter, async (req, res) => {
  if (!(await enforcePreGate(req, res))) return;

  const parsed = verifySchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid verification payload.' });
    return;
  }

  if (getConfiguredInstallToken() && !parsed.data.install_token) {
    res.status(400).json({ error: 'Owner installation token is required.' });
    return;
  }

  if (!(await enforceOwnerTokenIfConfigured(req, res, parsed.data.install_token))) return;

  res.json({ verified: true, requires_token: Boolean(getConfiguredInstallToken()) });
});

adminInstallRouter.post('/complete', installLimiter, async (req, res) => {
  if (!(await enforcePreGate(req, res))) return;

  const parsed = completeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Invalid installation details.',
    });
    return;
  }

  if (!(await enforceOwnerTokenIfConfigured(req, res, parsed.data.install_token))) return;

  const { username, email, password, first_name, last_name } = parsed.data;
  const ip = getClientIp(req);
  const now = nowSqlStr();

  try {
    const userId = await req.db.transaction(async (tx) => {
      if (tx.dialect === 'postgres') {
        await tx.query('SELECT pg_advisory_xact_lock(742910423)');
      }

      const existingSuperCount = await tx.queryOne<{ c: number | string }>(
        "SELECT COUNT(*) as c FROM users WHERE role = 'superadmin'"
      );
      if (Number(existingSuperCount?.c || 0) > 0 || (await isInitialSetupPermanentlyLocked(tx))) {
        const lockErr = new Error('First-run Super Admin installation is permanently disabled.');
        (lockErr as { status?: number }).status = 403;
        throw lockErr;
      }

      const dup = await tx.queryOne(
        'SELECT id FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)',
        [username, email]
      );
      if (dup) {
        const dupErr = new Error('Username or email is already taken.');
        (dupErr as { status?: number }).status = 409;
        throw dupErr;
      }

      const insertRes = await tx.execute(
        `INSERT INTO users (
          username, email, password_hash, first_name, last_name, role, permissions_json,
          status, balance, api_key, currency_code, referral_code, email_verified, last_login_at, last_login_ip, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'superadmin', '{"all":true}', 'active', 0, ?, 'USD', ?, 1, ?, ?, ?)`,
        [
          username,
          email.trim().toLowerCase(),
          hashPassword(password),
          first_name,
          last_name,
          `hashed:${generateApiKey()}`,
          generateReferralCode(username),
          now,
          ip,
          now,
        ]
      );
      const id = insertRes.lastInsertRowid;

      await markInitialSetupLocked(tx);
      await logGuard(
        tx,
        id,
        'superadmin_installed',
        'info',
        `Initial Super Admin "${username}" created via owner installation token; first-run setup permanently locked`,
        ip
      );
      return id;
    });

    const row = (await req.db.queryOne<DbUserRow>('SELECT * FROM users WHERE id = ?', [userId]))!;
    const csrfToken = await createSessionCookies(req, res, userId);
    res.status(201).json({ user: toSafeUser(row), csrfToken });
  } catch (err) {
    const status = (err as { status?: number }).status || 500;
    if (status === 403 || status === 409) {
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to complete installation.',
        ...(status === 403 ? { locked: true } : {}),
      });
      return;
    }
    throw err;
  }
});
