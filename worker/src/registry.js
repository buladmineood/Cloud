// Данни за фирма по ЕИК от отворените източници, за автоматично попълване на контрагенти, фирмата и документите:
//  • Търговски регистър и регистър на ЮЛНЦ (Агенция по вписванията, portal.registryagency.bg): наименование,
//    правна форма, седалище и адрес на управление, управители/представляващи, собственик, капитал, контакти;
//  • VIES (Европейска комисия): дали ЕИК е регистриран по ДДС (номер BG + ЕИК).
// Порталът на АВ не позволява заявки направо от браузъра (CORS), затова справката минава през Worker-а.

export const AV_DEED_URL = 'https://portal.registryagency.bg/CR/api/Deeds/';
export const AV_REPORT_URL = 'https://portal.registryagency.bg/CR/Reports/ActiveConditionTabResult?uic=';
export const VIES_URL = 'https://ec.europa.eu/taxation_customs/vies/rest-api/ms/BG/vat/';

const decode = (s) => String(s || '')
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
// Текст от HTML на поле: <br> става нов ред, другите тагове се махат.
const text = (html) => decode(String(html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' '))
  .split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).filter(Boolean).join('\n');
// Отделните записи в поле (напр. няколко управители) са в отделни record-container.
const records = (html) => String(html || '').split(/<hr[^>]*>/i).map(text).filter(Boolean);
const titleCase = (s) => String(s || '').toLocaleLowerCase('bg').replace(/(^|[\s-])(\S)/g, (m, a, b) => a + b.toLocaleUpperCase('bg'));
// „"Име" ЕООД“ → „„Име“ ЕООД“ (български кавички).
const quotes = (s) => String(s || '').replace(/\s+/g, ' ').trim().replace(/"([^"]*)"/g, '„$1“');
// Областите като в списъка с населени места.
const REGION = { 'София (столица)': 'София-град' };

// Лице от поле като „ИВАН ПЕТРОВ ИВАНОВ, Държава: БЪЛГАРИЯ“ → „Иван Петров Иванов“.
function person(record) {
  const name = record.replace(/^Дата на изтичане на мандата:[^\n]*\n?/, '').split(',')[0].trim();
  // Юридическите лица остават както са вписани.
  return /\b(ООД|ЕООД|АД|ЕАД|ЕТ|SE|GmbH|Ltd|S\.?a\.?r\.?l|B\.?V)\b/i.test(record) || /Идентификация|ЕИК/.test(record) ? name : titleCase(name);
}
const people = (html) => records(html).flatMap((r) => r.split('\n')).map((l) => l.trim()).filter((l) => /Държава:/.test(l) && !/^Дата на изтичане/.test(l)).map(person);

export function parseAddress(raw) {
  const lines = text(raw).split('\n');
  const out = { country: '', region: '', municipality: '', city: '', postcode: '', address: '', phone: '', email: '', website: '' };
  const street = [];
  for (const line of lines) {
    let m;
    if ((m = line.match(/^Държава:\s*(.+)$/))) out.country = titleCase(m[1]);
    else if ((m = line.match(/^Област:\s*([^,]+)(?:,\s*Община:\s*(.+))?$/))) {
      out.region = REGION[m[1].trim()] || m[1].trim();
      out.municipality = (m[2] || '').trim();
    } else if ((m = line.match(/^Населено място:\s*(?:гр\.|с\.)?\s*([^,]+?)(?:,\s*п\.к\.\s*(\d{4}))?$/))) {
      out.city = m[1].trim();
      out.postcode = m[2] || '';
    } else if ((m = line.match(/^Адрес на електронна поща:\s*([^,\s]+)/))) {
      out.email = m[1];
      const web = line.match(/Интернет страница:\s*(\S+)/);
      if (web) out.website = web[1];
    } else if ((m = line.match(/^Интернет страница:\s*(\S+)/))) out.website = m[1];
    else {
      // Улицата е на един ред с телефона и факса: „бул./ул. … № 1 Телефон: …, Факс: …“.
      const [part, contacts = ''] = line.split(/\s(?=Телефон:|Факс:)/);
      const phone = (line.match(/Телефон:\s*([^,]+)/) || [])[1];
      if (phone) out.phone = phone.trim();
      if (part && !/^(Телефон|Факс):/.test(part)) street.push(part.replace(/бул\.\/ул\.\s*/g, '').replace(/,\s*$/, '').trim());
      if (!part && contacts) void contacts;
    }
  }
  out.address = quotes(street.filter(Boolean).join(', '));
  return out;
}

// Отговорът на /CR/api/Deeds/{ЕИК}: празен при несъществуващ ЕИК.
export function parseDeed(deed) {
  if (!deed || !deed.uic) return null;
  const fields = {};
  const general = (deed.sections || []).find((s) => s.nameCode === 'CR_GL_GENERAL_STATUS_L') || deed.sections?.[0];
  for (const sub of general?.subDeeds || []) {
    for (const group of sub.groups || []) {
      for (const f of group.fields || []) {
        if (!f.nameCode || /1001/.test(f.nameCode)) continue;
        // Последният запис по полето е актуалният.
        fields[f.nameCode] = f.htmlData;
      }
    }
  }
  const has = (code) => fields[code] && !/Заличено обстоятелство/.test(text(fields[code]));
  const managers = has('CR_F_7_L') ? people(fields.CR_F_7_L) : has('CR_F_10_L') ? people(fields.CR_F_10_L) : [];
  const owners = has('CR_F_23_L') ? people(fields.CR_F_23_L) : [];
  const capital = has('CR_F_31_L') ? text(fields.CR_F_31_L).split('\n')[0] : '';
  return {
    eik: deed.uic,
    name: quotes(deed.fullName || deed.companyName),
    shortName: quotes(deed.companyName),
    legalForm: has('CR_F_3_L') ? text(fields.CR_F_3_L) : '',
    nameLatin: has('CR_F_4_L') ? text(fields.CR_F_4_L) : '',
    ...parseAddress(fields.CR_F_5_L),
    activity: has('CR_F_6_L') ? text(fields.CR_F_6_L).replace(/\n/g, ' ').slice(0, 500) : '',
    managers,
    mol: managers[0] || (owners[0] && !/ООД|АД|Идентификация/.test(owners[0]) ? owners[0] : ''),
    representation: has('CR_F_11_L') ? text(fields.CR_F_11_L).replace(/\n/g, ' ') : '',
    owners,
    capital,
    source: 'Търговски регистър и регистър на ЮЛНЦ (Агенция по вписванията)',
    sourceUrl: `${AV_REPORT_URL}${deed.uic}`,
  };
}

const sofiaDayEnd = (nowIso) => `${new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Sofia' }).format(new Date(nowIso))}T21:59:59.999Z`;

export async function fetchDeed(fetchImpl, eik, nowIso, { retryDelayMs = 1500 } = {}) {
  const url = `${AV_DEED_URL}${eik}?entryDate=${encodeURIComponent(sofiaDayEnd(nowIso))}&loadFieldsFromAllLegalForms=false`;
  const headers = { accept: 'application/json', 'accept-language': 'bg', 'user-agent': 'Mozilla/5.0 (compatible; BulAdminCloud/1.0)' };
  let res = await fetchImpl(url, { headers });
  // Регистърът ограничава броя справки от един адрес за кратко време (429): един повторен опит след пауза.
  if (res.status === 429) {
    await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    res = await fetchImpl(url, { headers });
  }
  if (!res.ok) throw Object.assign(new Error(`Търговският регистър отговори с грешка ${res.status}.`), { status: res.status });
  const body = await res.text();
  return body.trim() ? parseDeed(JSON.parse(body)) : null;
}

// Регистрация по ДДС според VIES. null, ако услугата не отговаря (тогава не се попълва нищо).
export async function fetchVat(fetchImpl, eik) {
  try {
    const res = await fetchImpl(`${VIES_URL}${eik}`, { headers: { accept: 'application/json' } });
    if (!res.ok) return null;
    const data = await res.json();
    if (data.userError && !['VALID', 'INVALID'].includes(data.userError)) return null;
    return { valid: !!data.isValid, vatNumber: data.isValid ? `BG${eik}` : '', name: data.name && data.name !== '---' ? data.name : '', address: data.address && data.address !== '---' ? data.address.trim() : '' };
  } catch {
    return null;
  }
}

export const isEik = (s) => /^\d{9}(\d{4})?$/.test(String(s || ''));

export async function lookupCompany(fetchImpl, eik, nowIso, options) {
  const [deed, vat] = await Promise.all([fetchDeed(fetchImpl, eik, nowIso, options), fetchVat(fetchImpl, eik)]);
  if (!deed && !vat?.valid) return null;
  const base = deed || { eik, name: vat.name, source: 'VIES', sourceUrl: '', managers: [], owners: [] };
  return {
    ...base,
    vat: vat ? { checked: true, registered: vat.valid, vatNumber: vat.vatNumber } : { checked: false, registered: false, vatNumber: '' },
    vatAddress: vat?.address || '',
  };
}

// --- Проверка на ДДС регистрации в ЕС ---
// VIES (REST): дали ДДС номерът е валиден в държавата членка, с име и адрес, ако държавата ги дава.
// SME (SOAP, официалната услуга на ЕК по WSDL): номерата „…EX“ по режима за малки предприятия (чл. 284
// от Директива 2006/112/ЕО) — в коя държава е установено предприятието и в кои е освободено.
export const EU_STATES = ['AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'EL', 'ES', 'FI', 'FR', 'HR', 'HU', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK'];
export const VIES_REST = 'https://ec.europa.eu/taxation_customs/vies/rest-api/ms/';
export const SME_SOAP = 'https://ec.europa.eu/taxation_customs/sme-verification/services/smeVerificationService';
export const SME_PORTAL = 'https://ec.europa.eu/taxation_customs/sme-verification/#/sme-verification';
export const VIES_PORTAL = 'https://ec.europa.eu/taxation_customs/vies/#/vat-validation';

// „DE 123 456 789“ → { country: 'DE', number: '123456789', full: 'DE123456789', sme: false }. Гърция е EL (не GR).
export function splitVat(value) {
  const s = String(value || '').replace(/[\s.\-/]/g, '').toUpperCase().replace(/^GR/, 'EL');
  const m = s.match(/^([A-Z]{2})([0-9A-Z+*]{2,14})$/);
  if (!m || !EU_STATES.includes(m[1])) return null;
  return { country: m[1], number: m[2], full: `${m[1]}${m[2]}`, sme: /EX$/.test(m[2]) };
}

export async function checkVies(fetchImpl, vat) {
  const v = splitVat(vat);
  if (!v) return { checked: false, error: 'Номерът не започва с код на държава от ЕС (напр. BG, DE, RO).' };
  try {
    const res = await fetchImpl(`${VIES_REST}${v.country}/vat/${encodeURIComponent(v.number)}`, { headers: { accept: 'application/json' } });
    if (!res.ok) return { checked: false, number: v.full, error: `VIES отговори с ${res.status}` };
    const d = await res.json();
    if (d.userError && !['VALID', 'INVALID'].includes(d.userError)) return { checked: false, number: v.full, error: `VIES: ${d.userError === 'MS_UNAVAILABLE' ? 'услугата на държавата не е достъпна в момента' : d.userError}` };
    const clean = (x) => (x && x !== '---' ? String(x).replace(/\s+/g, ' ').trim() : '');
    return { checked: true, valid: !!d.isValid, number: v.full, name: clean(d.name), address: clean(d.address), at: d.requestDate || '' };
  } catch (err) {
    return { checked: false, number: v.full, error: `VIES не отговаря (${err.message})` };
  }
}

const xmlEsc = (s) => String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
const xmlTag = (xml, tag) => (xml.match(new RegExp(`<(?:\\w+:)?${tag}>([^<]*)</(?:\\w+:)?${tag}>`)) || [])[1] || '';

export async function checkSme(fetchImpl, value, memberStates) {
  const v = splitVat(value);
  if (!v || !v.sme) return { checked: false, error: 'Номерът по режима за малки предприятия завършва на „EX“ (напр. BG123456789EX).' };
  const states = (memberStates?.length ? memberStates : EU_STATES.filter((c) => c !== v.country)).slice(0, 30);
  const body = `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:typ="urn:ec.europa.eu:taxud:sow:services:smeVerification:types"><soapenv:Body><typ:SmeRequest><typ:number>${xmlEsc(v.full)}</typ:number><typ:msOfExemption>${states.map((c) => `<typ:msCode>${c}</typ:msCode>`).join('')}</typ:msOfExemption></typ:SmeRequest></soapenv:Body></soapenv:Envelope>`;
  try {
    const res = await fetchImpl(SME_SOAP, { method: 'POST', headers: { 'content-type': 'text/xml; charset=utf-8', SOAPAction: '""' }, body });
    const xml = await res.text();
    const fault = (xml.match(/<faultstring>([^<]*)</) || [])[1];
    if (fault) {
      if (/SOW-ERR-2800/.test(fault)) return { checked: true, valid: false, number: v.full, error: 'Номерът не е във формата по режима за малки предприятия.' };
      if (/SOW-ERR-2600/.test(fault)) return { checked: true, valid: false, number: v.full };
      return { checked: false, number: v.full, error: `Услугата на ЕК: ${fault.replace(/^.*SOAPFaultException:\s*/, '').slice(0, 160)}` };
    }
    const exemptions = [...xml.matchAll(/<(?:\w+:)?memberState>([\s\S]*?)<\/(?:\w+:)?memberState>/g)].map((m) => ({
      country: xmlTag(m[1], 'msCode'), name: xmlTag(m[1], 'name'), granted: xmlTag(m[1], 'exemptionGranted') === 'true',
    }));
    const name = xmlTag(xml, 'nameContent') || [xmlTag(xml, 'firstName'), xmlTag(xml, 'lastName')].filter(Boolean).join(' ');
    return {
      checked: true, valid: xmlTag(xml, 'valid') === 'true', number: v.full, established: xmlTag(xml, 'msOfEstablishment'),
      name, address: xmlTag(xml, 'addressContent'), exemptIn: exemptions.filter((e) => e.granted).map((e) => e.country), at: xmlTag(xml, 'requestDate'),
    };
  } catch (err) {
    return { checked: false, number: v.full, error: `Услугата на ЕК не отговаря (${err.message})` };
  }
}

// Проверка на ДДС номер: VIES за обикновените, SME за „EX“.
export async function checkVatNumber(fetchImpl, value, nowIso) {
  const v = splitVat(value);
  if (!v) return { number: String(value || ''), kind: '', checkedAt: nowIso, vies: { checked: false, error: 'Номерът не започва с код на държава от ЕС.' } };
  return v.sme
    ? { number: v.full, kind: 'sme', checkedAt: nowIso, sme: await checkSme(fetchImpl, v.full) }
    : { number: v.full, kind: 'vies', checkedAt: nowIso, vies: await checkVies(fetchImpl, v.full) };
}
