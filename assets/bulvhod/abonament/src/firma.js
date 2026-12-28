// Двете страни на фактурата: данните на БУЛАДМИН и данните на етажната собственост.
import { iska, tekst } from './greshka.js';

/** IBAN без интервали, ако контролното число излиза; иначе null. */
export function iban(t) {
  const x = String(t ?? '').replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(x) || (x.startsWith('BG') && x.length !== 22)) return null;
  const cifri = (x.slice(4) + x.slice(0, 4)).replace(/[A-Z]/g, (c) => c.charCodeAt(0) - 55);
  return BigInt(cifri) % 97n === 1n ? x : null;
}
export const pokazhiIban = (x) => x.replace(/(.{4})(?=.)/g, '$1\u00a0');

/** ЕИК или БУЛСТАТ с 9 или 13 цифри и вярна контролна цифра; иначе null. */
export function eik(t) {
  const x = String(t ?? '').replace(/\s/g, '');
  if (!/^(\d{9}|\d{13})$/.test(x)) return null;
  const c = [...x].map(Number), sbor = (ot, tegla) => tegla.reduce((s, g, i) => s + g * c[ot + i], 0) % 11;
  let k = sbor(0, [1, 2, 3, 4, 5, 6, 7, 8]);
  if (k === 10) k = sbor(0, [3, 4, 5, 6, 7, 8, 9, 10]) % 10;
  if (k !== c[8]) return null;
  if (x.length === 9) return x;
  let d = sbor(8, [2, 7, 3, 5]);
  if (d === 10) d = sbor(8, [4, 9, 5, 7]) % 10;
  return d === c[12] ? x : null;
}

const pole = (x, nay) => String(x ?? '').trim().replace(/\s+/g, ' ').slice(0, nay);
export function proveriFirma(f) {
  iska(f && Array.isArray(f.smetki), 'Попълнете данните на фирмата.');
  const x = {
    ime: tekst(f.ime, 'Въведете името на фирмата.').slice(0, 120), eik: eik(f.eik), mol: tekst(f.mol, 'Въведете МОЛ.').slice(0, 120),
    adres: tekst(f.adres, 'Въведете адреса на управление.').slice(0, 200), imeyl: pole(f.imeyl, 120), telefon: pole(f.telefon, 40),
    dds: f.dds, ddsNomer: pole(f.ddsNomer, 20).replace(/\s/g, '').toUpperCase(), osnovanie: pole(f.osnovanie, 200),
  };
  iska(x.eik, 'Проверете ЕИК: 9 или 13 цифри с вярна контролна цифра.');
  iska(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.imeyl), 'Въведете имейл за фактурите.');
  iska([0, 20].includes(x.dds), 'Изберете дали фирмата е регистрирана по ДДС.');
  if (x.dds) { x.osnovanie = ''; iska(/^BG\d{9,10}$/.test(x.ddsNomer), 'ДДС номерът е BG и 9 или 10 цифри.'); }
  else { x.ddsNomer = ''; iska(x.osnovanie, 'Въведете основанието, поради което не се начислява ДДС. Излиза на фактурата.'); }
  const smetki = f.smetki.map((s) => {
    const y = { banka: tekst(s.banka, 'Въведете името на банката.').slice(0, 80), iban: iban(s.iban), bic: pole(s.bic, 11).toUpperCase(), titulyar: tekst(s.titulyar, 'Въведете титуляра на сметката.').slice(0, 120) };
    iska(y.iban, 'Проверете IBAN: контролното число не излиза.');
    iska(/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(y.bic), 'BIC е от 8 или 11 знака.');
    return y;
  });
  iska(smetki.length > 0, 'Добавете поне една банкова сметка.');
  iska(smetki.length <= 10 && new Set(smetki.map((s) => s.iban)).size === smetki.length, 'Една и съща сметка е въведена два пъти.');
  iska(Number.isInteger(f.glavna) && smetki[f.glavna], 'Изберете коя сметка излиза на фактурите.');
  const parviNomer = pole(f.parviNomer, 10);
  iska(/^\d{10}$/.test(parviNomer) && Number(parviNomer) > 0, 'Първият номер на фактура е от 10 цифри, например 0000000001.');
  return { ...x, smetki, glavna: f.glavna, parviNomer, sastavitel: tekst(f.sastavitel, 'Въведете кой съставя фактурите.').slice(0, 120) };
}

/** Етажната собственост като получател. Който няма ЕИК, го отбелязва изрично. */
export function proveriKupuvach(k) {
  const bezEik = k?.bezEik === true, vaveden = pole(k?.eik, 20);
  const x = { ime: tekst(k?.ime, 'Въведете името на получателя.').slice(0, 160), eik: bezEik ? '' : eik(vaveden), bezEik, adres: pole(k.adres, 200), mol: pole(k.mol, 120) };
  iska(bezEik || x.eik || !vaveden, 'Проверете ЕИК: 9 или 13 цифри с вярна контролна цифра.');
  return { ...x, eik: x.eik ?? '' };
}
export const lipsvaZaFaktura = (k) => [!k.ime && 'име на получателя', !k.eik && !k.bezEik && 'ЕИК на етажната собственост', !k.adres && 'адрес на получателя', !k.mol && 'МОЛ на получателя'].filter(Boolean);
