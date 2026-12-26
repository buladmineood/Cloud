import assert from 'node:assert/strict';
import { test } from 'node:test';
import { obrabotvane } from '../src/obrabotvane.js';
import { setup, user } from './helpers.js';

test('справката показва профила, фирмите и действията на БУЛАДМИН, без чужди и тайни данни', async () => {
  const { store, call } = setup({ users: [user('admin@x.bg', { buladminId: 'buladmin:p1', passwordHash: 'ТАЙНО' }), user('user@x.bg'), user('staff@buladmin.eu', { platformRole: 'Администратор на БУЛАДМИН' })] });
  for (let i = 0; i < 2; i++) assert.equal((await call('GET', '/api/data', { as: 'staff@buladmin.eu', org: 'ORG-A' })).status, 200);
  await call('GET', '/api/data', { as: 'user@x.bg' });
  assert.equal(store.tables.audit.filter((e) => e.action === 'Отворена от БУЛАДМИН').length, 1, 'веднъж на час и само за администратор на БУЛАДМИН');
  await call('PATCH', '/api/data/companies/CO-1', { as: 'admin@x.bg', body: { city: 'Русе' } });
  await call('PATCH', '/api/data/companies/CO-1', { as: 'user@x.bg', body: { city: 'Плевен' } });
  await call('PATCH', '/api/platform/users/admin%40x.bg', { as: 'staff@buladmin.eu', body: { isActive: true, platformRole: false } });

  const r = await obrabotvane(store, { profil: 'p1', imeyl: 'drug@x.bg' });
  assert.deepEqual(r.danni.map((d) => d.ime), ['Профил в Cloud', 'Фирма Нашата ООД']);
  assert.ok(r.zapisi.some((z) => z.kakvo === 'Отворена от БУЛАДМИН' && z.ekip && z.koy === 'staff'));
  assert.ok(r.zapisi.some((z) => z.kakvo.startsWith('Промяна от БУЛАДМИН') && z.ekip));
  assert.equal(r.zapisi.filter((z) => z.kakvo.startsWith('Промяна:')).length, 1, 'промяната на колегата не е за него');
  assert.ok(!JSON.stringify(r).includes('ТАЙНО'));
  assert.equal((await obrabotvane(store, { profil: 'p2', imeyl: 'admin@x.bg' })).nameren, false, 'същият имейл, но свързан с друг профил');
  assert.equal((await obrabotvane(store, { profil: 'p2', imeyl: 'user@x.bg' })).nameren, true);
});
