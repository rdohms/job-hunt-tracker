// Picks the storage adapter from STORAGE (json | sqlite | d1). Default: json.
// Every adapter exposes: list(), get(id) -> job|null, put(job), putMany(jobs), remove(id).
import path from 'node:path';
import { jsonStore } from './json.js';
import { sqliteStore } from './sqlite.js';
import { d1Store } from './d1.js';

export async function createStore(env = process.env, defaultDir = './data') {
  const dir = path.resolve(env.DATA_DIR || defaultDir);
  const kind = (env.STORAGE || 'json').toLowerCase();
  switch (kind) {
    case 'json':
      return jsonStore({ dir });
    case 'sqlite':
      return sqliteStore({ file: path.resolve(env.SQLITE_PATH || path.join(dir, 'jobs.db')) });
    case 'd1':
      return d1Store({ accountId: env.CF_ACCOUNT_ID, databaseId: env.D1_DATABASE_ID, token: env.CF_API_TOKEN });
    default:
      throw new Error(`Unknown STORAGE "${kind}" (use json, sqlite or d1)`);
  }
}
