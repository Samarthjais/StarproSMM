import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import fs from 'node:fs';
import type { DbClient } from './db/adapter.js';
import { config } from './config.js';
import { DatabaseUnavailableError, getDbPersistenceStatus } from './db/client.js';
import { attachDbAndSession, csrfProtection } from './middleware/auth.js';
import { authRouter } from './routes/auth.js';
import { publicRouter } from './routes/public.js';
import { panelRouter } from './routes/panel.js';
import { smmApiV2Router } from './routes/smmApiV2.js';
import { adminRouter } from './routes/admin.js';
import { adminInstallRouter } from './routes/adminInstall.js';
import { webhooksRouter } from './routes/webhooks.js';
import { cronRouter } from './routes/cron.js';
import { wrapAsyncRouter } from './utils/asyncRouter.js';

export interface CreateAppOptions {
  viteMiddlewares?: express.RequestHandler;
}

export function isAllowedOrigin(origin: string): boolean {
  const configured = new Set(
    [
      ...config.corsOrigin.split(',').map((s) => s.trim()),
      config.appUrl,
      process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '',
      process.env.VERCEL_BRANCH_URL ? `https://${process.env.VERCEL_BRANCH_URL}` : '',
      process.env.VERCEL_PROJECT_PRODUCTION_URL
        ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
        : '',
      process.env.RENDER_EXTERNAL_URL || '',
    ].filter(Boolean)
  );
  if (configured.has(origin)) return true;

  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    const isHttps = parsed.protocol === 'https:';
    const isHttpLocal = !config.isProd && (parsed.protocol === 'http:' || parsed.protocol === 'https:');

    if ((host === 'starprosmm.live' || host === 'www.starprosmm.live') && (isHttps || !config.isProd)) {
      return true;
    }
    if ((host === 'localhost' || host === '127.0.0.1') && isHttpLocal) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function createApp(db: DbClient, options: CreateAppOptions = {}): express.Express {
  const app = express();

  app.set('trust proxy', 1);

  const scriptSrc = config.isProd
    ? ["'self'", 'https://www.google.com', 'https://www.gstatic.com', 'https://checkout.razorpay.com']
    : ["'self'", "'unsafe-inline'", 'https://www.google.com', 'https://www.gstatic.com', 'https://checkout.razorpay.com'];

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc,
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
          fontSrc: ["'self'", 'data:'],
          connectSrc: ["'self'", 'https:'],
          frameSrc: ["'self'", 'https://www.google.com', 'https://api.razorpay.com', 'https://checkout.razorpay.com'],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
        },
      },
      crossOriginEmbedderPolicy: false,
      frameguard: false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    })
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || isAllowedOrigin(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
    })
  );

  app.use(cookieParser());
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as Request).rawBody = buf;
      },
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  app.use(
    '/api',
    rateLimit({
      windowMs: 60 * 1000,
      max: 240,
      standardHeaders: true,
      legacyHeaders: false,
      skip: () => process.env.NODE_ENV === 'test' || config.nodeEnv === 'test',
    })
  );

  app.use(attachDbAndSession(db));
  app.use('/api', csrfProtection);

  // Prevent caching and referrer leakage on sensitive endpoints
  const sensitiveNoStore: express.RequestHandler = (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  };
  app.use(['/api/auth', '/api/admin', '/api/admin-install', '/api/v2'], sensitiveNoStore);

  // Serve uploaded branding assets safely with sandbox CSP
  try {
    fs.mkdirSync(config.uploadDir, { recursive: true });
  } catch {
    // Upload directory creation may fail only on strictly read-only filesystems
  }
  app.use(
    '/uploads',
    (_req, res, next) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self'");
      res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
      next();
    },
    express.static(config.uploadDir)
  );

  app.get('/api/health', async (_req, res) => {
    try {
      await db.queryOne('SELECT 1 AS ok');
      const persistence = getDbPersistenceStatus(db);
      res.json({
        status: 'ok',
        app: 'StarproSMM',
        db: db.dialect,
        persistent: persistence.persistent,
        warnings: persistence.warnings,
      });
    } catch (err) {
      res.status(503).json({
        status: 'error',
        app: 'StarproSMM',
        db: db.dialect,
        persistent: false,
        error: err instanceof Error ? err.message : 'Database connectivity check failed.',
      });
    }
  });

  app.use('/api/auth', wrapAsyncRouter(authRouter));
  app.use('/api/public', wrapAsyncRouter(publicRouter));
  app.use('/api/panel', wrapAsyncRouter(panelRouter));
  app.use('/api/v2', wrapAsyncRouter(smmApiV2Router));
  app.use('/api/webhooks', wrapAsyncRouter(webhooksRouter));
  app.use('/api/cron', wrapAsyncRouter(cronRouter));
  app.use('/api/admin-install', wrapAsyncRouter(adminInstallRouter));
  app.use('/api/admin', wrapAsyncRouter(adminRouter));

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (options.viteMiddlewares) {
    app.use(options.viteMiddlewares);
  } else {
    // Production static frontend serving
    const distPublic = path.resolve(process.cwd(), 'dist/public');
    if (fs.existsSync(distPublic)) {
      app.use(express.static(distPublic));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api/')) {
          next();
          return;
        }
        res.sendFile(path.join(distPublic, 'index.html'));
      });
    }
  }

  // Centralized error handler
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    const status =
      err instanceof DatabaseUnavailableError
        ? 503
        : (err as { status?: number }).status || 500;
    if (status >= 500) {
      console.error('[StarproSMM] Unhandled request error:', err);
    }
    const message =
      err instanceof DatabaseUnavailableError
        ? err.message
        : status >= 500 && config.isProd
          ? 'Internal server error. Please try again.'
          : err.message || 'Internal server error.';
    res.status(status).json({
      error: message,
      ...(err instanceof DatabaseUnavailableError ? { code: err.code } : {}),
    });
  });

  return app;
}
