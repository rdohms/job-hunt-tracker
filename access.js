// Verifies the Cloudflare Access JWT (Cf-Access-Jwt-Assertion) so the Worker only ever serves requests that
// went through Access. It fails CLOSED: with no Access config every request is refused, so a fresh deploy is
// never exposed. Set ACCESS_DISABLED=true (local `wrangler dev` only) to skip the check.
//   ACCESS_TEAM_DOMAIN  e.g. myteam.cloudflareaccess.com   (Zero Trust > Settings > Custom pages)
//   ACCESS_AUD          Application Audience (AUD) tag(s) of the Access application(s) fronting this Worker,
//                       comma-separated (e.g. the Google-login app and the bot service-token app)
// Identities: a token with an `email` claim is a person (full access). Anything else, e.g. an Access service
// token used by an AI bot, is a machine identity, which worker.js restricts to the sourcing endpoint.

const b64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const json = (s) => JSON.parse(new TextDecoder().decode(b64url(s)));
const deny = (status, msg) => new Response(msg, { status, headers: { 'content-type': 'text/plain' } });

let jwks = { team: '', at: 0, keys: [] };
async function keysFor(team, force = false) {
  if (!force && jwks.team === team && Date.now() - jwks.at < 3600_000) return jwks.keys;
  const res = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`could not load Access certs (${res.status})`);
  jwks = { team, at: Date.now(), keys: (await res.json()).keys };
  return jwks.keys;
}

async function verify(token, team, auds) {
  const [h, p, sig] = token.split('.');
  if (!h || !p || !sig) throw new Error('malformed token');
  const header = json(h);
  if (header.alg !== 'RS256') throw new Error('unsupported alg');
  let jwk = (await keysFor(team)).find((k) => k.kid === header.kid);
  jwk ??= (await keysFor(team, true)).find((k) => k.kid === header.kid); // keys rotate
  if (!jwk) throw new Error('unknown signing key');
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64url(sig), new TextEncoder().encode(`${h}.${p}`));
  if (!ok) throw new Error('bad signature');
  const claims = json(p);
  const now = Date.now() / 1000;
  if (claims.iss !== `https://${team}`) throw new Error('wrong issuer');
  if (![].concat(claims.aud).some((a) => auds.includes(a))) throw new Error('wrong audience');
  if (!(claims.exp > now) || claims.nbf > now) throw new Error('token expired');
  return claims;
}

// Returns { ok: true, human } when the request may proceed, or { ok: false, response } when it must be refused.
export async function authenticate(request, env) {
  if (env.ACCESS_DISABLED === 'true') return { ok: true, human: true };
  const team = (env.ACCESS_TEAM_DOMAIN || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
  const auds = (env.ACCESS_AUD || '').split(',').map((a) => a.trim()).filter(Boolean);
  if (!team || !auds.length) return { ok: false, response: deny(403, 'Refusing to serve: ACCESS_TEAM_DOMAIN and ACCESS_AUD are not configured.') };
  const token = request.headers.get('cf-access-jwt-assertion');
  if (!token) return { ok: false, response: deny(403, 'Forbidden: no Cloudflare Access token. Reach this app through its Access-protected URL.') };
  try {
    const claims = await verify(token, team, auds);
    return { ok: true, human: typeof claims.email === 'string' && claims.email !== '' };
  } catch (e) {
    return { ok: false, response: deny(403, `Forbidden: ${e.message}`) };
  }
}
