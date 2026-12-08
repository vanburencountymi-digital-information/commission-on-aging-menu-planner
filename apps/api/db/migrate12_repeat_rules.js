// Migration 012 — recipe repeat rules (cooldown days per category).
// Runs migrations/012_repeat_rules.sql. Idempotent; safe to re-run
// (edited cooldown values are never overwritten).
//
// Run from apps/api (so .env is found): cd apps/api && node db/migrate12_repeat_rules.js

import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import sql from './client.js';

const file = join(dirname(fileURLToPath(import.meta.url)), 'migrations', '012_repeat_rules.sql');

console.log('Running migration 012 — recipe repeat rules...');
try {
  await sql.unsafe(readFileSync(file, 'utf8'));
  const rows = await sql`
    SELECT category, cooldown_days, default_days FROM recipe_cooldown_settings ORDER BY category
  `;
  for (const r of rows) console.log(`  ${r.category.padEnd(12)} cooldown ${r.cooldown_days}  default ${r.default_days}`);
  console.log('Migration 012 complete.');
} catch (err) {
  console.error('Migration 012 failed:', err.message);
  process.exitCode = 1;
} finally {
  await sql.end();
}
