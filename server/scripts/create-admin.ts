import { getDbClient, closeDbClient } from '../db/client.js';
import { runMigrations } from '../db/migrations.js';
import { seedDatabase } from '../db/seed.js';
import { generateApiKey, generateReferralCode, hashPassword } from '../utils/crypto.js';
import { markInitialSetupLocked } from '../services/adminInstall.js';

async function main() {
  const args = process.argv.slice(2);
  const username = args[0] || process.env.ADMIN_USERNAME || 'superadmin';
  const email = args[1] || process.env.ADMIN_EMAIL;
  const password = args[2] || process.env.ADMIN_PASSWORD;

  if (!email || !password || password.length < 8) {
    console.error(
      'Usage: pnpm run seed:admin -- <username> <email> <password(min 8 chars)>\nOr set ADMIN_USERNAME, ADMIN_EMAIL, ADMIN_PASSWORD in .env'
    );
    process.exit(1);
  }

  const db = await getDbClient();
  await runMigrations(db);
  await seedDatabase(db);

  const existing = await db.queryOne<{ id: number }>(
    'SELECT id FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)',
    [username, email]
  );

  if (existing) {
    await db.execute(
      "UPDATE users SET password_hash = ?, role = 'superadmin', permissions_json = '{\"all\":true}', status = 'active', email_verified = 1 WHERE id = ?",
      [hashPassword(password), existing.id]
    );
    console.log(`Updated existing user "${username}" (${email}) as superadmin.`);
  } else {
    await db.execute(
      `INSERT INTO users (
        username, email, password_hash, first_name, last_name, role, permissions_json,
        status, balance, api_key, currency_code, referral_code, email_verified
      ) VALUES (?, ?, ?, 'Super', 'Admin', 'superadmin', '{"all":true}', 'active', 0, ?, 'USD', ?, 1)`,
      [username, email, hashPassword(password), `hashed:${generateApiKey()}`, generateReferralCode(username)]
    );
    console.log(`Created superadmin user "${username}" (${email}).`);
  }

  await markInitialSetupLocked(db);
  await closeDbClient();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
