// Общият вход (id.buladmin.eu): кой профил отваря и какво не може да отвори.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SESSION_COOKIE } from '../src/app.js';
import { b64url, signToken } from '../src/crypto.js';
import { env, ORIGIN, setup, user } from './helpers.js';

const ID = 'https://id.example';
const ON = { BULADMIN_ID_ORIGIN: ID, BULADMIN_ID_SECRET: 'tayna' };
const tokens = (claims = {}) => async () => Response.json({
  id_token: `x.${b64url(new TextEncoder().encode(JSON.stringify({
    iss: ID, aud: 'cloud', exp: 9e9, nonce: 'n1', sub: 'p-1', email: 'user@x.bg', email_verified: true, name: 'Човек', ...claims,
  })))}.y`,
});
async function back(app, flow = {}, session = '') {
  const token = await signToken({ provider: 'buladmin', state: 's1', nonce: 'n1', verifier: 'v', ...flow }, env.SESSION_SECRET, 600, Date.parse('2026-11-14T10:00:00Z'));
  return app(new Request(`${ORIGIN}/api/auth/buladmin/callback?state=s1&code=c`, { headers: { cookie: `__Host-bc_oauth=${token}${session}` } }));
}
const get = async (store, id) => (await store.find('users', 'id', id))[0];
const signedIn = (res) => res.headers.getSetCookie().some((c) => c.startsWith(`${SESSION_COOKIE}=`) && !c.includes('Max-Age=0'));

test('Без тайна общият вход е изключен', async () => {
  const { call } = setup();
  assert.equal((await call('GET', '/api/auth/buladmin/start')).status, 404);
});

test('Началото: тихият вход пита без екран', async () => {
  const { call } = setup({}, { env: ON });
  const prompt = (location) => new URL(location).searchParams.get('prompt');
  const start = await call('GET', '/api/auth/buladmin/start');
  assert.ok(start.headers.get('location').startsWith(`${ID}/oauth/authorize?client_id=cloud&`));
  assert.equal(prompt(start.headers.get('location')), 'select_account');
  assert.equal(prompt((await call('GET', '/api/auth/buladmin/start?silent=1')).headers.get('location')), 'none');
});

test('Кодът се сменя по вътрешната връзка, а не през интернет', async () => {
  let asked;
  const { app } = setup({}, {
    env: { ...ON, BULADMIN_ID: { fetch: async (url, init) => { asked = { url, body: init.body }; return tokens()(); } } },
    fetchImpl: async () => { throw new Error('през интернет'); },
  });
  assert.equal((await back(app)).headers.get('location'), '/app.html');
  assert.equal(asked.url, `${ID}/oauth/token`);
  assert.equal(asked.body.get('client_secret'), 'tayna');
});

test('Съществуващ профил се свързва по доказания имейл и после се познава по номера', async () => {
  const { app, store } = setup({}, { env: ON, fetchImpl: tokens() });
  assert.ok(signedIn(await back(app, { silent: true })));
  assert.equal((await get(store, 'user@x.bg')).buladminId, 'buladmin:p-1');
  const later = setup({ users: store.tables.users }, { env: ON, fetchImpl: tokens({ email: 'smenen@x.bg' }) });
  assert.ok(signedIn(await back(later.app)));
  assert.equal(await get(later.store, 'smenen@x.bg'), undefined);
});

test('Профил с недоказан имейл: старите сесии спират, собственикът влиза', async () => {
  const { app, call, store } = setup({ users: [user('user@x.bg', { verifyTokenHash: 'h' })] }, { env: ON, fetchImpl: tokens() });
  assert.equal((await call('GET', '/api/me', { as: 'user@x.bg' })).data.authenticated, false);
  assert.ok(signedIn(await back(app)));
  const u = await get(store, 'user@x.bg');
  assert.equal(u.sessionVersion, '1');
  assert.ok(u.emailVerifiedAt);
});

test('Администратор на БУЛАДМИН се свързва само с код от телефона, после влиза както всички', async () => {
  const { app, store } = setup({}, { env: ON, fetchImpl: tokens({ email: 'staff@buladmin.eu' }) });
  const refused = await back(app);
  assert.equal(refused.headers.get('location'), '/?error=admin');
  assert.equal(signedIn(refused), false);
  assert.equal((await get(store, 'staff@buladmin.eu')).buladminId, undefined);
  const s = setup({}, { env: ON, fetchImpl: tokens({ email: 'staff@buladmin.eu', amr: ['pwd', 'otp', 'mfa'] }) });
  assert.ok(signedIn(await back(s.app)));
  assert.equal((await get(s.store, 'staff@buladmin.eu')).buladminId, 'buladmin:p-1');
});

test('Имейл, вече свързан с друг профил в id, не се отваря', async () => {
  const { app } = setup({ users: [user('user@x.bg', { buladminId: 'buladmin:p-9' })] }, { env: ON, fetchImpl: tokens() });
  assert.equal((await back(app)).headers.get('location'), '/?error=exists');
});

test('Поканен човек влиза с имейла от поканата и вижда фирмата', async () => {
  const { app, call } = setup({}, { env: ON, fetchImpl: tokens({ email: 'Nov@x.bg' }) });
  await call('POST', '/api/org/members', { as: 'admin@x.bg', body: { email: 'nov@x.bg', role: 'Потребител' } });
  assert.ok(signedIn(await back(app)));
  assert.deepEqual((await call('GET', '/api/me', { as: 'nov@x.bg' })).data.orgs.map((o) => o.id), ['ORG-A']);
});

test('Тихият вход не отваря нов профил и не показва грешка', async () => {
  const fresh = setup({}, { env: ON, fetchImpl: tokens({ email: 'nov@z.bg' }) });
  assert.equal((await back(fresh.app, { silent: true })).headers.get('location'), '/?sso=new');
  assert.equal(await get(fresh.store, 'nov@z.bg'), undefined);
  assert.ok(signedIn(await back(fresh.app)));
  assert.ok((await get(fresh.store, 'nov@z.bg')).emailVerifiedAt);
  const off = setup({}, { env: ON, fetchImpl: tokens({ email: 'off@x.bg' }) });
  assert.equal((await back(off.app, { silent: true })).headers.get('location'), '/?sso=none');
});

test('Чужд издател, друга услуга или недоказан имейл не влизат', async () => {
  for (const claims of [{ iss: 'https://zlo.example' }, { aud: 'portal' }, { nonce: 'drug' }, { email_verified: false }]) {
    const { app } = setup({}, { env: ON, fetchImpl: tokens(claims) });
    const res = await back(app);
    assert.equal(res.headers.get('location'), '/?error=login');
    assert.equal(signedIn(res), false);
  }
});
