// Справка-декларация по ЗДДС и файловете DEKLAR.TXT, PRODAGBI.TXT, POKUPKI.TXT (приложение № 12 към ППЗДДС).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cp1251, declaration, purchaseRecords, salesRecords, vatPeriod, zeroRateField } from '../../assets/js/nap.js';

const COMPANY = { name: '„Нашата“ ООД', vatNumber: 'BG123456786', eik: '123456786', vatRegistered: 'Да' };
const buyer = { name: 'Клиент ЕООД', eik: '200000003', vatNumber: 'BG200000003' };
const de = { name: 'Kunde GmbH', vatNumber: 'DE811128135', country: 'Германия' };
const line = (price, vatRate = 20, extra = {}) => ({ name: 'Услуга по договор', qty: 1, price, discount: 0, vatRate, ...extra });
const DOCS = [
  { id: 'D1', docType: 'Фактура', number: '0000000001', docStatus: 'Издаден', issueDate: '2026-12-03', buyer, lines: [line(1000), line(100, 9)] },
  { id: 'D2', docType: 'Кредитно известие', number: '0000000002', docStatus: 'Издаден', issueDate: '2026-12-10', buyer, lines: [line(200)] },
  { id: 'D3', docType: 'Фактура', number: '0000000003', docStatus: 'Издаден', issueDate: '2026-12-12', buyer: de, vatExemptReason: 'чл. 21, ал. 2 от ЗДДС – обратно начисляване', lines: [line(500, 0)] },
  { id: 'D4', docType: 'Протокол по чл. 117', number: '0000000004', docStatus: 'Издаден', issueDate: '2026-12-15', buyer: { name: 'Google Ireland Ltd', vatNumber: 'IE6388047V', country: 'Ирландия' }, lines: [line(300)] },
  { id: 'D5', docType: 'Фактура', number: '0000000005', docStatus: 'Анулиран', issueDate: '2026-12-16', cancelledAt: '2026-12-20T10:00:00Z', buyer, lines: [line(50)] },
  { id: 'D6', docType: 'Фактура', number: '0000000006', docStatus: 'Анулиран', issueDate: '2026-11-28', cancelledAt: '2026-12-02T10:00:00Z', buyer, lines: [line(80)] },
  { id: 'D7', docType: 'Оферта', number: 'OF-2026-0001', docStatus: 'Издаден', issueDate: '2026-12-01', buyer, lines: [line(9999)] },
  { id: 'D8', docType: 'Фактура', number: '', docStatus: 'Чернова', issueDate: '2026-12-01', buyer, lines: [line(9999)] },
  { id: 'D9', docType: 'Фактура', number: '0000000009', docStatus: 'Издаден', issueDate: '2026-12-18', currency: 'USD', exchangeRate: 1.25, buyer, lines: [line(125)] },
];
const SUPPLIERS = { S1: { name: 'Доставчик ООД', vatNumber: 'BG831641791' }, S2: { name: 'Без ДДС ЕООД', eik: '175074752' } };
const PURCHASES = [
  { id: 'P1', docKind: 'Фактура', number: '1000000123', docDate: '2026-12-05', companyId: 'S1', description: 'Офис консумативи', base: 400, vat: 80, creditRight: 'Пълен', period: '2026-12' },
  { id: 'P2', docKind: 'Фактура', number: '77', docDate: '2026-12-06', companyId: 'S2', description: 'Наем', base: 1000, vat: 0, creditRight: 'Без право', period: '2026-12' },
  { id: 'P3', docKind: 'Кредитно известие', number: '1000000130', docDate: '2026-12-20', companyId: 'S1', base: 50, vat: 10, creditRight: 'Пълен', period: '2026-12' },
  { id: 'P4', docKind: 'Фактура', number: '1000000099', docDate: '2026-11-25', companyId: 'S1', base: 999, vat: 199.8, creditRight: 'Пълен', period: '2026-11' },
];

test('основание за 0 % ДДС → колона в дневника за продажбите', () => {
  assert.equal(zeroRateField('чл. 21, ал. 2 от ЗДДС – обратно начисляване'), '02-17');
  assert.equal(zeroRateField('чл. 53, ал. 1 от ЗДДС – вътреобщностна доставка'), '02-15');
  assert.equal(zeroRateField('чл. 28 от ЗДДС – износ'), '02-14');
  assert.equal(zeroRateField('чл. 45 от ЗДДС'), '02-19');
  assert.equal(zeroRateField('чл. 173 от ЗДДС'), '02-16');
});

test('дневник за продажбите: ставки, кредитно известие с минус, обратно начисляване, протокол, валута, анулирани', () => {
  const s = salesRecords(DOCS, '2026-12');
  assert.deepEqual(s.map((r) => r.number), ['0000000006', '0000000001', '0000000002', '0000000003', '0000000004', '0000000005', '0000000009']);
  assert.deepEqual(s.map((r) => r.seq), [1, 2, 3, 4, 5, 6, 7]);
  const by = Object.fromEntries(s.map((r) => [r.number, r.values]));
  assert.deepEqual([by['0000000001']['02-11'], by['0000000001']['02-21'], by['0000000001']['02-13'], by['0000000001']['02-24'], by['0000000001']['02-10'], by['0000000001']['02-20']], [1000, 200, 100, 9, 1100, 209]);
  assert.deepEqual([by['0000000002']['02-11'], by['0000000002']['02-21']], [-200, -40], 'кредитното известие е с минус');
  assert.deepEqual([by['0000000003']['02-17'], by['0000000003']['02-10']], [500, 0], 'чл. 21, ал. 2 не влиза в 02-10');
  assert.deepEqual([by['0000000004']['02-26'], by['0000000004']['02-22'], by['0000000004']['02-10'], by['0000000004']['02-20']], [300, 60, 300, 60]);
  assert.equal(s.find((r) => r.number === '0000000004').counterpartyId, 'IE6388047V');
  assert.equal(by['0000000005']['02-10'], 0, 'анулиран в същия период — с нули');
  assert.deepEqual([by['0000000006']['02-11'], by['0000000006']['02-21']], [-80, -16], 'анулиран по-късно — с обратен знак');
  assert.deepEqual([by['0000000009']['02-11'], by['0000000009']['02-21']], [100, 20], 'USD по курса 1.25');
  const nov = salesRecords(DOCS, '2026-11');
  assert.deepEqual(nov.map((r) => [r.number, r.values['02-11']]), [['0000000006', 80]], 'в месеца на издаване е с нормалните стойности');
});

test('дневник за покупките: пълен и без право на кредит, кредитно известие, протокол по чл. 117, период', () => {
  const p = purchaseRecords(PURCHASES, DOCS, '2026-12', { findCompany: (id) => SUPPLIERS[id] });
  assert.deepEqual(p.map((r) => r.number), ['1000000123', '77', '0000000004', '1000000130']);
  const by = Object.fromEntries(p.map((r) => [r.number, r.values]));
  assert.deepEqual([by['1000000123']['03-31'], by['1000000123']['03-41']], [400, 80]);
  assert.equal(by['77']['03-30'], 1000, 'без право: основа + данък в 03-30');
  assert.deepEqual([by['1000000130']['03-31'], by['1000000130']['03-41']], [-50, -10]);
  assert.deepEqual([by['0000000004']['03-31'], by['0000000004']['03-41']], [300, 60], 'протоколът и в покупките');
  assert.equal(p.find((r) => r.number === '77').counterpartyId, '175074752');
  // Регистрация само по чл. 97а: без кредит, протоколите само в продажбите.
  const only97a = purchaseRecords(PURCHASES, DOCS, '2026-12', { findCompany: (id) => SUPPLIERS[id], vatRegistered: 'По чл. 97а' });
  assert.ok(!only97a.some((r) => r.code === '09'));
  assert.equal(only97a.find((r) => r.number === '1000000123').values['03-30'], 480);
});

test('справка-декларация: суми, данъчен кредит, ДДС за внасяне и за възстановяване', () => {
  const s = salesRecords(DOCS, '2026-12');
  const p = purchaseRecords(PURCHASES, DOCS, '2026-12', { findCompany: (id) => SUPPLIERS[id] });
  const c = declaration(s, p);
  // 02-10: 1100 − 200 + 0 + 300 + 0 − 80 + 100 = 1220; ДДС: 209 − 40 + 60 − 16 + 20 = 233
  assert.deepEqual([c['01-01'], c['01-20'], c['01-11'], c['01-21'], c['01-12'], c['01-22'], c['01-13'], c['01-24'], c['01-17']], [1220, 233, 820, 164, 300, 60, 100, 9, 500]);
  // Кредит: 80 + 60 − 10 = 130
  assert.deepEqual([c['01-31'], c['01-41'], c['01-30'], c['01-40'], c['01-50'], c['01-60'], c['01-71']], [650, 130, 1000, 130, 103, 0, 103]);
  const refund = declaration([], p);
  assert.deepEqual([refund['01-50'], refund['01-60']], [0, 130]);
  const partial = declaration([], [{ values: { '03-32': 100, '03-42': 20 } }], { coefficient: 0.5 });
  assert.equal(partial['01-40'], 10);
});

test('файловете: фиксирана дължина на записите, позиции, CR LF, windows-1251', () => {
  const r = vatPeriod({ company: COMPANY, documents: DOCS, purchases: PURCHASES, findCompany: (id) => SUPPLIERS[id], period: '2026-12', submitter: 'Иван Петров Иванов' });
  const deklar = r.files['DEKLAR.TXT'];
  assert.ok(deklar.endsWith('\r\n'));
  const d = deklar.slice(0, -2);
  assert.equal(d.length, 590, '15+50+6+50+15+15 + 21×15 + 4 + 8×15');
  assert.equal(d.slice(0, 15), 'BG123456786    ');
  assert.equal(d.slice(65, 71), '202612');
  assert.equal(d.slice(121, 136), '              7', 'брой документи в продажбите');
  assert.equal(d.slice(136, 151), '              4', 'брой документи в покупките');
  assert.equal(d.slice(151, 166), '        1220.00', '01-01');
  assert.equal(d.slice(166, 181), '         233.00', '01-20');
  assert.equal(d.slice(466, 470), '0.00', '01-33');
  assert.equal(d.slice(485, 500), '         103.00', '01-50 ДДС за внасяне');
  const sales = r.files['PRODAGBI.TXT'].split('\r\n').filter(Boolean);
  assert.equal(sales.length, 7);
  for (const l of sales) assert.equal(l.length, 424, 'запис в дневника за продажбите');
  assert.equal(sales[1].slice(25, 40), '              2', 'пореден номер');
  assert.equal(sales[1].slice(40, 42), '01');
  assert.equal(sales[1].slice(42, 62), '0000000001          ');
  assert.equal(sales[1].slice(62, 72), '03/12/2026');
  assert.equal(sales[2].slice(167 + 30, 167 + 45), '        -200.00', '02-11 на кредитното известие');
  const purchases = r.files['POKUPKI.TXT'].split('\r\n').filter(Boolean);
  for (const l of purchases) assert.equal(l.length, 274, 'запис в дневника за покупките');
  const bytes = cp1251(r.files['DEKLAR.TXT']);
  assert.equal(bytes.length, deklar.length, 'по един байт на знак');
  assert.deepEqual([...cp1251('„Аа“№€ё')], [0x84, 0xc0, 0xe0, 0x93, 0xb9, 0x88, 0xb8]);
  assert.deepEqual([...cp1251('Müller')], [...Buffer.from('Muller')]);
  assert.equal(r.files['POKUPKI.TXT'].length > 0, true);
  const empty = vatPeriod({ company: COMPANY, documents: [], purchases: [], period: '2026-10', submitter: 'Х' });
  assert.equal(empty.files['PRODAGBI.TXT'], '', 'без документи файлът е празен');
});
