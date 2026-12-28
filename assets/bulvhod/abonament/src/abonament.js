// Абонаментът на входовете за БулВход. Приход е на БУЛАДМИН ЕООД и няма общо с парите във фондовете на входа.
// Записите само се добавят, състоянието се смята от тях, както в касата.
import { format } from '../../kasa/src/pari.js';
import { validnaData, pokazhiData } from '../../kasa/src/dati.js';
import { dobaviDni, dniMezhdu, krayNaPeriod } from './srokove.js';
import { eik, proveriFirma, proveriKupuvach, lipsvaZaFaktura } from './firma.js';
import { NIVA } from './niva.js';
import { Greshka, iska, tekst } from './greshka.js';
export { Greshka };

export const DOSTAVCHIK = 'БУЛАДМИН ЕООД';
export const PLANOVE = {
  mesechen: { ime: 'Месечен', meseci: 1, na: 'на месец' },
  godishen: { ime: 'Годишен', meseci: 12, na: 'на година' },
};
export const EDINITSI = { obekt: 'за всеки обект', vhod: 'за целия вход' };
export const ROLI = { buladmin: 'БУЛАДМИН', domoupravitel: 'Домоуправител' };
export const PRAVA = {
  nastroyki: ['buladmin'],
  firma: ['buladmin'],
  vhod: ['buladmin'],
  iskane: ['buladmin'],
  plateno: ['buladmin'],
  storno: ['buladmin'],
  kreditno: ['buladmin'],
  obekti: ['buladmin'],
  proben: ['buladmin'],
  podarak: ['buladmin'],
  uslovie: ['buladmin'],
  kupuvach: ['domoupravitel', 'buladmin'],
  plan: ['domoupravitel', 'buladmin'],
  nivo: ['domoupravitel', 'buladmin'],
  prekrati: ['domoupravitel', 'buladmin'],
  vazobnovi: ['domoupravitel', 'buladmin'],
};

/**
 * Началните цени, без ДДС, в центове. Сменят се от „Цени и срокове“ в операторския панел. ДДС и сметката идват от данните
 * на фирмата. `minimum` е най-малката сума за входа, `godishni` включва и изключва годишните абонаменти.
 */
export const NACHALNI = {
  tseni: { osnoven: { mesechen: 45, godishen: 450 }, razshiren: { mesechen: 75, godishen: 750 }, profesionalen: { mesechen: 105, godishen: 1050 } },
  minimum: { osnoven: { mesechen: 500, godishen: 5000 }, razshiren: { mesechen: 800, godishen: 8000 }, profesionalen: { mesechen: 1200, godishen: 12000 } },
  godishni: true, edinitsa: 'obekt', dds: null, iban: '',
  probniDni: 30, dniPredi: 14, gratisniDni: 14,
};

/** Какво може входът. Другите модули питат само `pozvoleno`. */
const VINAGI = ['pregled', 'svalyane', 'deklaratsiya', 'abonament'];
const PALEN = ['proben', 'aktiven', 'gratisen'];
export const pozvoleno = (sastoyanieNaVhoda, deystvie) => VINAGI.includes(deystvie) || PALEN.includes(sastoyanieNaVhoda.st);

/** Запис отпреди плановете по функции: една цена за всички. */
const poNivo = (n) => (n.tseni && 'mesechen' in n.tseni ? { ...n, tseni: Object.fromEntries(Object.keys(NIVA).map((k) => [k, n.tseni])), minimum: Object.fromEntries(Object.keys(NIVA).map((k) => [k, { mesechen: 0, godishen: 0 }])) } : n);

export function sastoyanie(dnevnik) {
  const s = { nastroyki: NACHALNI, firma: null, vhodove: new Map(), iskaniya: new Map(), kreditni: new Map(), posledenNomer: 0, posledna: '' };
  const broy = (nomer) => { s.posledenNomer = Math.max(s.posledenNomer, Number(nomer)); };
  for (const z of dnevnik) {
    if (z.data > s.posledna) s.posledna = z.data;
    const v = s.vhodove.get(z.vhod);
    const i = s.iskaniya.get(z.iskane);
    switch (z.tip) {
      case 'nastroyki': s.nastroyki = { ...s.nastroyki, ...poNivo(z.nastroyki) }; break;
      case 'firma': s.firma = z.firma; s.nastroyki = { ...s.nastroyki, dds: z.firma.dds, iban: z.firma.smetki[z.firma.glavna].iban }; break;
      case 'vhod': s.vhodove.set(z.vhod, { id: z.vhod, ime: z.ime, eik: z.eik, obekti: z.obekti, plan: z.plan, nivo: z.nivo ?? 'razshiren', vednaga: null, ot: z.data, probenDo: z.probenDo, podarenDo: null, uslovie: null, prekraten: null, kupuvach: { ime: z.ime, eik: eik(z.eik) ?? '', bezEik: false, adres: z.adres ?? '', mol: z.mol ?? '' } }); break;
      case 'obekti': v.obekti = z.obekti; break;
      case 'proben': v.probenDo = z.do; break;
      case 'podarak': v.podarenDo = z.do; break;
      case 'uslovie': v.uslovie = z.uslovie; break;
      case 'kupuvach': v.kupuvach = z.kupuvach; break;
      case 'plan': v.plan = z.plan; break;
      case 'nivo': v.nivo = z.nivo; v.vednaga = z.vednaga ? { nivo: z.nivo, ot: z.data } : null; break;
      case 'prekrati': v.prekraten = z.data; break;
      case 'vazobnovi': v.prekraten = null; break;
      case 'iskane': s.iskaniya.set(z.nomer, { ...z, st: 'chaka', faktura: z.faktura ?? null, plateno: null }); if (z.faktura) broy(z.faktura.nomer); break;
      case 'kreditno': Object.assign(i, { st: 'otkazano', kreditno: z.nomer }); s.kreditni.set(z.nomer, { nomer: z.nomer, data: z.data, prichina: z.prichina, sastavitel: z.sastavitel, iskane: i }); broy(z.nomer); break;
      case 'plateno': Object.assign(i, { st: 'plateno', plateno: { data: z.dataPlashtane, referentsiya: z.referentsiya }, predi: { ot: i.ot, do: i.do, den: i.den }, ot: z.ot, do: z.do, den: z.den }); break;
      case 'storno': Object.assign(i, { st: 'chaka', plateno: null, ...i.predi }); break;
      // Записи отпреди фактурите да се издават от платформата.
      case 'faktura': i.faktura = { nomer: z.nomer, data: z.dataFaktura }; break;
      case 'otkazhi_iskane': i.st = 'otkazano'; break;
      default: throw new Error(`Непознат запис ${z.tip}`);
    }
  }
  return s;
}

const naVhoda = (s, vhod) => [...s.iskaniya.values()].filter((i) => i.vhod === vhod);
export const otvoreno = (s, vhod) => naVhoda(s, vhod).find((i) => i.st === 'chaka') ?? null;
const poslednoPlateno = (s, vhod) => naVhoda(s, vhod).filter((i) => i.st === 'plateno').at(-1) ?? null;

/** До кой ден е покрит входът: пробният, платеният или подареният период, който свършва последен. */
export const pokritDo = (s, vhod) => {
  const v = s.vhodove.get(vhod);
  return [v.probenDo, poslednoPlateno(s, vhod)?.do ?? '', v.podarenDo ?? ''].sort().at(-1);
};

/** Състоянието на входа в деня `den`: proben, aktiven, gratisen, ogranichen или prekraten. */
export function sastoyanieNa(s, vhod, den) {
  const v = s.vhodove.get(vhod);
  const kray = pokritDo(s, vhod);
  const gratisDo = dobaviDni(kray, s.nastroyki.gratisniDni);
  const st = den <= kray ? (den > v.probenDo ? 'aktiven' : 'proben')
    : v.prekraten ? 'prekraten' : den <= gratisDo ? 'gratisen' : 'ogranichen';
  return { st, kray, gratisDo, prekraten: v.prekraten, podaren: st === 'aktiven' && kray === v.podarenDo };
}

/**
 * Планът по функции, който работи в деня `den`. В пробния период са отключени всички функции. Платеният период пази плана,
 * за който е фактурата: новият избор важи от следващия, освен ако операторът го пусне веднага.
 */
export function nivoNa(s, vhod, den) {
  const v = s.vhodove.get(vhod);
  if (den <= v.probenDo) return 'profesionalen';
  const i = naVhoda(s, vhod).find((x) => x.st === 'plateno' && x.ot <= den && den <= x.do);
  if (v.vednaga && v.vednaga.ot <= den && !(i && i.ot > v.vednaga.ot)) return v.vednaga.nivo;
  return i ? i.nivo ?? 'razshiren' : v.nivo;
}
/** Годишният план работи само докато е включен. Дотогава платеното си остава, а следващият период е месечен. */
export const planNa = (s, v) => (v.plan === 'godishen' && !s.nastroyki.godishni ? 'mesechen' : v.plan);

/** Сумата за един период: без данък, данък и общо. `uslovie` е отстъпката или собствената цена на входа. */
export function smetka(nastroyki, nivo, plan, obekti, uslovie = null) {
  const sobstvena = uslovie?.vid === 'tsena' && uslovie.tseni[plan] !== null;
  const tsena = sobstvena ? uslovie.tseni[plan] : nastroyki.tseni[nivo][plan];
  if (tsena === null || nastroyki.dds === null) return null;
  const poBroy = nastroyki.edinitsa === 'obekt' ? tsena * obekti : tsena, nayMalko = sobstvena ? 0 : nastroyki.minimum[nivo][plan] ?? 0;
  const redovno = Math.max(poBroy, nayMalko);
  const otstapka = uslovie?.vid === 'otstapka' ? Math.round((redovno * uslovie.protsent) / 100) : 0;
  const osnova = redovno - otstapka;
  const danak = Math.round((osnova * nastroyki.dds) / 100);
  return { tsena, edinitsa: nastroyki.edinitsa, obekti, ...(redovno > poBroy && { minimum: nayMalko }), ...(otstapka && { redovno, protsent: uslovie.protsent, otstapka }), osnova, stavka: nastroyki.dds, danak, obshto: osnova + danak };
}
/** Условието на входа важи за периоди, които започват до крайната му дата. */
const usloviePo = (v, ot) => (v.uslovie && (!v.uslovie.do || ot <= v.uslovie.do) ? v.uslovie : null);
/** Следващият период на входа и сметката за него в деня `dnes`. */
export function sledvasht(s, vhod, dnes) {
  const v = s.vhodove.get(vhod), { st, kray, gratisDo } = sastoyanieNa(s, vhod, dnes), posl = poslednoPlateno(s, vhod);
  // Без прекъсване периодът продължава от последния покрит ден. След ограничаване тръгва наново.
  const prekasnat = st === 'ogranichen' || (st === 'prekraten' && kray < dnes);
  const ot = prekasnat ? dnes : dobaviDni(kray, 1);
  const den = !prekasnat && posl?.do === kray ? posl.den : Number(ot.slice(8));
  const padezh = prekasnat ? dobaviDni(dnes, s.nastroyki.gratisniDni) : dnes <= kray ? kray : gratisDo;
  return { ot, do: krayNaPeriod(ot, PLANOVE[planNa(s, v)].meseci, den), den, padezh, smetka: smetka(s.nastroyki, v.nivo, planNa(s, v), v.obekti, usloviePo(v, ot)) };
}
/** Номерът на следващия документ: фактурите и кредитните известия са в една редица. */
export const sledvashtNomer = (s) => String(s.posledenNomer ? s.posledenNomer + 1 : Number(s.firma?.parviNomer ?? 0)).padStart(10, '0');

/** Какво липсва в панела, за да се издава фактура по този план. */
export function lipsva(s, nivo, plan, uslovie = null) {
  const l = [];
  if (!s.firma) l.push('данните на фирмата и банковата сметка');
  if (s.nastroyki.tseni[nivo][plan] === null && !(uslovie?.vid === 'tsena' && uslovie.tseni[plan] !== null)) l.push(`цена за план „${NIVA[nivo].ime}“, ${PLANOVE[plan].ime.toLowerCase()}`);
  return l;
}
/** Всичко, което спира фактурата на един вход: липсващото в панела и в данните на получателя. */
export const prechki = (s, vhod) => { const v = s.vhodove.get(vhod); return [...lipsva(s, v.nivo, planNa(s, v), v.uslovie), ...lipsvaZaFaktura(v.kupuvach)]; };

/** Входовете, на които в деня `den` трябва да се издаде фактура за следващия период. */
export const zaIzdavane = (s, den) => [...s.vhodove.values()].filter((v) => !v.prekraten && !otvoreno(s, v.id)
  && dniMezhdu(den, pokritDo(s, v.id)) <= s.nastroyki.dniPredi).map((v) => v.id);

/**
 * Уведомленията, които се полагат точно в деня `den`. Модулът не праща нищо:
 * имейл системата вика функцията веднъж на ден и по `klyuch` познава вече пратените.
 */
export function uvedomleniya(s, den) {
  const u = [];
  for (const v of s.vhodove.values()) {
    const { st, kray, gratisDo } = sastoyanieNa(s, v.id, den);
    const i = otvoreno(s, v.id);
    const dobavi = (vid, danni) => u.push({ vid, vhod: v.id, iskane: i?.nomer ?? null, klyuch: `${v.id}|${vid}|${i?.nomer ?? kray}`, ...danni });
    if (v.prekraten) { if (den === kray) dobavi('kray_na_abonamenta', { do: kray }); continue; }
    if (i && dobaviDni(i.padezh, -3) === den && i.data !== den) dobavi('napomnyane', { suma: i.smetka.obshto, padezh: i.padezh });
    if (st === 'gratisen' && dobaviDni(kray, 1) === den) dobavi('prosrochen', { ogranichavaneSled: gratisDo });
    if (st === 'ogranichen' && dobaviDni(gratisDo, 1) === den) dobavi('ogranichen', {});
  }
  return u;
}

/** Готовият разход за касата на входа. Минава през одобрение от домоуправителя като всеки друг. */
export function razhodZaKasata(i) {
  iska(i.faktura, 'Първо трябва да има издадена фактура.');
  return { tip: 'razhod', fond: 'poddrazhka', vid: 'V', suma: i.smetka.obshto, dostavchik: i.faktura.prodavach?.ime ?? DOSTAVCHIK, dokument: `Фактура ${i.faktura.nomer} от ${pokazhiData(i.faktura.data)}` };
}

const bezOtvorena = (s, vhod) => { const o = otvoreno(s, vhod); iska(!o, `Фактура ${o?.faktura?.nomer} за този вход още не е платена. Отбележете я или я сторнирайте.`); };
const imaNivo = (n) => Object.hasOwn(NIVA, String(n));
function proveriPlan(s, p) {
  iska(Object.hasOwn(PLANOVE, String(p)), 'Изберете месечно или годишно плащане.');
  iska(p !== 'godishen' || s.nastroyki.godishni, 'Годишните абонаменти в момента не се предлагат. Изберете месечно плащане.');
}
const vsyakaTsena = (t, dobra) => Object.fromEntries(Object.keys(NIVA).map((n) => [n, Object.fromEntries(Object.keys(PLANOVE).map((p) => { const c = t?.[n]?.[p] ?? null; dobra(c); return [p, c]; }))]));
function proveriNastroyki(n) {
  iska(n?.tseni, 'Попълнете цените и сроковете.');
  const tseni = vsyakaTsena(n.tseni, (c) => iska(c === null || (Number.isSafeInteger(c) && c > 0), 'Цената трябва да е по-голяма от нула. Оставете полето празно, ако още не е решена.'));
  const minimum = vsyakaTsena(n.minimum, (c) => iska(c === null || (Number.isSafeInteger(c) && c >= 0), 'Най-малката сума не може да е под нула.'));
  iska(typeof n.godishni === 'boolean', 'Изберете дали се предлагат годишни абонаменти.');
  iska(Object.hasOwn(EDINITSI, String(n.edinitsa)), 'Изберете за какво е цената.');
  for (const [k, ime, max] of [['probniDni', 'Пробните дни', 365], ['dniPredi', 'Дните за фактура преди края', 28], ['gratisniDni', 'Дните след края', 90]]) iska(Number.isInteger(n[k]) && n[k] >= 0 && n[k] <= max, `${ime} трябва да са между 0 и ${max}.`);
  return { tseni, minimum, godishni: n.godishni, edinitsa: n.edinitsa, probniDni: n.probniDni, dniPredi: n.dniPredi, gratisniDni: n.gratisniDni };
}
const prichina = (x) => tekst(x, 'Напишете причина. Остава в историята на входа.').slice(0, 300);
function proveriUslovie(u, dnes) {
  if (u === null) return null;
  const krayna = u?.do || null;
  iska(krayna === null || (validnaData(krayna) && krayna >= dnes), 'Крайната дата не може да е минала.');
  if (u?.vid === 'otstapka') {
    iska(Number.isInteger(u.protsent) && u.protsent >= 1 && u.protsent <= 90, 'Отстъпката е цяло число от 1 до 90 процента. За безплатен период подарете месеци.');
    return { vid: 'otstapka', protsent: u.protsent, do: krayna };
  }
  iska(u?.vid === 'tsena' && u.tseni, 'Изберете отстъпка или своя цена.');
  const tseni = Object.fromEntries(Object.keys(PLANOVE).map((p) => [p, u.tseni[p] ?? null])), x = Object.values(tseni);
  iska(x.every((c) => c === null || (Number.isSafeInteger(c) && c > 0)) && x.some((c) => c !== null), 'Въведете поне една цена, по-голяма от нула.');
  return { vid: 'tsena', tseni, do: krayna };
}

/** Проверява командата и връща новия запис. Не променя подадения дневник. */
export function sazday(dnevnik, k, { rolya, koy, vhod = null, dnes }) {
  const s = sastoyanie(dnevnik);
  const z = { n: dnevnik.length + 1, data: dnes, koy, rolya, tip: k.tip };
  iska(Object.hasOwn(PRAVA, String(k.tip)), 'Непознато действие.');
  iska(PRAVA[k.tip].includes(rolya), `Това може да направи само ${PRAVA[k.tip].map((r) => ROLI[r]).join(' или ')}.`);
  iska(validnaData(dnes), 'Въведете дата.');
  iska(dnes >= s.posledna, `Последният запис е от ${pokazhiData(s.posledna || dnes)} По-ранна дата не може.`);

  const i = 'iskane' in k ? s.iskaniya.get(k.iskane) : null;
  if ('iskane' in k) iska(i, 'Няма такава фактура.');
  const idVhod = i ? i.vhod : k.vhod;
  const v = s.vhodove.get(idVhod);
  if (!['nastroyki', 'firma', 'vhod'].includes(k.tip)) iska(v, 'Няма такъв вход.');
  if (rolya === 'domoupravitel') iska(idVhod === vhod, 'Може да променяте само абонамента на Вашия вход.');

  switch (k.tip) {
    case 'nastroyki': return { ...z, nastroyki: proveriNastroyki(k.nastroyki) };
    case 'firma': return { ...z, firma: proveriFirma(k.firma) };
    case 'vhod':
      iska(!v, 'Този вход вече има абонамент.');
      proveriPlan(s, k.plan);
      iska(imaNivo(k.nivo), 'Изберете план.');
      iska(Number.isInteger(k.obekti) && k.obekti > 0, 'Въведете колко обекта има входът.');
      return { ...z, vhod: tekst(k.vhod, 'Въведете вход.'), ime: tekst(k.ime, 'Въведете име на входа.'), eik: (k.eik ?? '').trim(), adres: (k.adres ?? '').trim(), mol: (k.mol ?? '').trim(), obekti: k.obekti, plan: k.plan, nivo: k.nivo, probenDo: dobaviDni(dnes, s.nastroyki.probniDni - 1) };
    case 'plan': {
      proveriPlan(s, k.plan);
      iska(k.plan !== v.plan, 'Това е сегашният план.');
      const o = otvoreno(s, v.id);
      iska(!o, `Фактура ${o?.faktura?.nomer} е по сегашния план и не е платена. Платете я или поискайте от БУЛАДМИН да я сторнира.`);
      return { ...z, vhod: v.id, plan: k.plan };
    }
    case 'nivo': {
      iska(imaNivo(k.nivo), 'Изберете план.');
      const vednaga = rolya === 'buladmin' && k.vednaga === true;
      iska(k.nivo !== v.nivo || (vednaga && nivoNa(s, v.id, dnes) !== k.nivo), 'Това е сегашният план.');
      const o = otvoreno(s, v.id);
      iska(!o || vednaga, `Фактура ${o?.faktura?.nomer} е по сегашния план и не е платена. Платете я или поискайте от БУЛАДМИН да я сторнира.`);
      return { ...z, vhod: v.id, nivo: k.nivo, ...(vednaga && { vednaga }) };
    }
    case 'obekti': iska(Number.isInteger(k.obekti) && k.obekti > 0, 'Въведете колко обекта има входът.'); return { ...z, vhod: v.id, obekti: k.obekti };
    case 'prekrati': iska(!v.prekraten, 'Абонаментът вече е прекратен.'); return { ...z, vhod: v.id };
    case 'vazobnovi': iska(v.prekraten, 'Абонаментът не е прекратен.'); return { ...z, vhod: v.id };
    case 'iskane': break;
    case 'proben': {
      iska(!v.prekraten, 'Абонаментът е прекратен. Първо го подновете.');
      iska(!poslednoPlateno(s, v.id) && !v.podarenDo, 'Пробният период вече е минал в платен. Вместо това подарете месеци.');
      bezOtvorena(s, v.id);
      iska(validnaData(k.do) && k.do > v.probenDo && k.do >= dnes, `Новата дата трябва да е след ${pokazhiData(v.probenDo > dnes ? v.probenDo : dnes)}`);
      iska(dniMezhdu(dnes, k.do) <= 366, 'Пробният период се удължава най-много с една година напред.');
      return { ...z, vhod: v.id, do: k.do, prichina: prichina(k.prichina) };
    }
    case 'podarak': {
      iska(!v.prekraten, 'Абонаментът е прекратен. Първо го подновете.');
      iska(Number.isInteger(k.meseci) && k.meseci >= 1 && k.meseci <= 12, 'Изберете от 1 до 12 месеца.');
      bezOtvorena(s, v.id);
      const { ot, den } = sledvasht(s, v.id, dnes);
      return { ...z, vhod: v.id, meseci: k.meseci, ot, do: krayNaPeriod(ot, k.meseci, den), prichina: prichina(k.prichina) };
    }
    case 'uslovie': return { ...z, vhod: v.id, uslovie: proveriUslovie(k.uslovie, dnes), prichina: prichina(k.prichina) };
    case 'kupuvach': return { ...z, vhod: v.id, kupuvach: proveriKupuvach(k.kupuvach) };
    case 'plateno': {
      iska(i.st === 'chaka', i.st === 'plateno' ? 'Фактурата вече е платена.' : 'Фактурата е сторнирана.');
      iska(k.suma === i.smetka.obshto, `Фактурата е за ${format(i.smetka.obshto)}. Отбележете я, когато е получена точно тази сума.`);
      iska(validnaData(k.dataPlashtane) && k.dataPlashtane <= dnes, 'Датата на плащането не може да е в бъдещето.');
      iska(k.dataPlashtane >= i.data, 'Плащането не може да е преди фактурата.');
      // Платено след ограничаването: периодът тръгва от плащането, за да не се плаща за дни без достъп.
      const kasno = k.dataPlashtane > i.ot && sastoyanieNa(s, i.vhod, k.dataPlashtane).st === 'ogranichen';
      const period = kasno
        ? { ot: k.dataPlashtane, do: krayNaPeriod(k.dataPlashtane, PLANOVE[i.plan].meseci), den: Number(k.dataPlashtane.slice(8)) }
        : { ot: i.ot, do: i.do, den: i.den };
      return { ...z, iskane: i.nomer, dataPlashtane: k.dataPlashtane, referentsiya: tekst(k.referentsiya, 'Въведете номер или основание на превода от извлечението.'), ...period };
    }
    case 'storno': {
      iska(i.st === 'plateno', 'Фактурата не е платена.');
      iska(naVhoda(s, i.vhod).filter((x) => x.st !== 'otkazano').at(-1) === i, 'Има по-нова фактура за този вход. Първо сторнирайте нея.');
      return { ...z, iskane: i.nomer, prichina: tekst(k.prichina, 'Напишете причина.') };
    }
    case 'kreditno': {
      iska(i.st !== 'otkazano', `Фактурата вече е сторнирана с ${i.kreditno}.`);
      iska(naVhoda(s, i.vhod).filter((x) => x.st !== 'otkazano').at(-1) === i, 'Има по-нова фактура за този вход. Първо сторнирайте нея.');
      return { ...z, iskane: i.nomer, nomer: sledvashtNomer(s), sastavitel: s.firma.sastavitel, prichina: tekst(k.prichina, 'Напишете основанието. Излиза на кредитното известие.').slice(0, 200) };
    }
    default: throw new Error(k.tip);
  }

  // Фактура за следващия период. Данните на двете страни се записват в нея и после не се променят.
  iska(!v.prekraten, 'Абонаментът е прекратен.');
  bezOtvorena(s, v.id);
  const l = prechki(s, v.id);
  iska(l.length === 0, `Първо въведете: ${l.join(', ')}.`);
  const { smetki, glavna, parviNomer, imeyl, telefon, dds, ...prodavach } = s.firma;
  return { ...z, vhod: v.id, nomer: s.iskaniya.size + 1, plan: planNa(s, v), nivo: v.nivo, ...sledvasht(s, v.id, dnes), faktura: { nomer: sledvashtNomer(s), data: dnes, prodavach, smetka: smetki[glavna], kupuvach: v.kupuvach } };
}
