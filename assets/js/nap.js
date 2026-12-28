// Справка-декларация по ЗДДС и файловете за НАП: DEKLAR.TXT, PRODAGBI.TXT, POKUPKI.TXT.
// Структурата е по приложение № 12 към чл. 113, ал. 4 ППЗДДС (редакция ДВ, бр. 116 от 2026 г.):
//  • текстови файлове с кодиране windows-1251, без разделители между полетата, всеки запис (ред) завършва с CR LF;
//  • полетата са с фиксирана дължина: „символен“ — ляво изравнен, допълнен с интервали; „цифров“ — дясно
//    изравнен, стойностите в евро с „.“ за центовете и „-“ за отрицателни; дата „дд/мм/гггг“;
//  • DEKLAR.TXT е един запис; стойностите му са сумите от дневниците; записите в дневниците са номерирани от 1.
// Модулът е без зависимости, за да се ползва и в тестовете на сървъра.

export const REVERSE = /чл\.\s*21,?\s*ал\.\s*2|обратно начисляване|reverse charge/i;
const ICS = /чл\.\s*53|вътреобщностна/i;
const CHAPTER3 = /чл\.\s*(2[89]|3[0-7])\b|износ|глава трета/i; // ставка 0 % по глава трета (чл. 28 – 37)
const EXEMPT = /чл\.\s*(39|4\d|50)\b|освободен/i; // освободени доставки (глава четвърта, чл. 39 – 50)
const SPECIAL = /чл\.\s*(140|146|173)\b/i;

export const SALE_CODES = { 'Фактура': '01', 'Дебитно известие': '02', 'Кредитно известие': '03', 'Протокол по чл. 117': '09' };
export const PURCHASE_CODES = { 'Фактура': '01', 'Дебитно известие': '02', 'Кредитно известие': '03', 'Митническа декларация': '07', 'Протокол или друг документ': '09' };
const SALE_FIELDS = ['02-10', '02-20', '02-11', '02-21', '02-12', '02-26', '02-22', '02-23', '02-13', '02-24', '02-14', '02-15', '02-16', '02-17', '02-18', '02-19', '02-25'];
const PURCHASE_FIELDS = ['03-30', '03-31', '03-41', '03-32', '03-42', '03-43', '03-44'];
const DEKLAR_SUMS = ['01-01', '01-20', '01-11', '01-21', '01-12', '01-22', '01-23', '01-13', '01-24', '01-14', '01-15', '01-16', '01-17', '01-18', '01-19', '01-30', '01-31', '01-41', '01-32', '01-42', '01-43'];
const DEKLAR_RESULT = ['01-40', '01-50', '01-60', '01-70', '01-71', '01-80', '01-81', '01-82'];
export const NO_ID = '999999999999999';

const r2 = (n) => Math.round((Number(n) || 0) * 100 + Number.EPSILON * Math.sign(n || 0)) / 100;
const month = (iso) => String(iso || '').slice(0, 7);
const cleanId = (s) => String(s || '').replace(/[\s.-]/g, '').toUpperCase();

// Колона в дневника за продажбите според основанието за 0 % ДДС.
export function zeroRateField(reason) {
  const r = String(reason || '');
  if (REVERSE.test(r)) return '02-17';
  if (ICS.test(r)) return '02-15';
  if (SPECIAL.test(r)) return '02-16';
  if (CHAPTER3.test(r)) return '02-14';
  if (EXEMPT.test(r)) return '02-19';
  return '02-18';
}

// Данъчни основи и ДДС по ставки на документа, в евро (по курса в документа), с минус за кредитните известия.
function bases(doc) {
  const rate = doc.currency && doc.currency !== 'EUR' ? Number(doc.exchangeRate) || 1 : 1;
  const sign = doc.docType === 'Кредитно известие' ? -1 : 1;
  const byRate = new Map();
  for (const l of doc.lines || []) {
    const net = r2(Number(l.qty) * Number(l.price) * (1 - (Number(l.discount) || 0) / 100));
    byRate.set(Number(l.vatRate), r2((byRate.get(Number(l.vatRate)) || 0) + net));
  }
  return [...byRate].map(([vatRate, base]) => ({ vatRate, base: sign * r2(base / rate), vat: sign * r2((r2(base * vatRate / 100)) / rate) }));
}

const emptySale = () => Object.fromEntries(SALE_FIELDS.map((f) => [f, 0]));
function saleValues(doc) {
  const v = emptySale();
  for (const { vatRate, base, vat } of bases(doc)) {
    if (doc.docType === 'Протокол по чл. 117') { v['02-26'] = r2(v['02-26'] + base); v['02-22'] = r2(v['02-22'] + vat); continue; }
    if (vatRate === 20) { v['02-11'] = r2(v['02-11'] + base); v['02-21'] = r2(v['02-21'] + vat); } else if (vatRate === 9) { v['02-13'] = r2(v['02-13'] + base); v['02-24'] = r2(v['02-24'] + vat); } else {
      const f = zeroRateField(doc.vatExemptReason);
      v[f] = r2(v[f] + base);
    }
  }
  v['02-10'] = r2(['02-11', '02-12', '02-13', '02-14', '02-15', '02-16', '02-26'].reduce((s, f) => s + v[f], 0));
  v['02-20'] = r2(['02-21', '02-22', '02-23', '02-24'].reduce((s, f) => s + v[f], 0));
  return v;
}
const negate = (v) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x ? -x : 0]));

function counterpartyId(p) {
  const vat = cleanId(p?.vatNumber);
  if (vat) return vat;
  const eik = cleanId(p?.eik);
  if (eik) return eik;
  const country = String(p?.country || 'България').trim();
  return /^(България|BG|Bulgaria)?$/i.test(country) ? '' : NO_ID;
}

/**
 * Записите за дневника за продажбите за месеца (ГГГГ-ММ). Анулираните документи (приложение № 12):
 *  • анулирани в същия период — със стойности нула;
 *  • анулирани в по-късен период — записват се нормално в периода на издаване, а в периода на анулиране
 *    — със стойности с обратен знак.
 */
export function salesRecords(documents, period) {
  const out = [];
  for (const d of documents) {
    if (!SALE_CODES[d.docType] || !d.number || d.docStatus === 'Чернова') continue;
    const issued = month(d.issueDate);
    const cancelled = d.docStatus === 'Анулиран' ? month(d.cancelledAt || d.updatedAt || d.issueDate) : '';
    let values = null;
    if (issued === period) values = cancelled === period ? emptySale() : saleValues(d);
    else if (cancelled === period && issued < period) values = negate(saleValues(d));
    if (!values) continue;
    out.push({
      doc: d, code: SALE_CODES[d.docType], number: d.number, date: d.issueDate,
      counterpartyId: counterpartyId(d.buyer), counterpartyName: d.buyer?.name || d.companyName || '',
      description: d.lines?.[0]?.name || d.docType, values, cancelled: !!cancelled,
    });
  }
  return number(out);
}

const emptyPurchase = () => Object.fromEntries(PURCHASE_FIELDS.map((f) => [f, 0]));

/**
 * Записите за дневника за покупките: въведените получени документи за периода и издадените протоколи
 * по чл. 117 (самоначисляване). При регистрация само по чл. 97а няма право на данъчен кредит, а
 * протоколите се записват само в дневника за продажбите.
 */
export function purchaseRecords(purchases, documents, period, { findCompany = () => null, vatRegistered = 'Да' } = {}) {
  const only97a = vatRegistered === 'По чл. 97а';
  const out = [];
  for (const p of purchases) {
    if ((p.period || month(p.docDate)) !== period) continue;
    const sign = p.docKind === 'Кредитно известие' ? -1 : 1;
    const base = sign * Math.abs(r2(p.base));
    const vat = sign * Math.abs(r2(p.vat));
    const v = emptyPurchase();
    const right = only97a ? 'Без право' : p.creditRight || 'Пълен';
    if (right === 'Пълен') { v['03-31'] = base; v['03-41'] = vat; } else if (right === 'Частичен') { v['03-32'] = base; v['03-42'] = vat; } else v['03-30'] = r2(base + vat);
    const supplier = findCompany(p.companyId) || {};
    out.push({ purchase: p, code: PURCHASE_CODES[p.docKind] || '01', number: p.number, date: p.docDate, counterpartyId: counterpartyId(supplier), counterpartyName: supplier.name || '', description: p.description || p.docKind || 'Покупка', values: v, right });
  }
  if (!only97a) {
    for (const d of documents) {
      if (d.docType !== 'Протокол по чл. 117' || !d.number || d.docStatus !== 'Издаден' || month(d.issueDate) !== period) continue;
      const s = saleValues(d);
      const v = emptyPurchase();
      v['03-31'] = s['02-26'];
      v['03-41'] = s['02-22'];
      out.push({ doc: d, code: '09', number: d.number, date: d.issueDate, counterpartyId: counterpartyId(d.buyer), counterpartyName: d.buyer?.name || d.companyName || '', description: d.lines?.[0]?.name || 'Протокол по чл. 117', values: v, right: 'Пълен' });
    }
  }
  return number(out);
}

function number(records) {
  records.sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.number).localeCompare(String(b.number)));
  records.forEach((r, i) => { r.seq = i + 1; });
  return records;
}

// Клетките на справка-декларацията: суми от дневниците и резултатът (ДДС за внасяне или възстановяване).
export function declaration(sales, purchases, { coefficient = 0 } = {}) {
  const sum = (list, f) => r2(list.reduce((s, r) => s + (r.values[f] || 0), 0));
  const c = {
    '01-01': sum(sales, '02-10'), '01-20': sum(sales, '02-20'), '01-11': sum(sales, '02-11'), '01-21': sum(sales, '02-21'),
    '01-12': r2(sum(sales, '02-12') + sum(sales, '02-26')), '01-22': sum(sales, '02-22'), '01-23': sum(sales, '02-23'),
    '01-13': sum(sales, '02-13'), '01-24': sum(sales, '02-24'), '01-14': sum(sales, '02-14'), '01-15': sum(sales, '02-15'),
    '01-16': sum(sales, '02-16'), '01-17': sum(sales, '02-17'), '01-18': r2(sum(sales, '02-18') + sum(sales, '02-25')), '01-19': sum(sales, '02-19'),
    '01-30': r2(sum(purchases, '03-30') + sum(purchases, '03-44')), '01-31': sum(purchases, '03-31'), '01-41': sum(purchases, '03-41'),
    '01-32': sum(purchases, '03-32'), '01-42': sum(purchases, '03-42'), '01-43': sum(purchases, '03-43'),
  };
  const k = Math.min(1, Math.max(0, Number(coefficient) || 0));
  c['01-33'] = k;
  c['01-40'] = r2(c['01-41'] + c['01-42'] * k + c['01-43']);
  const diff = r2(c['01-20'] - c['01-40']);
  c['01-50'] = diff >= 0 ? diff : 0;
  c['01-60'] = diff < 0 ? -diff : 0;
  c['01-70'] = 0;
  c['01-71'] = c['01-50'];
  c['01-80'] = 0;
  c['01-81'] = 0;
  c['01-82'] = 0;
  return c;
}

// --- Форматиране по приложение № 12 ---

const sym = (v, n) => String(v ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, n).padEnd(n, ' ');
const money = (v, n = 15) => {
  const x = r2(v);
  return (Math.abs(x) < 0.005 ? '0.00' : x.toFixed(2)).padStart(n, ' ');
};
const int = (v, n) => String(v ?? '').padStart(n, ' ');
const dmy = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '').padEnd(10, ' ');
const ggggmm = (period) => period.replace('-', '');
const CRLF = '\r\n';

export function deklarTxt({ vatNumber, name, period, submitter, sales, purchases, cells }) {
  return [
    sym(cleanId(vatNumber), 15), sym(name, 50), ggggmm(period), sym(submitter, 50), int(sales.length, 15), int(purchases.length, 15),
    ...DEKLAR_SUMS.map((f) => money(cells[f])), cells['01-33'].toFixed(2).padStart(4, ' ').slice(-4), ...DEKLAR_RESULT.map((f) => money(cells[f])),
  ].join('') + CRLF;
}

export function prodagbiTxt({ vatNumber, period, sales }) {
  return sales.map((r) => [
    sym(cleanId(vatNumber), 15), ggggmm(period), int('0', 4), int(r.seq, 15), sym(r.code, 2), sym(r.number, 20), dmy(r.date),
    sym(r.counterpartyId, 15), sym(r.counterpartyName, 50), sym(r.description, 30), ...SALE_FIELDS.map((f) => money(r.values[f])), sym('', 2),
  ].join('') + CRLF).join('');
}

export function pokupkiTxt({ vatNumber, period, purchases }) {
  return purchases.map((r) => [
    sym(cleanId(vatNumber), 15), ggggmm(period), int('0', 4), int(r.seq, 15), sym(r.code, 2), sym(r.number, 20), dmy(r.date),
    sym(r.counterpartyId, 15), sym(r.counterpartyName, 50), sym(r.description, 30), ...PURCHASE_FIELDS.map((f) => money(r.values[f])), sym('', 2),
  ].join('') + CRLF).join('');
}

// --- windows-1251 ---

const HIGH = '\u0402\u0403\u201A\u0453\u201E\u2026\u2020\u2021\u20AC\u2030\u0409\u2039\u040A\u040C\u040B\u040F\u0452\u2018\u2019\u201C\u201D\u2022\u2013\u2014\uFFFD\u2122\u0459\u203A\u045A\u045C\u045B\u045F\u00A0\u040E\u045E\u0408\u00A4\u0490\u00A6\u00A7\u0401\u00A9\u0404\u00AB\u00AC\u00AD\u00AE\u0407\u00B0\u00B1\u0406\u0456\u0491\u00B5\u00B6\u00B7\u0451\u2116\u0454\u00BB\u0458\u0405\u0455\u0457';
const TABLE = new Map([...HIGH].map((ch, i) => [ch, 0x80 + i]));
export function cp1251(text) {
  const s = String(text).normalize('NFC');
  const out = new Uint8Array(s.length * 2);
  let n = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    let b;
    if (cp < 0x80) b = cp;
    else if (cp >= 0x410 && cp <= 0x44f) b = cp - 0x410 + 0xc0;
    else if (TABLE.has(ch) && ch !== '\uFFFD') b = TABLE.get(ch);
    else {
      // Латиница с диакритика и други знаци: без диакритиката, иначе „?“.
      const plain = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace('ß', 'ss');
      for (const c of plain) out[n++] = c.codePointAt(0) < 0x80 ? c.codePointAt(0) : 0x3f;
      continue;
    }
    out[n++] = b;
  }
  return out.slice(0, n);
}

// Всичко за месеца: записи, клетки, текстовете на файловете и предупреждения.
export function vatPeriod({ company, documents, purchases, findCompany, period, submitter, coefficient }) {
  const sales = salesRecords(documents, period);
  const purchaseList = purchaseRecords(purchases, documents, period, { findCompany, vatRegistered: company.vatRegistered });
  const cells = declaration(sales, purchaseList, { coefficient });
  const warnings = [];
  for (const r of [...sales, ...purchaseList]) if (!r.counterpartyId) warnings.push(`${r.number}: липсва ЕИК/ДДС номер на контрагента „${r.counterpartyName}“.`);
  if (purchaseList.some((r) => r.right === 'Частичен') && !(Number(coefficient) > 0)) warnings.push('Има покупки с право на частичен данъчен кредит: посочете коефициента по чл. 73, ал. 5 ЗДДС.');
  const args = { vatNumber: company.vatNumber, name: company.name, period, submitter, sales, purchases: purchaseList, cells };
  return { sales, purchases: purchaseList, cells, warnings, files: { 'DEKLAR.TXT': deklarTxt(args), 'PRODAGBI.TXT': prodagbiTxt(args), 'POKUPKI.TXT': pokupkiTxt(args) } };
}
