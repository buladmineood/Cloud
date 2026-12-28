// Фактурите от БулВход: обща номерация, плащания, повторен запис и защита от промяна в Cloud.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LINES, setup, siteOf } from './helpers.js';

const EIK = '123456786';
const start = (opts = {}) => setup(opts.seed, { ...opts, env: { BULADMIN_EIK: EIK, ...opts.env } });
const invoice = (n, extra = {}) => ({
  klyuch: `es-proba|${n}|f`, nomer: null, nayMalko: '0000000001', plateno: null, opisanie: 'Абонамент за БулВход, месечен',
  danni: {
    i: {
      faktura: {
        nomer: '0000000001', data: '2026-11-14', prodavach: { ime: 'БУЛАДМИН ЕООД', eik: EIK, mol: 'Проба', adres: 'гр. Проба', ddsNomer: '', osnovanie: 'чл. 113, ал. 9 от ЗДДС', sastavitel: 'Съставител' },
        smetka: { banka: 'Банка', iban: 'BG80BNBG96611020345678', bic: 'BNBGBGSD', titulyar: 'БУЛАДМИН ЕООД' }, kupuvach: { ime: 'ЕС Проба', eik: '', bezEik: true, adres: 'ул. Пробна 1', mol: 'Домоуправител' },
      },
      smetka: { tsena: 45, edinitsa: 'obekt', obekti: 12, osnova: 540, stavka: 0, danak: 0, obshto: 540 }, nivo: 'osnoven', plan: 'mesechen', padezh: '2026-11-28', ot: '2026-11-29', do: '2026-12-28',
    }, k: null,
  },
  ...extra,
});
const credit = (d, prichina = 'Грешка') => ({ ...d, klyuch: d.klyuch.replace(/f$/, 'k'), kam: d.klyuch, plateno: null, danni: { i: d.danni.i, k: { nomer: '', data: '2026-11-14', prichina, sastavitel: 'Съставител' } } });
const issueOwn = async (call) => {
  const { data } = await call('POST', '/api/documents', { as: 'admin@x.bg', body: { docType: 'Фактура', companyId: 'CO-1', lines: LINES } });
  return (await call('POST', `/api/documents/${data.id}/issue`, { as: 'admin@x.bg' })).data;
};
const docs = async (call) => (await call('GET', '/api/data', { as: 'admin@x.bg' })).data;

test('номерът е от общата поредица с фактурите, издадени в Cloud', async () => {
  const { call, app } = start();
  assert.equal((await issueOwn(call)).number, '0000000001');
  assert.deepEqual(await app.bulvhod(invoice(1)), { nomer: '0000000002' });
  assert.equal((await issueOwn(call)).number, '0000000003');
  assert.deepEqual(await app.bulvhod(credit(invoice(1))), { nomer: '0000000004' });
  // БулВход е стигнал по-напред: номерът не е под неговия.
  assert.deepEqual(await app.bulvhod(invoice(2, { nayMalko: '0000000124' })), { nomer: '0000000124' });
  const data = await docs(call);
  const f = data.documents.find((d) => d.number === '0000000002');
  const k = data.documents.find((d) => d.number === '0000000004');
  assert.deepEqual([f.docType, f.docStatus, f.total, f.dueDate, f.companyName, f.issuedBy, f.vatExemptReason], ['Фактура', 'Издаден', 5.4, '2026-11-28', 'ЕС Проба', 'Съставител', 'чл. 113, ал. 9 от ЗДДС']);
  assert.equal(f.bulvhod.i.faktura.nomer, '0000000002');
  assert.deepEqual([k.total, k.relatedId, k.bulvhod.k.nomer, k.bulvhod.i.faktura.nomer], [-5.4, f.id, '0000000004', '0000000002']);
  assert.ok(!('sourceKey' in f) && !('sourceData' in f));
  assert.equal(data.companies.filter((c) => c.name === 'ЕС Проба').length, 1);
});

test('повторен запис не прави втори документ; плащането идва и се връща', async () => {
  const { call, app } = start();
  const paid = { data: '2026-11-14', referentsiya: 'ПРЕВОД 1' };
  assert.deepEqual([await app.bulvhod(invoice(1)), await app.bulvhod(invoice(1)), await app.bulvhod(invoice(1, { nomer: '0000000001', plateno: paid })), await app.bulvhod(invoice(1, { nomer: '0000000001', plateno: paid }))], Array(4).fill({ nomer: '0000000001' }));
  let data = await docs(call);
  assert.deepEqual([data.documents.length, data.payments.length, data.documents[0].paymentStatus, data.payments[0].amount, data.payments[0].reference], [1, 1, 'Платен', 5.4, 'ПРЕВОД 1']);
  await app.bulvhod(invoice(1, { nomer: '0000000001' }));
  data = await docs(call);
  assert.deepEqual([data.payments.length, data.documents[0].paymentStatus, data.documents[0].paidAmount], [0, 'Неплатен', 0]);
});

test('прекъснат запис се довършва със същия номер', async () => {
  const { call, app, store } = start();
  const db = store.forSite(siteOf('ORG-A'));
  const update = db.update.bind(db);
  db.update = async (table, id, patch) => { if (patch.docStatus) throw new Error('Graph 503'); return update(table, id, patch); };
  const error = console.error; console.error = () => {};
  await assert.rejects(app.bulvhod(invoice(1)));
  console.error = error;
  db.update = update;
  assert.equal((await issueOwn(call)).number, '0000000002');
  assert.deepEqual(await app.bulvhod(invoice(1)), { nomer: '0000000001' });
  assert.equal((await docs(call)).documents.length, 2);
});

test('стара фактура запазва номера си, а зает номер се отказва', async () => {
  const { call, app } = start();
  await issueOwn(call);
  assert.match((await app.bulvhod(invoice(1, { nomer: '0000000001' }))).greshka, /вече е зает/);
  assert.deepEqual(await app.bulvhod(invoice(1, { nomer: '0000000077' })), { nomer: '0000000077' });
  assert.match((await app.bulvhod(invoice(1, { nomer: '0000000078' }))).greshka, /с номер 0000000077/);
  assert.equal((await docs(call)).documents.length, 2);
});

test('чужд доставчик, грешни суми и известие без фактура се отказват', async () => {
  const { app } = start();
  const other = invoice(1); other.danni.i.faktura.prodavach.eik = '831641791';
  const sums = invoice(1); sums.danni.i.smetka.obshto = 541;
  assert.match((await app.bulvhod(other)).greshka, /не е БУЛАДМИН/);
  assert.match((await app.bulvhod(sums)).greshka, /Сумите/);
  assert.match((await app.bulvhod(credit(invoice(9)))).greshka, /още не е в Cloud/);
  assert.match((await setup().app.bulvhod(invoice(1))).greshka, /не е БУЛАДМИН/);
});

test('в Cloud документът от БулВход не се анулира, сторнира, плаща или заема номера на друг', async () => {
  const { call, app } = start();
  await app.bulvhod(invoice(1, { plateno: { data: '2026-11-14', referentsiya: 'П1' } }));
  const { documents: [doc], payments: [pay] } = await docs(call);
  const as = 'admin@x.bg';
  const status = async (...a) => (await call(...a)).status;
  assert.deepEqual([
    await status('POST', `/api/documents/${doc.id}/cancel`, { as }),
    await status('POST', `/api/documents/${doc.id}/derive`, { as, body: { docType: 'Кредитно известие' } }),
    await status('POST', '/api/documents', { as, body: { docType: 'Кредитно известие', companyId: doc.companyId, relatedId: doc.id, lines: LINES } }),
    await status('POST', '/api/payments', { as, body: { documentId: doc.id, amount: 1 } }),
    await status('DELETE', `/api/payments/${pay.id}`, { as }),
    await status('DELETE', `/api/documents/${doc.id}`, { as }),
  ], [409, 409, 422, 422, 409, 409]);
});

test('сторнирана фактура от БулВход не идва като просрочена в сутрешния имейл', async () => {
  const { app, store } = start({ mail: true, at: '2026-12-20T07:00:00Z' });
  await app.bulvhod(invoice(1));
  await app.digest();
  const before = store.sentMail.length;
  assert.ok(before > 0);
  await app.bulvhod(credit(invoice(1)));
  await app.digest();
  assert.equal(store.sentMail.length, before);
});

test('документите от БулВход влизат в дневника за продажби с точните суми', async () => {
  const { salesRecords } = await import('../../assets/js/nap.js');
  const { call, app } = start();
  const d = invoice(1);
  Object.assign(d.danni.i.smetka, { stavka: 20, osnova: 1623, danak: 325, obshto: 1948 });
  await app.bulvhod(d);
  const sum = async () => JSON.stringify(salesRecords((await docs(call)).documents, '2026-11'));
  assert.match(await sum(), /16\.23/);
  assert.match(await sum(), /3\.25/);
  await app.bulvhod(credit(d));
  assert.match(await sum(), /-16\.23/);
});
