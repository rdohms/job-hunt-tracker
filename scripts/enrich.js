// Fills in company info for jobs that don't have it yet: `node scripts/enrich.js [--dry-run]`.
// Uses the configured storage backend and only adds `companyInfo`; one lookup per distinct company.
import '../env.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachCompany, companyEnabled } from '../company.js';
import { createStore } from '../storage/index.js';

const dryRun = process.argv.includes('--dry-run');
if (!dryRun && !companyEnabled(process.env)) throw new Error('Set OPENWEBNINJA_API_KEY first');

const store = await createStore(process.env, path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data'));
const all = await store.list();
const missing = all.filter((j) => !j.companyInfo && j.company);
console.log(`${missing.length} of ${all.length} jobs lack company info (storage: ${store.name})`);

if (!dryRun) {
  for (const job of missing) {
    const error = await attachCompany(process.env, job, all);
    if (error) {
      console.error(`Stopping: ${error}`);
      process.exitCode = 1;
      break;
    }
    if (!job.companyInfo) continue;
    // Re-read so edits made while looking up aren't clobbered.
    const fresh = await store.get(job.id);
    if (fresh) await store.put({ ...fresh, companyInfo: job.companyInfo });
    console.log(`${job.company}: ${job.companyInfo.status}`);
  }
}
