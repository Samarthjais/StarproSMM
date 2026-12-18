import type { IncomingMessage, ServerResponse } from 'node:http';
import type express from 'express';
import { DatabaseUnavailableError, getDbClient } from '../server/db/client.js';
import { runMigrations } from '../server/db/migrations.js';
import { seedDatabase } from '../server/db/seed.js';
import { createApp } from '../server/app.js';

let appPromise: Promise<express.Express> | null = null;

async function getApp(): Promise<express.Express> {
  if (!appPromise) {
    appPromise = (async () => {
      const db = await getDbClient();
      await runMigrations(db);
      await seedDatabase(db);
      return createApp(db);
    })().catch((err) => {
      appPromise = null;
      throw err;
    });
  }
  return appPromise;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const app = await getApp();
    await new Promise<void>((resolve, reject) => {
      const done = () => {
        res.off('finish', done);
        res.off('close', done);
        res.off('error', onErr);
        resolve();
      };
      const onErr = (err: Error) => {
        res.off('finish', done);
        res.off('close', done);
        res.off('error', onErr);
        reject(err);
      };
      res.once('finish', done);
      res.once('close', done);
      res.once('error', onErr);
      app(req as never, res as never, (err?: unknown) => {
        if (err) {
          onErr(err instanceof Error ? err : new Error(String(err)));
        }
      });
    });
  } catch (err) {
    console.error('[StarproSMM] Serverless handler error:', err);
    if (!res.headersSent) {
      const isDbErr = err instanceof DatabaseUnavailableError;
      res.statusCode = isDbErr ? 503 : 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      if (isDbErr) {
        res.setHeader('Retry-After', '15');
      }
      res.end(
        JSON.stringify({
          error: isDbErr
            ? err.message
            : 'Server initialization failed. Check database connectivity and environment variables.',
          ...(isDbErr ? { code: err.code } : {}),
        })
      );
    }
  }
}
