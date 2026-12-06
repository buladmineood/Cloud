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
