// Copy every job from one storage backend to another (non-destructive: only upserts into the target).
//   node scripts/migrate.js <from> <to>      e.g.  node scripts/migrate.js json sqlite
// Each side is configured with the usual env vars (DATA_DIR, SQLITE_PATH, CF_*, D1_*), read via .env.
import '../env.js';
import { createStore } from '../storage/index.js';

const [from, to] = process.argv.slice(2);
if (!from || !to || from === to) {
  console.error('usage: node scripts/migrate.js <json|sqlite|d1> <json|sqlite|d1>');
  process.exit(1);
}
const src = await createStore({ ...process.env, STORAGE: from }, './data');
const dst = await createStore({ ...process.env, STORAGE: to }, './data');
const jobs = await src.list();
await dst.putMany(jobs);
console.log(`Copied ${jobs.length} jobs: ${src.name} -> ${dst.name}`);
