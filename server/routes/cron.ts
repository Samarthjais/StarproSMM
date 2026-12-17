import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { config } from '../config.js';
import { runDueProviderAutoSyncs } from '../services/providerSyncService.js';

export const cronRouter = Router();

function constantTimeSecretEqual(expected: string, provided: string): boolean {
  if (!expected || !provided) return false;
  const h1 = crypto.createHash('sha256').update(expected).digest();
  const h2 = crypto.createHash('sha256').update(provided).digest();
  return crypto.timingSafeEqual(h1, h2);
}

async function handleSyncCron(req: Request, res: Response): Promise<void> {
  if (!config.cronSecret) {
    res.status(503).json({
      error: 'CRON_SECRET is not configured on this server.',
    });
    return;
  }

  const authHeader = String(req.headers.authorization || '');
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const xCronSecret = String(req.headers['x-cron-secret'] || '').trim();
  const provided = bearer || xCronSecret;

  if (!constantTimeSecretEqual(config.cronSecret, provided)) {
    res.status(401).json({ error: 'Unauthorized cron trigger.' });
    return;
  }

  const forceAll = req.query.force === '1' || req.body?.force === true;
  const result = await runDueProviderAutoSyncs(req.db, { forceAll });
  res.json({ ok: true, ...result });
}

cronRouter.get('/sync-providers', handleSyncCron);
cronRouter.post('/sync-providers', handleSyncCron);
