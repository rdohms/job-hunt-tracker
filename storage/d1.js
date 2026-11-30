// Cloudflare D1 over its REST API (plain fetch, no wrangler or SDK needed).
// Needs an API token with "D1 Edit" permission. Same document-per-row schema as the sqlite adapter.
export async function d1Store({ accountId, databaseId, token }) {
  const missing = Object.entries({ CF_ACCOUNT_ID: accountId, D1_DATABASE_ID: databaseId, CF_API_TOKEN: token })
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (missing.length) throw new Error(`STORAGE=d1 requires ${missing.join(', ')}`);

  const base = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}`;

  async function call(endpoint, body) {
    const res = await fetch(`${base}/${endpoint}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.success === false) {
      throw new Error(`D1 request failed (${res.status}): ${json.errors?.map((e) => e.message).join('; ') || res.statusText}`);
    }
    return json.result;
  }

  const query = async (sql, params = []) => (await call('query', { sql, params }))[0].results;
  const UPSERT = 'INSERT INTO jobs (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data';

  await query('CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, data TEXT NOT NULL)');

  return {
    name: `d1 (${databaseId})`,
    async list() {
      return (await query('SELECT data FROM jobs')).map((r) => JSON.parse(r.data));
    },
    async get(id) {
      const [row] = await query('SELECT data FROM jobs WHERE id = ?', [id]);
      return row ? JSON.parse(row.data) : null;
    },
    async put(job) {
      await query(UPSERT, [job.id, JSON.stringify(job)]);
    },
    // One round trip for many writes (a drag-reorder can touch a whole column).
    async putMany(jobs) {
      if (!jobs.length) return;
      for (let i = 0; i < jobs.length; i += 50) {
        const batch = jobs.slice(i, i + 50).map((j) => ({ sql: UPSERT, params: [j.id, JSON.stringify(j)] }));
        await call('query', { batch });
      }
    },
    async remove(id) {
      await query('DELETE FROM jobs WHERE id = ?', [id]);
    },
  };
}
