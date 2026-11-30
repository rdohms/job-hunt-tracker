// Print SQL that upserts every job from a backend into a D1/SQLite `jobs(id, data)` table.
//   node scripts/export-sql.js [from=json] > jobs.sql
// Read-only on the source. Apply with `wrangler d1 execute <db> --file jobs.sql` (add --remote for production).
import '../env.js';
import { createStore } from '../storage/index.js';

const from = process.argv[2] || 'json';
const store = await createStore({ ...process.env, STORAGE: from }, './data');
const jobs = (await store.list()).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
const q = (s) => `'${s.replaceAll("'", "''")}'`;

for (const job of jobs) {
  const stmt = `INSERT INTO jobs (id, data) VALUES (${q(job.id)}, ${q(JSON.stringify(job))}) ON CONFLICT(id) DO UPDATE SET data = excluded.data;`;
  // D1 rejects statements over 100 KB.
  if (Buffer.byteLength(stmt) > 100_000) throw new Error(`Job ${job.id} (${job.title}) is too large for one D1 statement`);
  console.log(stmt);
}
console.error(`Exported ${jobs.length} jobs from ${store.name}`);
