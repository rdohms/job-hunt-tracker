// Cloudflare D1 through a Worker binding (env.DB). Same document-per-row schema as the other SQL adapters;
// the table is created by a migration (see the instance's migrations/), not at runtime.
export function d1BindingStore(db) {
  const upsert = (job) =>
    db
      .prepare('INSERT INTO jobs (id, data) VALUES (?1, ?2) ON CONFLICT(id) DO UPDATE SET data = excluded.data')
      .bind(job.id, JSON.stringify(job));

  return {
    name: 'd1 binding',
    async list() {
      const { results } = await db.prepare('SELECT data FROM jobs').all();
      return results.map((r) => JSON.parse(r.data));
    },
    async get(id) {
      const row = await db.prepare('SELECT data FROM jobs WHERE id = ?1').bind(id).first();
      return row ? JSON.parse(row.data) : null;
    },
    async put(job) {
      await upsert(job).run();
    },
    // One round trip for many writes (a drag-reorder can touch a whole column).
    async putMany(jobs) {
      for (let i = 0; i < jobs.length; i += 50) await db.batch(jobs.slice(i, i + 50).map(upsert));
    },
    async remove(id) {
      await db.prepare('DELETE FROM jobs WHERE id = ?1').bind(id).run();
    },
  };
}
