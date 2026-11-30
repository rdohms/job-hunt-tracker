// One pretty-printed JSON file per job in `dir`. The original (and default) backend.
import { promises as fs } from 'node:fs';
import path from 'node:path';

export async function jsonStore({ dir }) {
  await fs.mkdir(dir, { recursive: true });
  const file = (id) => path.join(dir, `${id}.json`);
  const read = async (p) => JSON.parse(await fs.readFile(p, 'utf8'));

  return {
    name: `json (${dir})`,
    async list() {
      const names = (await fs.readdir(dir)).filter((n) => n.endsWith('.json'));
      return Promise.all(names.map((n) => read(path.join(dir, n))));
    },
    async get(id) {
      try {
        return await read(file(id));
      } catch (e) {
        if (e.code === 'ENOENT') return null;
        throw e;
      }
    },
    // Stable, diff-friendly output so commits stay small.
    put: (job) => fs.writeFile(file(job.id), JSON.stringify(job, null, 2) + '\n'),
    putMany: (jobs) => Promise.all(jobs.map((j) => fs.writeFile(file(j.id), JSON.stringify(j, null, 2) + '\n'))),
    remove: (id) => fs.unlink(file(id)),
  };
}
