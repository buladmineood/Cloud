// Проверка на ДДС регистрации в ЕС (VIES, режим за малки предприятия) и регистрация по чл. 97а ЗДДС.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkSme, splitVat } from '../src/registry.js';
import { setup, siteOf } from './helpers.js';

const VALID = new Set(['DE811128135', 'BG175074752']);
const SME_OK = `<env:Envelope xmlns:env="http://schemas.xmlsoap.org/soap/envelope/"><env:Body><SmeResponse xmlns="urn:ec.europa.eu:taxud:sow:services:smeVerification:types">
<number>BG123456789EX</number><valid>true</valid><msOfEstablishment>BG</msOfEstablishment><requestDate>2026-11-14T10:00:00Z</requestDate>
<addressContent>София, ул. Примерна 1</addressContent><nameContent>Малка Фирма ЕООД</nameContent>
<msOfExemption><memberState><msCode>RO</msCode><name>Romania</name><exemptionGranted>true</exemptionGranted></memberState><memberState><msCode>DE</msCode><name>Germany</name><exemptionGranted>false</exemptionGranted></memberState></msOfExemption>
</SmeResponse></env:Body></env:Envelope>`;
const fault = (code) => `<env:Envelope xmlns:env="http://schemas.xmlsoap.org/soap/envelope/"><env:Body><env:Fault><faultcode>env:Server</faultcode><faultstring>javax.xml.rpc.soap.SOAPFaultException: ${code} - x.;</faultstring></env:Fault></env:Body></env:Envelope>`;
const calls = [];
const fetchImpl = async (url, init = {}) => {
  calls.push(url);
  const vies = url.match(/vies\/rest-api\/ms\/([A-Z]{2})\/vat\/(\w+)$/);
  if (vies) {
    const full = `${vies[1]}${vies[2]}`;
    if (vies[1] === 'FR') return Response.json({ isValid: false, userError: 'MS_UNAVAILABLE' });
    return Response.json({ isValid: VALID.has(full), userError: VALID.has(full) ? 'VALID' : 'INVALID', name: full === 'BG175074752' ? 'ПРИМЕР ЕООД' : full === 'DE811128135' ? 'KUNDE GESELLSCHAFT MIT BESCHRAENKTER HAFTUNG UND COMPANY KOMMANDITGESELLSCHAFT' : '---', address: full === 'DE811128135' ? 'HAUPTSTRASSE 123, GEBAEUDE B, 3. OBERGESCHOSS, 10115 BERLIN-MITTE, BUNDESREPUBLIK DEUTSCHLAND, POSTFACH 4711 / ZUSTELLBEZIRK NORD' : '---', requestDate: '2026-11-14T10:00:00Z' });
  }
  if (url.includes('sme-verification/services/smeVerificationService')) {
    assert.match(init.body, /<typ:msCode>RO<\/typ:msCode>/);
    if (init.body.includes('BG123456789EX')) return new Response(SME_OK, { headers: { 'content-type': 'text/xml' } });
    if (init.body.includes('XX')) return new Response(fault('SOW-ERR-2800'), { status: 500 });
    return new Response(fault('SOW-ERR-2600'), { status: 500 });
  }
  throw new Error(`unexpected ${url}`);
};

test('ДДС номер: код на държавата, Гърция като EL, номерата по режима за малки предприятия', () => {
  assert.deepEqual(splitVat('de 811 128 135'), { country: 'DE', number: '811128135', full: 'DE811128135', sme: false });
  assert.equal(splitVat('GR123456789').country, 'EL');
  assert.equal(splitVat('BG123456789EX').sme, true);
  assert.equal(splitVat('US123'), null);
  assert.equal(splitVat('123456789'), null);
});

test('режим за малки предприятия (SME): валиден номер с държавите на освобождаване; невалиден; грешен формат', async () => {
  const ok = await checkSme(fetchImpl, 'BG123456789EX');
  assert.deepEqual([ok.valid, ok.established, ok.name, ok.exemptIn], [true, 'BG', 'Малка Фирма ЕООД', ['RO']]);
  assert.deepEqual([(await checkSme(fetchImpl, 'BG111111111EX')).valid, (await checkSme(fetchImpl, 'BG111111111EX')).checked], [false, true]);
  assert.match((await checkSme(fetchImpl, 'BG123456789')).error, /EX/);
});

test('проверка на ДДС номер през API-то и запис при контрагента', async () => {
  const { call, store } = setup({ companies: [
    { id: 'CO-DE', orgId: 'ORG-A', name: 'Kunde GmbH', relation: 'Клиент', country: 'Германия', city: 'Berlin', address: 'Str. 1', vatNumber: 'DE811128135' },
    { id: 'CO-X', orgId: 'ORG-A', name: 'Без номер', relation: 'Клиент', city: 'Варна', address: 'ул. 1' },
  ] }, { fetchImpl });
  assert.equal((await call('GET', '/api/lookup/vat?number=DE811128135')).status, 401);
  assert.equal((await call('GET', '/api/lookup/vat?number=123', { as: 'user@x.bg' })).status, 422);
  const sme = await call('GET', '/api/lookup/vat?number=BG123456789EX', { as: 'viewer@x.bg' });
  assert.deepEqual([sme.data.kind, sme.data.sme.valid, sme.data.sme.exemptIn], ['sme', true, ['RO']]);
  const checked = await call('POST', '/api/companies/CO-DE/vat-check', { as: 'user@x.bg' });
  assert.deepEqual([checked.data.kind, checked.data.vies.valid], ['vies', true]);
  const [co] = await store.forSite(siteOf('ORG-A')).find('companies', 'id', 'CO-DE');
  assert.equal(JSON.parse(co.vatCheckData).vies.valid, true);
  assert.ok(co.vatCheckedAt);
  assert.equal((await call('POST', '/api/companies/CO-X/vat-check', { as: 'user@x.bg' })).status, 422);
  assert.equal((await call('POST', '/api/companies/CO-DE/vat-check', { as: 'viewer@x.bg' })).status, 403);
});

test('обратно начисляване (чл. 21, ал. 2): само с валиден ДДС номер във VIES; доказателството остава във фактурата', async () => {
  const { call } = setup({ companies: [
    { id: 'CO-DE', orgId: 'ORG-A', name: 'Kunde GmbH', relation: 'Клиент', city: 'Berlin', address: 'Str. 1', vatNumber: 'DE811128135' },
    { id: 'CO-BAD', orgId: 'ORG-A', name: 'Fake SRL', relation: 'Клиент', city: 'Iasi', address: 'Str. 2', vatNumber: 'RO999' },
    { id: 'CO-FR', orgId: 'ORG-A', name: 'Client SAS', relation: 'Клиент', city: 'Paris', address: 'Rue 3', vatNumber: 'FR12345678901' },
    { id: 'CO-NOVAT', orgId: 'ORG-A', name: 'Без ДДС', relation: 'Клиент', city: 'Wien', address: 'Gasse 4' },
  ] }, { fetchImpl });
  const issue = async (companyId) => {
    const draft = await call('POST', '/api/documents', { as: 'user@x.bg', body: { docType: 'Фактура', companyId, vatExemptReason: 'чл. 21, ал. 2 от ЗДДС – обратно начисляване', lines: [{ name: 'Консултация', qty: 1, price: 1000, vatRate: 0 }] } });
    return call('POST', `/api/documents/${draft.data.id}/issue`, { as: 'user@x.bg' });
  };
  const ok = await issue('CO-DE');
  assert.equal(ok.status, 200);
  assert.deepEqual([ok.data.buyer.vies.number, ok.data.buyer.vies.valid], ['DE811128135', true]);
  const bad = await issue('CO-BAD');
  assert.equal(bad.status, 422);
  assert.match(bad.data.error.message, /не е валиден във VIES/);
  assert.match((await issue('CO-NOVAT')).data.error.message, /въведете ДДС номера/);
  const down = await issue('CO-FR');
  assert.equal(down.status, 200, 'VIES на държавата не отговаря: издава се, без доказателство');
  assert.match(down.data.buyer.vies.unchecked, /не е достъпна/);
});

test('регистрация по чл. 97а: ДДС номер, без ДДС във фактурите, протоколи по чл. 117', async () => {
  const { call, store } = setup({ companies: [{ id: 'CO-DE', orgId: 'ORG-A', name: 'Lieferant GmbH', relation: 'Доставчик', city: 'München', address: 'Platz 1', vatNumber: 'DE811128135' }] }, { fetchImpl });
  await store.update('orgs', 'ORG-A', { vatRegistered: 'По чл. 97а', vatNumber: 'BG123456786' });
  const withVat = await call('POST', '/api/documents', { as: 'user@x.bg', body: { docType: 'Фактура', companyId: 'CO-DE', lines: [{ name: 'Услуга', qty: 1, price: 100, vatRate: 20 }] } });
  const rejected = await call('POST', `/api/documents/${withVat.data.id}/issue`, { as: 'user@x.bg' });
  assert.equal(rejected.status, 422);
  assert.match(rejected.data.error.message, /чл\. 97а/);
  const protocol = await call('POST', '/api/documents', { as: 'user@x.bg', body: { docType: 'Протокол по чл. 117', companyId: 'CO-DE', sourceDocNumber: 'RE-1', sourceDocDate: '2026-11-03', vatExemptReason: 'чл. 82, ал. 2 от ЗДДС', lines: [{ name: 'Реклама', qty: 1, price: 500, vatRate: 20 }] } });
  const issued = await call('POST', `/api/documents/${protocol.data.id}/issue`, { as: 'user@x.bg' });
  assert.equal(issued.status, 200);
  assert.equal(issued.data.vatAmount, 100);
  // Настройките приемат регистрацията по чл. 97а само с ДДС номер.
  const bad = await call('PUT', '/api/org/settings', { as: 'admin@x.bg', body: { name: 'Нашата ООД', eik: '123456786', vatRegistered: 'По чл. 97а', vatNumber: '' } });
  assert.equal(bad.status, 422);
  assert.ok(bad.data.error.fields.vatNumber);
  const good = await call('PUT', '/api/org/settings', { as: 'admin@x.bg', body: { name: 'Нашата ООД', eik: '123456786', vatRegistered: 'По чл. 97а', vatNumber: 'BG123456786' } });
  assert.equal(good.status, 200);
});

test('при въвеждане и промяна на контрагент ДДС номерът се проверява и резултатът се пази', async () => {
  const { call } = setup({}, { fetchImpl });
  const created = await call('POST', '/api/data/companies', { as: 'user@x.bg', body: { name: 'Kunde GmbH', relation: 'Клиент', vatNumber: 'DE811128135' } });
  assert.equal(created.status, 201);
  assert.equal(JSON.parse(created.data.vatCheckData).vies.valid, true);
  const changed = await call('PATCH', `/api/data/companies/${created.data.id}`, { as: 'user@x.bg', body: { vatNumber: 'RO999' } });
  assert.equal(JSON.parse(changed.data.vatCheckData).vies.valid, false);
  const cleared = await call('PATCH', `/api/data/companies/${created.data.id}`, { as: 'user@x.bg', body: { vatNumber: '' } });
  assert.equal(cleared.data.vatCheckData, '');
  const noPrefix = await call('POST', '/api/data/companies', { as: 'user@x.bg', body: { name: 'Без код', relation: 'Клиент', vatNumber: '123456789' } });
  assert.equal(noPrefix.status, 201);
  assert.ok(!noPrefix.data.vatCheckData);
});
