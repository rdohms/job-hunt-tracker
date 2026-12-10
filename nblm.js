// Client for the local NotebookLM bridge (bridge/app.py) + prompts for job matching and cover letters.

// Config is passed in as `env`: process.env under Node, the vars and secrets object on Workers.
//   NOTEBOOK_ID                              enables the features
//   BRIDGE_URL                               default http://127.0.0.1:8000
//   BRIDGE_CLIENT_ID, BRIDGE_CLIENT_SECRET   Cloudflare Access service token, for a bridge behind a tunnel
export const nblmEnabled = (env) => Boolean(env.NOTEBOOK_ID);

// Below Cloudflare's 125s proxy limit. The bridge gives up a little earlier (see bridge/app.py).
const TIMEOUT_MS = 120_000;

const BUSY = 'NotebookLM is busy, try again shortly';
const OFFLINE = 'NotebookLM bridge is offline';
const SLOW = 'NotebookLM took too long to answer, try again';
const REJECTED = 'The NotebookLM bridge rejected the credentials (check BRIDGE_CLIENT_ID and BRIDGE_CLIENT_SECRET)';
// Used when the response has no `detail` from the bridge, i.e. it came from a proxy in front of it.
const STATUS_ERRORS = { 301: REJECTED, 302: REJECTED, 401: REJECTED, 403: REJECTED, 429: BUSY, 502: OFFLINE, 504: SLOW, 524: SLOW, 530: OFFLINE };

const bridgeError = (message, status) => Object.assign(new Error(message), { status });

// The bridge answers one question at a time (NotebookLM keeps one running conversation per notebook, so every
// prompt is also standalone). It refuses a second call with 429 instead of queueing it.
export async function askNotebook(env, question) {
  const headers = { 'content-type': 'application/json' };
  if (env.BRIDGE_CLIENT_ID && env.BRIDGE_CLIENT_SECRET) {
    headers['cf-access-client-id'] = env.BRIDGE_CLIENT_ID;
    headers['cf-access-client-secret'] = env.BRIDGE_CLIENT_SECRET;
  }
  let res;
  try {
    res = await fetch(`${env.BRIDGE_URL || 'http://127.0.0.1:8000'}/notebooks/${env.NOTEBOOK_ID}/ask`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ question }),
      redirect: 'manual', // an Access login redirect means the credentials were not accepted
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    if (e.name === 'TimeoutError') throw bridgeError(SLOW);
    if (e.cause?.code === 'ECONNREFUSED') throw bridgeError(`${OFFLINE} (locally, use \`npm run start:all\`)`);
    throw bridgeError(`NotebookLM bridge error: ${e.message}`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = typeof data.detail === 'string' ? data.detail : '';
    throw bridgeError(detail || STATUS_ERRORS[res.status] || `NotebookLM bridge returned ${res.status}`, res.status);
  }
  if (typeof data.answer !== 'string') throw bridgeError('NotebookLM bridge returned no answer');
  return data.answer;
}

// NotebookLM reads the posting from the inline URL, so we send only the link (long pasted text trips its size limit).
// When a public copy of the posting is configured (see public-posting.js), it is offered as a fallback for pages
// NotebookLM cannot read, such as ones rendered by JavaScript.
const jobBlock = (job, copyUrl = '') =>
  copyUrl ? `${job.url}\n\nIf you cannot read the posting at the URL above, use this copy of the same posting instead:\n${copyUrl}` : job.url;

const STANDALONE =
  'This is a standalone task: ignore any other jobs discussed earlier in this conversation. ' +
  "Base everything on the candidate's real background in this notebook's sources (resume etc.) and never invent experience.";

export const matchPrompt = (job, copyUrl) => `${STANDALONE}

Evaluate how well the candidate fits the job posting at this URL.
Respond with ONLY a JSON object (no markdown fences, no commentary) with exactly these keys:
{"score": integer 0-100, "verdict": "strong" | "maybe" | "weak", "summary": "max 2 sentences", "strengths": [short strings], "gaps": [short strings], "redFlags": [short strings about the posting: seniority/pay/location/stack mismatches, or empty]}

${jobBlock(job, copyUrl)}`;

export const letterPrompt = (job, copyUrl) => `${STANDALONE}

Write a short, objective cover letter for the job posting at this URL: 150-200 words, at most 3 short paragraphs. Plain factual tone, no flattery, buzzwords or filler. Lead with the most relevant concrete experience and results for this role. Use "Hiring Team" if no name is known. Output ONLY the letter text.

${jobBlock(job, copyUrl)}`;

export function parseMatch(answer) {
  const text = String(answer).replace(/```(?:json)?/gi, '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('NotebookLM did not return JSON');
  let o;
  try {
    o = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new Error('NotebookLM returned malformed JSON');
  }
  const list = (v) => (Array.isArray(v) ? v.map(String).filter(Boolean) : []);
  const score = Math.max(0, Math.min(100, Math.round(Number(o.score))));
  if (!Number.isFinite(score)) throw new Error('NotebookLM match had no numeric score');
  const verdict = ['strong', 'maybe', 'weak'].includes(o.verdict) ? o.verdict : score >= 75 ? 'strong' : score >= 50 ? 'maybe' : 'weak';
  return { score, verdict, summary: String(o.summary || ''), strengths: list(o.strengths), gaps: list(o.gaps), redFlags: list(o.redFlags) };
}
