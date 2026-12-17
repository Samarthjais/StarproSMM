import { config } from './config.js';
import { getDbClient } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { seedDatabase } from './db/seed.js';
import { createApp } from './app.js';
import { runDueProviderAutoSyncs } from './services/providerSyncService.js';

async function main() {
  const db = await getDbClient();
  await runMigrations(db);
  await seedDatabase(db);

  let viteMiddlewares;
  if (!config.isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    viteMiddlewares = vite.middlewares;
  }

  const app = createApp(db, { viteMiddlewares });

  app.listen(config.port, '0.0.0.0', () => {
    console.log(`StarproSMM server listening on http://0.0.0.0:${config.port}`);

    if (config.nodeEnv !== 'test') {
      const initialTimer = setTimeout(() => {
        void runDueProviderAutoSyncs(db).catch((err) => {
          console.error('[StarproSMM] Initial provider auto-sync failed:', err);
        });
      }, 15_000);
      initialTimer.unref();

      const pollTimer = setInterval(() => {
        void runDueProviderAutoSyncs(db).catch((err) => {
          console.error('[StarproSMM] Scheduled provider auto-sync failed:', err);
        });
      }, config.providerSyncPollMs);
      pollTimer.unref();
    }
  });
}

main().catch((err) => {
  console.error('Failed to start StarproSMM:', err);
  process.exit(1);
});
