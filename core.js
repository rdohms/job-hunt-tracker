// Runtime-neutral API: takes a Web `Request`, returns a `Response`. Shared by the Node server (server.js)
// and the Cloudflare Worker (worker.js). No Node-only imports here.
import { scrape, detectAts, parseText, companyFromHost } from './scraper.js';
import { attachCompany, companyEnabled, companyKey } from './company.js';
import { publicPostingUrl } from './public-posting.js';
import { nblmEnabled, askNotebook, matchPrompt, letterPrompt, parseMatch } from './nblm.js';

// `sourced` (found by an AI, awaiting triage) and `trash` (not interested) live outside the main board; the UI gives them their own pages.
const STATUSES = ['sourced', 'saved', 'outreach', 'applied', 'screening', 'interviewing', 'offer', 'rejected', 'trash'];
const WORK_TYPES = ['Remote', 'Hybrid', 'On-site'];
const REJECTION_REASONS = [
  'No response / ghosted',
  'Rejected after application review',
  'Failed recruiter screen',
  'Failed technical interview',
  'Failed hiring manager / team interview',
  'Position filled or cancelled',
  'Compensation mismatch',
  'Location / work-type mismatch',
  'Seniority / experience mismatch',
  'Withdrew',
  'Other',
];
const EDITABLE = ['title', 'company', 'url', 'ats', 'status', 'notes', 'coverLetter', 'referral', 'rejectionReason', 'rejectionNotes', 'pay', 'workType', 'location', 'sourceNote', 'order'];
const SCRAPED = ['title', 'company', 'ats', 'pay', 'workType', 'location', 'description'];

const validId = (id) => /^[a-z0-9-]+$/i.test(id);
const send = (code, body) => Response.json(body, { status: code });
const readBody = async (req) => {
  const raw = await req.text();
  return raw ? JSON.parse(raw) : {};
};

const sortJobs = (jobs) => jobs.sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt));
const topOrder = (all, status) => Math.min(0, ...all.filter((j) => j.status === status).map((j) => j.order)) - 1;
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

const parseHttpUrl = (v) => {
  try {
    const u = new URL(v);
    return /^https?:$/.test(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
};

// Creates a job at the top of `status` and appends it to `all` (the caller's snapshot of every job, so a batch
// needs a single read). `given` holds caller-supplied fields and wins over scraped ones; the page is only
// scraped when title or company is missing. Returns { existing } if the URL is already tracked.
async function addJob(env, store, all, href, status, given = {}) {
  const existing = all.find((j) => j.url === href);
  if (existing) return { existing };
  const scraped = text(given.title, 1) && text(given.company, 1) ? {} : await scrape(href);
  const pick = (k, max = 500) => text(given[k], max) || scraped[k] || '';
  const now = new Date().toISOString();
  const job = {
    id: crypto.randomUUID(),
    title: pick('title'),
    company: pick('company'),
    url: href,
    ats: pick('ats', 100) || detectAts(href) || '',
    status,
    referral: false,
    pay: pick('pay', 200),
    workType: WORK_TYPES.includes(given.workType) ? given.workType : scraped.workType || '',
    location: pick('location', 200),
    notes: '',
    description: pick('description', 20000),
    order: topOrder(all, status),
    createdAt: now,
    updatedAt: now,
    appliedAt: null,
  };
  if (given.sourceNote) job.sourceNote = text(given.sourceNote, 2000);
  const companyError = await attachCompany(env, job, all);
  await store.put(job);
  all.push(job);
  return { job, scrapeError: scraped.error, companyError };
}

async function route(req, store, env) {
  const url = new URL(req.url);
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // drop "api"
  const [resource, id, sub] = parts;
  if (resource !== 'jobs') return send(404, { error: 'not found' });

  if (req.method === 'GET' && !id) {
    // Optional ?status=sourced,saved filter (handy for an AI checking what is already tracked).
    const only = url.searchParams.get('status')?.split(',').filter(Boolean);
    const jobs = sortJobs(await store.list()).filter((j) => !only?.length || only.includes(j.status));
    return send(200, { statuses: STATUSES, rejectionReasons: REJECTION_REASONS, features: { notebooklm: nblmEnabled(env), company: companyEnabled(env) }, jobs });
  }

  // Manual add from the UI (paste a URL): lands in `saved`. If the job was sourced or trashed earlier, the user
  // adding it again is a clear "yes", so it is promoted to `saved` instead of rejected as a duplicate.
  if (req.method === 'POST' && !id) {
    const href = parseHttpUrl((await readBody(req)).url);
    if (!href) return send(400, { error: 'Invalid URL' });
    const all = await store.list();
    const { job, existing, scrapeError } = await addJob(env, store, all, href, 'saved');
    if (!existing) return send(201, { job, scrapeError });
    if (existing.status !== 'sourced' && existing.status !== 'trash') return send(409, { error: 'Already tracked', job: existing });
    Object.assign(existing, { status: 'saved', order: topOrder(all, 'saved'), updatedAt: new Date().toISOString() });
    await store.put(existing);
    return send(200, { job: existing, promoted: true });
  }

  // For AIs / scripts: add jobs to the `sourced` inbox. Body is one job or { jobs: [...] } (max 50):
  //   { url (required), title?, company?, location?, pay?, workType?, description?, ats?, sourceNote? }
  // Missing title/company are scraped from the URL. Duplicates (any status, including trash) are reported, never overwritten.
  if (req.method === 'POST' && id === 'source') {
    let body;
    try {
      body = await readBody(req);
    } catch {
      return send(400, { error: 'Body must be valid JSON' });
    }
    const batch = Array.isArray(body.jobs);
    const items = batch ? body.jobs : [body];
    if (!items.length || items.length > 50) return send(400, { error: 'Send between 1 and 50 jobs' });
    const all = await store.list();
    const results = [];
    for (const item of items) {
      const href = parseHttpUrl(item?.url);
      if (!href) {
        results.push({ result: 'error', url: item?.url ?? null, error: 'Invalid URL' });
        continue;
      }
      try {
        const { job, existing, scrapeError } = await addJob(env, store, all, href, 'sourced', item);
        results.push(existing ? { result: 'duplicate', url: href, job: existing } : { result: 'created', url: href, job, scrapeError });
      } catch (e) {
        results.push({ result: 'error', url: href, error: e.message });
      }
    }
    if (batch) return send(200, { results });
    const [r] = results;
    return send({ created: 201, duplicate: 409, error: 400 }[r.result], r);
  }

  // Bulk reorder after a drag: { columns: { status: [id, ...] } }
  if (req.method === 'POST' && id === 'reorder') {
    const { columns } = await readBody(req);
    const byId = new Map((await store.list()).map((j) => [j.id, j]));
    const now = new Date().toISOString();
    const changed = [];
    for (const [status, ids] of Object.entries(columns)) {
      if (!STATUSES.includes(status)) continue;
      ids.forEach((jid, i) => {
        const j = byId.get(jid);
        if (!j || (j.status === status && j.order === i)) return;
        if (j.status !== status && status === 'applied' && !j.appliedAt) j.appliedAt = now;
        Object.assign(j, { status, order: i, updatedAt: now });
        changed.push(j);
      });
    }
    await store.putMany(changed);
    return send(200, { ok: true });
  }

  if (!id || !validId(id)) return send(404, { error: 'not found' });

  let job = await store.get(id);
  if (!job) return send(404, { error: 'not found' });

  if (req.method === 'GET') return send(200, { job });

  // Re-run the scraper; overwrite only fields it actually found. Notes/status/referral are never touched.
  if (req.method === 'POST' && sub === 'rescrape') {
    const scraped = await scrape(job.url);
    const before = companyKey(job.company);
    for (const k of SCRAPED) if (scraped[k]) job[k] = scraped[k];
    if (companyKey(job.company) !== before) delete job.companyInfo;
    job.updatedAt = new Date().toISOString();
    await store.put(job);
    return send(200, { job, scrapeError: scraped.error });
  }

  // Scraping failed (or got it wrong): the user pastes the posting text and we run the text heuristics on it.
  // The text becomes the description. Pay, work type and location are overwritten when found; title and company
  // only when they are empty or placeholders (the "Untitled role" fallback, or the guess from the URL's host).
  if (req.method === 'POST' && sub === 'parse') {
    const body = await readBody(req);
    const pasted = typeof body.text === 'string' ? body.text.slice(0, 200_000) : '';
    if (pasted.trim().length < 20) return send(400, { error: 'Paste the job posting text first' });
    const parsed = parseText(pasted);
    const filled = [];
    for (const k of ['pay', 'workType', 'location']) {
      if (parsed[k] && parsed[k] !== job[k]) {
        job[k] = parsed[k];
        filled.push(k);
      }
    }
    if (parsed.title && (!job.title || job.title === 'Untitled role')) {
      job.title = parsed.title;
      filled.push('title');
    }
    if (parsed.company && (!job.company || job.company === companyFromHost(job.url))) {
      job.company = parsed.company;
      delete job.companyInfo; // looked up under the old name
      filled.push('company');
    }
    job.description = parsed.description;
    job.updatedAt = new Date().toISOString();
    await store.put(job);
    return send(200, { job, filled });
  }

  // (Re)look up the company. A failure leaves the stored info untouched.
  if (req.method === 'POST' && sub === 'company') {
    if (!companyEnabled(env)) return send(501, { error: 'Company lookup is not configured (set OPENWEBNINJA_API_KEY)' });
    if (!companyKey(job.company)) return send(400, { error: 'This job has no company name' });
    const found = { ...job };
    const error = await attachCompany(env, found, [], { force: true });
    if (error) return send(502, { error });
    // Re-read so edits made while looking up aren't clobbered.
    job = (await store.get(id)) ?? job;
    Object.assign(job, { companyInfo: found.companyInfo, updatedAt: new Date().toISOString() });
    await store.put(job);
    return send(200, { job });
  }

  // NotebookLM-backed features (local bridge only). Failures leave the job untouched.
  if (req.method === 'POST' && (sub === 'match' || sub === 'cover-letter')) {
    if (!nblmEnabled(env)) return send(501, { error: 'NotebookLM is not configured (set NOTEBOOK_ID)' });
    try {
      let result;
      if (sub === 'match') {
        result = parseMatch(await askNotebook(env, matchPrompt(job, publicPostingUrl(env, job))));
      } else {
        result = (await askNotebook(env, letterPrompt(job, publicPostingUrl(env, job)))).trim();
        if (!result) throw new Error('NotebookLM returned an empty letter');
      }
      // The call can take a while; re-read so edits made meanwhile (notes etc.) aren't clobbered.
      job = (await store.get(id)) ?? job;
      const now = new Date().toISOString();
      if (sub === 'match') job.match = { ...result, at: now };
      else Object.assign(job, { coverLetter: result, coverLetterAt: now });
      job.updatedAt = now;
      await store.put(job);
      return send(200, { job });
    } catch (e) {
      return send(e.status === 429 ? 429 : 502, { error: e.message });
    }
  }

  if (req.method === 'PATCH') {
    const body = await readBody(req);
    const before = companyKey(job.company);
    for (const k of EDITABLE) if (k in body) job[k] = body[k];
    // A corrected company name makes the stored company info wrong.
    if (companyKey(job.company) !== before) delete job.companyInfo;
    if (!STATUSES.includes(job.status)) return send(400, { error: 'Invalid status' });
    job.updatedAt = new Date().toISOString();
    await store.put(job);
    return send(200, { job });
  }

  if (req.method === 'DELETE') {
    await store.remove(id);
    return send(200, { ok: true });
  }

  return send(405, { error: 'method not allowed' });
}

// `env` carries the optional NotebookLM settings (see nblm.js).
export async function handleApi(req, store, env = {}) {
  try {
    return await route(req, store, env);
  } catch (e) {
    if (e instanceof SyntaxError) return send(400, { error: 'Body must be valid JSON' });
    console.error(e);
    return send(500, { error: e.message });
  }
}
