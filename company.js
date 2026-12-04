// Company facts and employer ratings from OpenWeb Ninja's Glassdoor Company Data API. Optional: off unless
// OPENWEBNINJA_API_KEY is set. Runtime-neutral (runs on Node and Workers): config comes from the `env` argument.
// https://www.openwebninja.com/api/company-database/llms.txt

const ENDPOINT = 'https://api.openwebninja.com/company-database/search';
const TIMEOUT_MS = 8000;
const LIMIT = 3; // quota is billed per company record returned, so keep this small
const FIELDS = 'employer_id,name,website,website_domain,industry,company_type,year_founded,hq_country,size,description,rating,review_count,recommend_to_friend_rating,work_life_balance_rating';

export const companyEnabled = (env) => Boolean(env.OPENWEBNINJA_API_KEY);

const SUFFIXES = /(?:\s+(?:inc|llc|ltd|limited|gmbh|bv|b v|nv|ag|sa|plc|corp|corporation|co))+$/;
export const companyKey = (name) =>
  String(name || '').toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(SUFFIXES, '');

// First couple of sentences: employer descriptions on Glassdoor are often long marketing copy.
function shorten(text, max = 300) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  const sentences = flat.match(/.+?[.!?](?=\s|$)/g);
  const short = sentences ? sentences.slice(0, 2).join('').trim() : flat;
  return short.length > max ? `${short.slice(0, max).replace(/\s+\S*$/, '')}…` : short;
}

// Only an exact name match is trusted: showing nothing beats showing another company's rating.
// Between namesakes, the one with the most reviews is the likeliest.
export function pickCompany(name, companies) {
  const key = companyKey(name);
  return companies
    .filter((c) => companyKey(c.name) === key)
    .sort((a, b) => (b.review_count || 0) - (a.review_count || 0))[0];
}

function toInfo(c) {
  const rated = c.review_count > 0 && c.rating > 0;
  const info = {
    status: 'found',
    name: c.name,
    summary: shorten(c.description),
    industry: c.industry,
    hqCountry: c.hq_country,
    size: c.size,
    founded: c.year_founded,
    type: c.company_type,
    website: /^https?:\/\//i.test(c.website || '') ? c.website : undefined,
    rating: rated ? c.rating : undefined,
    reviewCount: rated ? c.review_count : undefined,
    recommend: rated ? c.recommend_to_friend_rating : undefined,
    workLife: rated ? c.work_life_balance_rating || undefined : undefined,
    glassdoorId: c.employer_id,
  };
  return Object.fromEntries(Object.entries(info).filter(([, v]) => v !== undefined && v !== ''));
}

export async function lookupCompany(env, name) {
  const url = `${ENDPOINT}?${new URLSearchParams({ name, limit: String(LIMIT), fields: FIELDS })}`;
  const res = await fetch(url, { headers: { 'x-api-key': env.OPENWEBNINJA_API_KEY }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !Array.isArray(body.data?.companies)) {
    throw Object.assign(new Error(`Company lookup failed (${res.status}${body.error?.message ? `: ${body.error.message}` : ''})`), { status: res.status });
  }
  const match = pickCompany(name, body.data.companies);
  return { ...(match ? toInfo(match) : { status: 'not_found' }), query: name, at: new Date().toISOString() };
}

// Sets job.companyInfo, reusing what another job at the same company already has (unless `force`). Never throws:
// a failed lookup leaves the job as it was, to be retried later. Returns an error message, if any.
export async function attachCompany(env, job, all, { force = false } = {}) {
  const key = companyKey(job.company);
  if (!companyEnabled(env) || !key || (job.companyInfo && !force)) return;
  const known = !force && all.find((j) => j.companyInfo && companyKey(j.company) === key);
  if (known) {
    job.companyInfo = known.companyInfo;
    return;
  }
  try {
    job.companyInfo = await lookupCompany(env, job.company.trim());
  } catch (e) {
    console.error(e.message);
    return e.message;
  }
}
