// Данни за фирма по ЕИК: Търговски регистър (АВ) и VIES. Отговорите са измислени, по образеца на истинските.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAddress, parseDeed } from '../src/registry.js';
import { setup } from './helpers.js';

const rec = (html) => `<div class='record-container record-container--preview'><p class='field-text'>${html}</p></div>`;
const field = (code, html) => ({ nameCode: code, htmlData: html, fieldIdent: code });
const DEED = {
  deedStatus: 1, companyName: 'ПРИМЕРНА ТЪРГОВИЯ', uic: '200000003', legalForm: 10, fullName: '"ПРИМЕРНА ТЪРГОВИЯ" ООД',
  sections: [{
    nameCode: 'CR_GL_GENERAL_STATUS_L',
    subDeeds: [{ groups: [{ fields: [
      field('CR_F_1_L', rec('200000003')),
      field('CR_F_2_L', rec('ПРИМЕРНА ТЪРГОВИЯ')),
      field('CR_F_3_L', rec('Дружество с ограничена отговорност')),
      field('CR_F_5_L', rec('Държава: БЪЛГАРИЯ<br/>Област: София (столица), Община: Столична<br />Населено място: гр. София, п.к. 1404<br />р-н Триадица<br />бул./ул. бул. &quot;Витоша&quot; № 100, ет. 2 Телефон: 02 123 4567, Факс: 02 123 4568<br/>Адрес на електронна поща: <a href="mailto:office@primer.example">office@primer.example</a>, Интернет страница: <a href="https://primer.example/">https://primer.example/</a>')),
      field('CR_F_7_L', `${rec('ИВАН ПЕТРОВ ИВАНОВ, Държава: БЪЛГАРИЯ')}<hr class='hr--report' />${rec('Мария Георгиева Петрова, Държава: БЪЛГАРИЯ')}`),
      field('CR_F_11_L', rec('заедно и поотделно')),
      field('CR_F_31_L', rec('5000.00 €')),
      field('CR_F_1001_L', rec('Годишен финансов отчет')),
    ] }] }],
  }],
};

function sources({ deed = DEED, vies = 'valid' } = {}) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.startsWith('https://portal.registryagency.bg/CR/api/Deeds/')) {
      assert.match(url, /entryDate=2026-11-14T21%3A59%3A59\.999Z/);
      const eik = url.match(/Deeds\/(\d+)\?/)[1];
      return new Response(eik === deed?.uic ? JSON.stringify(deed) : '', { headers: { 'content-type': 'application/json' } });
    }
    if (url.startsWith('https://ec.europa.eu/taxation_customs/vies/')) {
      if (vies === 'down') return new Response('{"userError":"MS_UNAVAILABLE"}', { status: 200 });
      return Response.json({ isValid: vies === 'valid', userError: vies === 'valid' ? 'VALID' : 'INVALID', name: '---', address: '---' });
    }
    throw new Error(`unexpected ${url}`);
  };
  return { fetchImpl, calls };
}

test('адрес от Търговския регистър: област, населено място, п.к., улица, телефон, имейл, сайт', () => {
  const a = parseAddress(DEED.sections[0].subDeeds[0].groups[0].fields[3].htmlData);
  assert.deepEqual(a, {
    country: 'България', region: 'София-град', municipality: 'Столична', city: 'София', postcode: '1404',
    address: 'р-н Триадица, бул. „Витоша“ № 100, ет. 2', phone: '02 123 4567', email: 'office@primer.example', website: 'https://primer.example/',
  });
});

test('фирма по ЕИК: наименование с правната форма, управители, представляване, капитал', () => {
  const c = parseDeed(DEED);
  assert.equal(c.name, '„ПРИМЕРНА ТЪРГОВИЯ“ ООД');
  assert.deepEqual(c.managers, ['Иван Петров Иванов', 'Мария Георгиева Петрова']);
  assert.equal(c.mol, 'Иван Петров Иванов');
  assert.deepEqual([c.legalForm, c.representation, c.capital], ['Дружество с ограничена отговорност', 'заедно и поотделно', '5000.00 €']);
  assert.match(c.sourceUrl, /uic=200000003$/);
  assert.equal(parseDeed(null), null);
});

test('справка по ЕИК през API-то: само за влезли, проверка на ЕИК, ДДС от VIES, липсващ ЕИК', async () => {
  const { fetchImpl, calls } = sources();
  const { call } = setup({}, { fetchImpl });
  assert.equal((await call('GET', '/api/lookup/company?eik=200000003')).status, 401);
  assert.equal((await call('GET', '/api/lookup/company?eik=12345', { as: 'user@x.bg' })).status, 422);
  const found = await call('GET', '/api/lookup/company?eik=200000003', { as: 'viewer@x.bg' });
  assert.equal(found.status, 200);
  assert.deepEqual([found.data.name, found.data.city, found.data.postcode, found.data.vat.vatNumber], ['„ПРИМЕРНА ТЪРГОВИЯ“ ООД', 'София', '1404', 'BG200000003']);
  assert.equal(calls.length, 2, 'регистър и VIES');
  // Липсва в регистъра, но е регистриран по ДДС (напр. лице по БУЛСТАТ): данните са от VIES.
  const viesOnly = await call('GET', '/api/lookup/company?eik=200000011', { as: 'user@x.bg' });
  assert.deepEqual([viesOnly.status, viesOnly.data.source, viesOnly.data.vat.vatNumber], [200, 'VIES', 'BG200000011']);
  const missing = await setup({}, { fetchImpl: sources({ vies: 'invalid' }).fetchImpl }).call('GET', '/api/lookup/company?eik=200000011', { as: 'user@x.bg' });
  assert.equal(missing.status, 404);
});

test('VIES не отговаря: данните от регистъра идват, ДДС не се попълва', async () => {
  const { call } = setup({}, { fetchImpl: sources({ vies: 'down' }).fetchImpl });
  const r = await call('GET', '/api/lookup/company?eik=200000003', { as: 'user@x.bg' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.vat, { checked: false, registered: false, vatNumber: '' });
  const notVat = await setup({}, { fetchImpl: sources({ vies: 'invalid' }).fetchImpl }).call('GET', '/api/lookup/company?eik=200000003', { as: 'user@x.bg' });
  assert.deepEqual(notVat.data.vat, { checked: true, registered: false, vatNumber: '' });
});

test('регистърът ограничава справките (429): един повторен опит, после ясно съобщение', async () => {
  const { lookupCompany } = await import('../src/registry.js');
  let n = 0;
  const flaky = async (url) => {
    if (url.includes('vies')) return Response.json({ isValid: false, userError: 'INVALID' });
    n += 1;
    return n === 1 ? new Response('', { status: 429 }) : new Response(JSON.stringify(DEED));
  };
  const c = await lookupCompany(flaky, '200000003', '2026-11-14T10:00:00Z', { retryDelayMs: 1 });
  assert.equal(c.eik, '200000003');
  assert.equal(n, 2);
  const always = async (url) => (url.includes('vies') ? Response.json({ isValid: false }) : new Response('', { status: 429 }));
  await assert.rejects(lookupCompany(always, '200000003', '2026-11-14T10:00:00Z', { retryDelayMs: 1 }), (e) => e.status === 429);
});
