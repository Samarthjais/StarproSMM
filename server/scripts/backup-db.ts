import path from 'node:path';
import { config } from '../config.js';
import { closeDbClient, createSqliteBackup, getDbClient } from '../db/client.js';

async function main() {
  const db = await getDbClient();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(config.backupDir, `starprosmm-cli-backup-${stamp}.db`);
  await createSqliteBackup(db, dest);
  console.log(`Backup written to ${dest}`);
  await closeDbClient();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
