import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { config } from '../config.js';
import {
  CSRF_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  getClientIp,
  requireAuth,
} from '../middleware/auth.js';
import {
  generateApiKey,
  generateReferralCode,
  generateToken,
  hashPassword,
  needsPasswordRehash,
  sha256,
  signSessionId,
  verifyPassword,
} from '../utils/crypto.js';
import { getSettingsMap } from '../services/settings.js';
import { toSafeUser, type DbUserRow } from '../services/userMapper.js';
import { issueUserApiKey } from '../services/apiKeyService.js';
import { logActivity, logGuard } from '../services/audit.js';
import { sendMail } from '../services/mail.js';
import { nowSqlStr, offsetHoursSqlStr } from '../db/adapter.js';
import {
  linkSupabaseOnLogin,
  syncPasswordToSupabase,
  syncSignupToSupabase,
  verifySupabaseJwt,
} from '../services/supabaseClient.js';

export const authRouter = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test' || config.nodeEnv === 'test',
  message: { error: 'Too many authentication attempts. Please try again later.' },
});

function isUniqueConstraintError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  const code = (err as { code?: string })?.code;
  return code === '23505' || /unique constraint|duplicate key/i.test(msg);
}

function getCookieOptions(req: Request, httpOnly: boolean) {
  const isHttps =
    config.cookieSecure ||
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https';
  return {
    httpOnly,
    sameSite: (isHttps ? 'none' : 'lax') as 'none' | 'lax',
    secure: isHttps,
    maxAge: config.sessionTtlHours * 3600 * 1000,
    path: '/',
  };
}

export async function createSessionCookies(
  req: Request,
  res: Response,
  userId: number
): Promise<string> {
  const sid = generateToken(32);
  const csrf = generateToken(24);
  const expiresAt = offsetHoursSqlStr(config.sessionTtlHours);

  await req.db.execute(
    'INSERT INTO sessions (id, user_id, ip_address, user_agent, expires_at) VALUES (?, ?, ?, ?, ?)',
    [sid, userId, getClientIp(req), String(req.headers['user-agent'] || '').slice(0, 250), expiresAt]
  );

  res.cookie(SESSION_COOKIE_NAME, signSessionId(sid), getCookieOptions(req, true));
  res.cookie(CSRF_COOKIE_NAME, csrf, getCookieOptions(req, false));

  return csrf;
}

function ensureCsrfCookie(req: Request, res: Response): string {
  const existing = req.cookies?.[CSRF_COOKIE_NAME];
  if (typeof existing === 'string' && existing.length >= 16) {
    return existing;
  }
  const csrf = generateToken(24);
  res.cookie(CSRF_COOKIE_NAME, csrf, getCookieOptions(req, false));
  return csrf;
}

authRouter.get('/me', (req, res) => {
  const csrfToken = ensureCsrfCookie(req, res);
  res.json({
    user: req.user || null,
    csrfToken,
  });
});

const signupSchema = z.object({
  username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9_.-]+$/),
  email: z.string().trim().email().max(180),
  password: z.string().min(8).max(128),
  first_name: z.string().trim().max(60).optional().default(''),
  last_name: z.string().trim().max(60).optional().default(''),
  phone: z.string().trim().max(30).optional().default(''),
  referral_code: z.string().trim().max(40).optional().default(''),
});

authRouter.post('/signup', authLimiter, async (req, res) => {
  const settings = await getSettingsMap(req.db);
  if (settings.registration_enabled === '0') {
    res.status(403).json({ error: 'New user registrations are currently disabled.' });
    return;
  }

  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration data.' });
    return;
  }

  const username = parsed.data.username.trim();
  const email = parsed.data.email.trim().toLowerCase();
  const { password, first_name, last_name, phone, referral_code } = parsed.data;

  let referrerId: number | null = null;
  if (referral_code && settings.referral_enabled !== '0') {
    const refUser = await req.db.queryOne<{ id: number }>(
      'SELECT id FROM users WHERE referral_code = ?',
      [referral_code]
    );
    if (refUser) {
      referrerId = refUser.id;
    }
  }

  const ip = getClientIp(req);
  const now = nowSqlStr();
  const defaultCurrency = settings.default_currency || 'INR';
  const emailVerified = settings.email_verification_required === '1' ? 0 : 1;
  const userReferralCode = generateReferralCode(username);
  const passwordHash = hashPassword(password);

  let createdUser: { userId: number; initialApiKey: string; initialKeyPrefix: string };
  try {
    createdUser = await req.db.transaction(async (tx) => {
      const exists = await tx.queryOne<{ id: number }>(
        'SELECT id FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)',
        [username, email]
      );
      if (exists) {
        const dupErr = new Error('An account with that username or email already exists.');
        (dupErr as { status?: number }).status = 409;
        throw dupErr;
      }

      const tempKeyMarker = `pending:${generateApiKey()}`;
      const insertRes = await tx.execute(
        `INSERT INTO users (
          username, email, password_hash, first_name, last_name, phone, role, permissions_json,
          status, balance, api_key, currency_code, referral_code, referred_by, email_verified,
          supabase_uid, last_login_at, last_login_ip, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'user', '{}', 'active', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          username,
          email,
          passwordHash,
          first_name,
          last_name,
          phone,
          tempKeyMarker,
          defaultCurrency,
          userReferralCode,
          referrerId,
          emailVerified,
          null,
          now,
          ip,
          now,
        ]
      );
      const id = insertRes.lastInsertRowid;
      const issued = await issueUserApiKey(tx, id, 'Default Key');
      await logActivity(tx, id, 'signup', `Registered user ${username}`, ip);
      return { userId: id, initialApiKey: issued.apiKey, initialKeyPrefix: issued.prefix };
    });
  } catch (err) {
    if ((err as { status?: number }).status === 409 || isUniqueConstraintError(err)) {
      res.status(409).json({ error: 'An account with that username or email already exists.' });
      return;
    }
    throw err;
  }

  const { userId, initialApiKey, initialKeyPrefix } = createdUser;

  const supabaseSync = await syncSignupToSupabase(req.db, {
    email,
    password,
    username,
    first_name,
    last_name,
    phone,
    referral_code: userReferralCode,
  });

  if (supabaseSync.supabaseUid) {
    await req.db.execute('UPDATE users SET supabase_uid = ? WHERE id = ?', [
      supabaseSync.supabaseUid,
      userId,
    ]);
  }

  const row = (await req.db.queryOne<DbUserRow>('SELECT * FROM users WHERE id = ?', [userId]))!;
  const csrfToken = await createSessionCookies(req, res, userId);
  res.status(201).json({
    user: {
      ...toSafeUser(row, { prefix: initialKeyPrefix, status: 'active' }),
      api_key: initialApiKey,
    },
    csrfToken,
    supabase_synced: supabaseSync.synced,
  });
});

const loginSchema = z.object({
  identifier: z.string().trim().min(1).max(180),
  password: z.string().min(1).max(128),
});

authRouter.post('/login', authLimiter, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Username/email and password are required.' });
    return;
  }

  const identifier = parsed.data.identifier.trim();
  const { password } = parsed.data;
  const ip = getClientIp(req);

  const row = await req.db.queryOne<DbUserRow>(
    'SELECT * FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)',
    [identifier, identifier]
  );

  if (!row || !verifyPassword(password, row.password_hash)) {
    await logGuard(
      req.db,
      row?.id ?? null,
      'failed_login',
      'warning',
      `Failed login attempt for identifier "${identifier.slice(0, 60)}"`,
      ip
    );
    res.status(401).json({ error: 'Invalid credentials.' });
    return;
  }

  if (row.status !== 'active') {
    await logGuard(req.db, row.id, 'suspended_login', 'warning', 'Suspended account login attempt', ip);
    res.status(403).json({ error: 'Your account has been suspended. Please contact support.' });
    return;
  }

  let linkedUid = row.supabase_uid ?? null;
  if (!linkedUid) {
    linkedUid = await linkSupabaseOnLogin(row.email, password);
  }

  const upgradedHash = needsPasswordRehash(row.password_hash) ? hashPassword(password) : null;
  const now = nowSqlStr();

  await req.db.execute(
    'UPDATE users SET last_login_at = ?, last_login_ip = ?, supabase_uid = COALESCE(supabase_uid, ?), password_hash = COALESCE(?, password_hash), updated_at = ? WHERE id = ?',
    [now, ip, linkedUid, upgradedHash, now, row.id]
  );

  await logActivity(req.db, row.id, 'login', `Signed in as ${row.username} (${row.role})`, ip);
  const updated = (await req.db.queryOne<DbUserRow>('SELECT * FROM users WHERE id = ?', [row.id]))!;
  const csrfToken = await createSessionCookies(req, res, row.id);
  res.json({ user: toSafeUser(updated), csrfToken });
});

authRouter.post('/logout', requireAuth, async (req, res) => {
  if (req.sessionId) {
    await req.db.execute('DELETE FROM sessions WHERE id = ?', [req.sessionId]);
  }
  const opts = getCookieOptions(req, true);
  res.clearCookie(SESSION_COOKIE_NAME, {
    path: '/',
    sameSite: opts.sameSite,
    secure: opts.secure,
  });
  res.json({ ok: true });
});

const resetRequestSchema = z.object({
  email: z.string().trim().email().max(180),
});

authRouter.post('/reset-password/request', authLimiter, async (req, res) => {
  const parsed = resetRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a valid email address.' });
    return;
  }

  const user = await req.db.queryOne<{ id: number; username: string; email: string }>(
    'SELECT id, username, email FROM users WHERE LOWER(email) = LOWER(?)',
    [parsed.data.email]
  );

  if (user) {
    const token = generateToken(32);
    const tokenHash = sha256(token);
    const expiresAt = offsetHoursSqlStr(1);

    await req.db.execute(
      'INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, ?)',
      [user.id, tokenHash, expiresAt]
    );

    const escapeHtml = (str: string) =>
      str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    const resetUrl = `${config.appUrl}/reset-password?token=${encodeURIComponent(token)}`;
    try {
      await sendMail(req.db, {
        to: user.email,
        subject: 'Password Reset Request',
        html: `<p>Hello ${escapeHtml(user.username)},</p><p>Click the link below to reset your password (valid for 1 hour):</p><p><a href="${escapeHtml(resetUrl)}">${escapeHtml(resetUrl)}</a></p>`,
      });
    } catch {
      // Do not leak SMTP errors externally
    }
    await logGuard(req.db, user.id, 'password_reset_requested', 'info', 'Password reset token issued', getClientIp(req));
  }

  res.json({
    ok: true,
    message: 'If an account matches that email, password reset instructions have been sent.',
  });
});

const resetConfirmSchema = z.object({
  token: z.string().trim().min(32).max(128),
  password: z.string().min(8).max(128),
});

authRouter.post('/reset-password/confirm', authLimiter, async (req, res) => {
  const parsed = resetConfirmSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reset token or password.' });
    return;
  }

  const tokenHash = sha256(parsed.data.token);
  const resetRow = await req.db.queryOne<{ id: number; user_id: number }>(
    'SELECT id, user_id FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?',
    [tokenHash, nowSqlStr()]
  );

  if (!resetRow) {
    res.status(400).json({ error: 'Reset token is invalid or has expired.' });
    return;
  }

  const targetUser = await req.db.queryOne<{ supabase_uid: string | null }>(
    'SELECT supabase_uid FROM users WHERE id = ?',
    [resetRow.user_id]
  );

  await req.db.transaction(async (tx) => {
    await tx.execute('UPDATE users SET password_hash = ? WHERE id = ?', [
      hashPassword(parsed.data.password),
      resetRow.user_id,
    ]);
    await tx.execute('UPDATE password_resets SET used_at = ? WHERE id = ?', [
      nowSqlStr(),
      resetRow.id,
    ]);
    await tx.execute('DELETE FROM sessions WHERE user_id = ?', [resetRow.user_id]);
    await logGuard(
      tx,
      resetRow.user_id,
      'password_reset_completed',
      'info',
      'Password reset completed and active sessions revoked',
      getClientIp(req)
    );
  });

  await syncPasswordToSupabase(targetUser?.supabase_uid, parsed.data.password);

  res.json({ ok: true });
});

const supabaseSessionSchema = z.object({
  access_token: z.string().trim().min(20).max(8192),
});

authRouter.post('/supabase-session', authLimiter, async (req, res) => {
  if (!config.supabaseAuthSyncEnabled || !config.supabaseUrl) {
    res.status(503).json({ error: 'Supabase Auth sign-in is not enabled on this server.' });
    return;
  }

  const parsed = supabaseSessionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'A valid Supabase access token is required.' });
    return;
  }

  const claims = await verifySupabaseJwt(parsed.data.access_token);
  if (!claims || !claims.sub) {
    res.status(401).json({ error: 'Invalid or expired Supabase session token.' });
    return;
  }

  const ip = getClientIp(req);
  const now = nowSqlStr();

  let userRow = await req.db.queryOne<DbUserRow>(
    'SELECT * FROM users WHERE supabase_uid = ?',
    [claims.sub]
  );

  if (!userRow && claims.email) {
    const emailMatch = await req.db.queryOne<DbUserRow>(
      'SELECT * FROM users WHERE LOWER(email) = LOWER(?)',
      [claims.email]
    );
    if (emailMatch) {
      if (emailMatch.role !== 'user') {
        res.status(403).json({ error: 'Administrator accounts must sign in with their panel password.' });
        return;
      }
      await req.db.execute(
        'UPDATE users SET supabase_uid = COALESCE(supabase_uid, ?), last_login_at = ?, last_login_ip = ?, updated_at = ? WHERE id = ?',
        [claims.sub, now, ip, now, emailMatch.id]
      );
      userRow = (await req.db.queryOne<DbUserRow>('SELECT * FROM users WHERE id = ?', [emailMatch.id]))!;
    }
  }

  if (!userRow) {
    const settings = await getSettingsMap(req.db);
    if (settings.registration_enabled === '0') {
      res.status(403).json({ error: 'New user registrations are currently disabled.' });
      return;
    }
    if (!claims.email) {
      res.status(400).json({ error: 'Supabase account does not include an email address.' });
      return;
    }

    const baseName =
      claims.email
        .split('@')[0]
        .replace(/[^a-zA-Z0-9_.-]/g, '')
        .slice(0, 20) || 'member';
    let candidateUsername = baseName.length >= 3 ? baseName : `${baseName}smm`;
    const dupUser = await req.db.queryOne('SELECT id FROM users WHERE LOWER(username) = LOWER(?)', [
      candidateUsername,
    ]);
    if (dupUser) {
      candidateUsername = `${candidateUsername.slice(0, 16)}_${generateToken(3)}`;
    }

    const defaultCurrency = settings.default_currency || 'INR';
    const userReferralCode = generateReferralCode(candidateUsername);

    const newUserId = await req.db.transaction(async (tx) => {
      const ins = await tx.execute(
        `INSERT INTO users (
          username, email, password_hash, first_name, last_name, phone, role, permissions_json,
          status, balance, api_key, currency_code, referral_code, referred_by, email_verified,
          supabase_uid, last_login_at, last_login_ip, updated_at
        ) VALUES (?, ?, ?, '', '', '', 'user', '{}', 'active', 0, ?, ?, ?, NULL, 1, ?, ?, ?, ?)`,
        [
          candidateUsername,
          claims.email!.trim().toLowerCase(),
          hashPassword(generateToken(32)),
          `pending:${generateApiKey()}`,
          defaultCurrency,
          userReferralCode,
          claims.sub,
          now,
          ip,
          now,
        ]
      );
      await issueUserApiKey(tx, ins.lastInsertRowid, 'Default Key');
      await logActivity(tx, ins.lastInsertRowid, 'supabase_login', 'Signed in via Supabase Auth', ip);
      return ins.lastInsertRowid;
    });

    userRow = (await req.db.queryOne<DbUserRow>('SELECT * FROM users WHERE id = ?', [newUserId]))!;
  } else {
    if (userRow.status !== 'active') {
      res.status(403).json({ error: 'Your account has been suspended. Please contact support.' });
      return;
    }
    await req.db.execute('UPDATE users SET last_login_at = ?, last_login_ip = ?, updated_at = ? WHERE id = ?', [
      now,
      ip,
      now,
      userRow.id,
    ]);
    await logActivity(req.db, userRow.id, 'supabase_login', 'Signed in via Supabase Auth', ip);
  }

  const csrfToken = await createSessionCookies(req, res, userRow.id);
  res.json({ user: toSafeUser(userRow), csrfToken });
});
