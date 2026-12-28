// Фактурите и кредитните известия, които БулВход (www.bulvhod.eu) издава от името на БУЛАДМИН ЕООД.
// БулВход ги записва в Cloud през вътрешна връзка (виж Fakturi в index.js). Тук са проверката и превръщането
// им в документ на Cloud; самият запис и номерът са в app.js.
import { clean, isValidDay, MAX_MULTILINE, MAX_TEXT } from './validate.js';

export const ACTOR = { id: 'bulvhod', fullName: 'БулВход' };
const euro = (cents) => Math.round(cents) / 100;

/** Какво не е наред в записа, или празно. Идва от наш Worker, но грешен запис не бива да стане данъчен документ. */
export function checkBulvhod(d) {
  const i = d?.danni?.i;
  const k = d?.danni?.k;
  const s = i?.smetka;
  if (!/^[\w|-]{3,80}$/.test(d?.klyuch || '')) return 'Липсва ключ на документа.';
  if (!i?.faktura?.prodavach || !i.faktura.kupuvach?.ime || !i.faktura.smetka) return 'Липсват данните на страните.';
  if (![s?.osnova, s?.danak, s?.obshto].every(Number.isSafeInteger) || s.osnova + s.danak !== s.obshto) return 'Сумите не излизат.';
  if (![20, 9, 0].includes(s.stavka)) return 'Невалидна ставка на ДДС.';
  if (![i.faktura.data, i.padezh, ...(k ? [k.data] : [])].every((x) => isValidDay(x))) return 'Невалидна дата.';
  if (k && !d.kam) return 'Кредитното известие не сочи фактура.';
  if (d.nomer && !/^\d{10}$/.test(d.nomer)) return 'Номерът е от 10 цифри.';
  if (d.plateno && !isValidDay(d.plateno.data)) return 'Невалидна дата на плащане.';
  return '';
}

/** Записът от БулВход като документ на Cloud: същите суми, страни и дати. */
export function toDocument(d) {
  const { i, k } = d.danni;
  const { prodavach: p, kupuvach: b, smetka: bank } = i.faktura;
  const sign = k ? -1 : 1;
  const date = k ? k.data : i.faktura.data;
  return {
    docType: k ? 'Кредитно известие' : 'Фактура',
    issueDate: date,
    taxEventDate: date,
    dueDate: k ? '' : i.padezh,
    companyName: clean(b.ime, MAX_TEXT),
    buyer: JSON.stringify({ name: b.ime, eik: b.eik || '', vatNumber: '', mol: b.mol || '', address: b.adres || '' }),
    seller: JSON.stringify({
      name: p.ime, eik: p.eik, vatNumber: p.ddsNomer || '', mol: p.mol, address: p.adres, iban: bank.iban, bic: bank.bic, bank: bank.banka,
    }),
    // Един ред с данъчната основа: отстъпката и най-малката сума за плана се виждат в самия лист от БулВход.
    lines: JSON.stringify([{
      productId: '', name: clean(d.opisanie, MAX_TEXT) || 'Абонамент за БулВход', unit: 'бр.', qty: 1, price: euro(i.smetka.osnova), discount: 0, vatRate: i.smetka.stavka,
    }]),
    currency: 'EUR',
    bankAccount: bank.iban,
    subtotal: sign * euro(i.smetka.osnova),
    vatAmount: sign * euro(i.smetka.danak),
    total: sign * euro(i.smetka.obshto),
    paymentMethod: 'Банков превод',
    vatExemptReason: i.smetka.stavka ? '' : clean(p.osnovanie, MAX_TEXT),
    notes: k ? clean(k.prichina, MAX_MULTILINE) : '',
    issuedBy: clean(k ? k.sastavitel : p.sastavitel, MAX_TEXT),
  };
}

/** Снимката за листа, с номерата от Cloud: на документа и, при кредитно известие, на фактурата към него. */
export function snapshot({ i, k }, number, invoiceNumber = number) {
  return JSON.stringify({ i: { ...i, faktura: { ...i.faktura, nomer: invoiceNumber } }, k: k ? { ...k, nomer: number } : null });
}
