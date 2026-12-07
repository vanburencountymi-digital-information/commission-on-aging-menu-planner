import 'dotenv/config';
import fs from 'node:fs/promises';
import sql from './client.js';
const url=new URL(process.env.DATABASE_URL);
if (!['localhost','127.0.0.1','[::1]'].includes(url.hostname) || url.searchParams.has('host')) {
  await sql.end();
  throw new Error('This developer runner only permits loopback PostgreSQL. Shared migrations belong to the project database owner.');
}
try {
  const migration=await fs.readFile(new URL('./migrations/011_dietary_labels.sql',import.meta.url),'utf8');
  await sql.begin(tx=>tx.unsafe(migration));
  console.log('Local migration 011 complete.');
} finally {await sql.end();}
