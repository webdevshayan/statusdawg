/**
 * Migration CLI: `node scripts/migrate.ts up|down|fingerprint`.
 * - up: apply all pending migrations
 * - down: revert the most recently applied migration (lossy by design,
 *   contracts/data.md)
 * Uses DATABASE_URL (+ DATABASE_AUTH_TOKEN for remote Turso); file: URLs
 * work with no credentials (orchestrator decision 3).
 */
import { createLibsqlClient } from '../src/lib/db/client.ts';
import { migrateUp, migrateDown, schemaFingerprint } from '../src/lib/db/migrate.ts';

const command = process.argv[2] ?? 'up';
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is required (see .env.example).');
  process.exit(1);
}

const client = createLibsqlClient(url, process.env.DATABASE_AUTH_TOKEN);
const migrationsDir = new URL('../drizzle/', import.meta.url).pathname;

if (command === 'up') {
  const applied = await migrateUp(client, migrationsDir);
  console.log(JSON.stringify({ command: 'up', applied }));
} else if (command === 'down') {
  const reverted = await migrateDown(client, migrationsDir);
  console.log(JSON.stringify({ command: 'down', reverted }));
} else if (command === 'fingerprint') {
  console.log(await schemaFingerprint(client));
} else {
  console.error('Usage: node scripts/migrate.ts up|down|fingerprint');
  process.exit(1);
}
client.close();
