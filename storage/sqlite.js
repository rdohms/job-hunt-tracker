// Local SQLite file via Node's built-in node:sqlite (no npm dependency; needs Node >= 22.5).
// Each job is stored as a JSON document so the schema never has to track job fields.
import { promises as fs } from 'node:fs';
import path from 'node:path';

export async function sqliteStore({ file }) {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = await import('node:sqlite'));
  } catch {
    throw new Error('STORAGE=sqlite needs Node >= 22.5 (node:sqlite is unavailable)');
  }
  await fs.mkdir(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, data TEXT NOT NULL)');

  const upsert = db.prepare('INSERT INTO jobs (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data');
  const getOne = db.prepare('SELECT data FROM jobs WHERE id = ?');
  const getAll = db.prepare('SELECT data FROM jobs');
  const del = db.prepare('DELETE FROM jobs WHERE id = ?');

  return {
    name: `sqlite (${file})`,
    async list() {
      return getAll.all().map((r) => JSON.parse(r.data));
    },
    async get(id) {
      const row = getOne.get(id);
      return row ? JSON.parse(row.data) : null;
    },
    async put(job) {
      upsert.run(job.id, JSON.stringify(job));
    },
    async putMany(jobs) {
      db.exec('BEGIN');
      try {
        for (const j of jobs) upsert.run(j.id, JSON.stringify(j));
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    async remove(id) {
      del.run(id);
    },
  };
}
