// Cloudflare Worker entry: Access check, then the shared API on a D1 binding, then static assets.
// Instances point wrangler.jsonc `main` at this file (see job-hunt-tracker-data-v2).
//   Bindings: DB (D1), ASSETS (static files from public/). Vars: ACCESS_TEAM_DOMAIN, ACCESS_AUD.
//   Optional NotebookLM vars and secrets: see nblm.js.
import { authenticate } from './access.js';
import { handleApi } from './core.js';
import { d1BindingStore } from './storage/d1-binding.js';

export default {
  async fetch(request, env) {
    const auth = await authenticate(request, env);
    if (!auth.ok) return auth.response;
    const { pathname } = new URL(request.url);
    // Machine identities (AI bots using an Access service token) may only push to the sourced inbox.
    if (!auth.human && !(request.method === 'POST' && pathname === '/api/jobs/source')) {
      return new Response('Forbidden: this credential may only POST /api/jobs/source', { status: 403 });
    }
    if (pathname.startsWith('/api/')) return handleApi(request, d1BindingStore(env.DB), env);
    return env.ASSETS.fetch(request);
  },
};
