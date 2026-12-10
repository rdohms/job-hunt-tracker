// A public, read-only copy of a job posting as we scraped it, for NotebookLM to read when it can't load the
// original page (JavaScript-rendered pages such as Ashby's). Runtime-neutral; served by worker.js before the Access
// check, which is why it is deliberately tiny and strict:
//   - off unless PUBLIC_POSTING_BASE (the https origin of this deployment) is set; then /p/<job id> answers 404
//   - GET only, and only the fields listed in `page()` below. Never notes, status, match, cover letter, company
//     info or anything else on the job.
// The job id is a random UUID, so the link is unguessable but not secret: anyone who has it can read the posting.

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The configured origin, or '' when the feature is off or the value is not a plain https origin.
export function publicBase(env) {
  try {
    const u = new URL(String(env?.PUBLIC_POSTING_BASE || '').trim());
    return u.protocol === 'https:' && !u.username && !u.password ? u.origin : '';
  } catch {
    return '';
  }
}

// The public link for a job, or '' when off or when there is no scraped text worth pointing to.
export const publicPostingUrl = (env, job) => (publicBase(env) && job.description?.trim() ? `${publicBase(env)}/p/${job.id}` : '');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function page(job) {
  const facts = [
    ['Company', job.company],
    ['Location', job.location],
    ['Work type', job.workType],
    ['Pay', job.pay],
    ['Recruitment system', job.ats],
    ['Original posting', job.url],
  ].filter(([, v]) => v);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(job.title || 'Job posting')}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem}dt{font-weight:600}dd{margin:0 0 .5rem}.d{white-space:pre-wrap}</style>
</head><body><h1>${esc(job.title || 'Job posting')}</h1>
<dl>${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
<h2>Description</h2><div class="d">${esc(job.description)}</div>
</body></html>`;
}

const HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'x-robots-tag': 'noindex, nofollow',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
};
const notFound = () => new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } });

// Returns a Response if `req` is a request for a public posting, otherwise null (the caller carries on as usual).
export async function handlePublicPosting(req, store, env) {
  const { pathname } = new URL(req.url);
  if (!pathname.startsWith('/p/')) return null;
  const id = pathname.slice(3);
  if (req.method !== 'GET' || !publicBase(env) || !ID.test(id)) return notFound();
  const job = await store.get(id);
  return job?.description?.trim() ? new Response(page(job), { headers: HEADERS }) : notFound();
}
