import { b64url, b64urlDecode, randomToken, sha256 } from './crypto.js';

const PROVIDERS = {
  // Общият вход на БУЛАДМИН (id.buladmin.eu). Освен с КЕП се влиза само през него.
  // Имейлът там винаги е потвърден, а `otp` значи, че човекът е въвел и код от телефона си.
  buladmin: {
    enabled: (env) => !!(env.BULADMIN_ID_ORIGIN && env.BULADMIN_ID_SECRET),
    authUrl: (env) => `${env.BULADMIN_ID_ORIGIN}/oauth/authorize`,
    tokenUrl: (env) => `${env.BULADMIN_ID_ORIGIN}/oauth/token`,
    clientId: () => 'cloud',
    clientAuth: async (env) => ({ client_secret: env.BULADMIN_ID_SECRET }),
    issuerOk: (c, env) => c.iss === env.BULADMIN_ID_ORIGIN,
    identity: (c) => ({
      sub: `buladmin:${c.sub}`,
      provider: 'buladmin',
      email: c.email_verified ? c.email || '' : '',
      name: c.name || '',
      mfa: Array.isArray(c.amr) && c.amr.includes('otp'),
    }),
  },
};

export const isProvider = (name, env) =>
  Object.hasOwn(PROVIDERS, name) && (PROVIDERS[name].enabled?.(env) ?? true);
const urlOf = (value, env) => (typeof value === 'function' ? value(env) : value);

const redirectUri = (env, provider) => `${env.APP_ORIGIN}/api/auth/${provider}/callback`;

// `silent`: влиза само ако човекът вече е влязъл в общия вход.
export async function beginLogin(env, provider, { silent = false } = {}) {
  const p = PROVIDERS[provider];
  const flow = { provider, state: randomToken(), nonce: randomToken(), verifier: randomToken(48) };
  const params = new URLSearchParams({
    client_id: p.clientId(env),
    response_type: 'code',
    redirect_uri: redirectUri(env, provider),
    scope: 'openid email profile',
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: b64url(await sha256(flow.verifier)),
    code_challenge_method: 'S256',
    prompt: silent ? 'none' : 'select_account',
  });
  return { flow, url: `${urlOf(p.authUrl, env)}?${params}` };
}

function decodeClaims(idToken) {
  const part = String(idToken || '').split('.')[1];
  if (!part) throw new Error('missing id_token');
  return JSON.parse(new TextDecoder().decode(b64urlDecode(part)));
}

// id_token идва директно от token endpoint-а през TLS, затова по OIDC Core 3.1.3.7
// подписът може да не се проверява; всички останали твърдения се проверяват.
export async function completeLogin(env, provider, flow, code, fetchImpl, nowMs = Date.now()) {
  const p = PROVIDERS[provider];
  // Worker не стига до друг Worker в същия домейн през обикновен адрес, затова към id се минава по вътрешната връзка.
  const send = env.BULADMIN_ID ? (...args) => env.BULADMIN_ID.fetch(...args) : fetchImpl;
  const res = await send(urlOf(p.tokenUrl, env), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: p.clientId(env),
      ...(await p.clientAuth(env, nowMs)),
      redirect_uri: redirectUri(env, provider),
      code_verifier: flow.verifier,
    }),
  });
  if (!res.ok) throw new Error(`token endpoint ${res.status}`);
  const claims = decodeClaims((await res.json()).id_token);
  const nowSec = nowMs / 1000;
  if (!p.issuerOk(claims, env)) throw new Error('bad issuer');
  if (claims.aud !== p.clientId(env)) throw new Error('bad audience');
  if (!(claims.exp > nowSec)) throw new Error('expired id_token');
  if (claims.nonce !== flow.nonce) throw new Error('bad nonce');
  if (!claims.sub) throw new Error('missing sub');
  return p.identity(claims);
}
