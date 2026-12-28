// Публичното API на НАП за раздел „Декларации“ (public-api.nra.bg, OpenAPI „Публичен приложно-програмен
// интерфейс (API) за услуги в раздел Декларации“ v1). Ключът е на фирмата и се въвежда в портала;
// файловете се подписват с КЕП на подаващия (PKCS#7 detached), а сертификатът му отива в userSignatureBase64.
// Чисти функции: заявката към НАП се прави от app.js.

export const NAP_ENVS = {
  test: { label: 'Тестова среда', base: 'https://public-api.nra.bg/declaration/api-declarations-test' },
  prod: { label: 'Реална среда', base: 'https://public-api.nra.bg/declaration/api-declarations' },
};

const XML = 'xml';
const TXT = 'txt';

// Услугите, които API-то приема (serviceDocumentType), и файловете към всяка (fileDocumentType).
export const NAP_SERVICES = {
  DEC_1_6: {
    label: 'Декларации обр. 1 и обр. 6 (осигурителни данни)',
    period: true,
    files: [
      { docType: 'DEC_1', type: TXT, label: 'Декларация обр. 1', required: true, records: true },
      { docType: 'DEC_6', type: TXT, label: 'Декларация обр. 6', records: true },
    ],
  },
  DEC_ETZ62: {
    label: 'ЕТЗ: сключване, изменение и прекратяване на трудов договор (чл. 62 КТ)',
    files: [{ docType: 'DEC_ETZ62', type: XML, label: 'Файл с ЕТЗ (XML)', required: true }],
  },
  DEC_ETZ123: {
    label: 'ЕТЗ: промяна на работодател (чл. 123, ал. 1 или чл. 123а КТ)',
    files: [{ docType: 'DEC_ETZ123', type: XML, label: 'Файл с ЕТЗ (XML)', required: true }],
  },
  DEC_HIGH_FISC_RISK: {
    label: 'Стоки с висок фискален риск (УНП)',
    files: [{ docType: 'DEC_FISC_RISK', type: XML, label: 'Файл с данните (XML)', required: true }],
    kinds: {
      DEC_FISC_RISK_BG_BG: 'Превоз в България',
      DEC_FISC_RISK_EU_BG: 'От друга държава от ЕС към България',
      DEC_FISC_RISK_BG_EU: 'От България към друга държава от ЕС',
      DEC_FISC_RISK_IMPORT: 'Внос от трета страна',
      DEC_FISC_RISK_CONFIRM: 'Потвърждаване на получаване/изпращане',
      DEC_FISC_RISK_ANNUL: 'Анулиране на УНП (неосъществен превоз)',
    },
  },
};

export const PIN_TYPES = ['IND_EGN', 'IND_LNCH', 'IND_SLNO', 'IND_BULSTAT', 'BUS_BULSTAT'];
export const MAX_NAP_FILE = 4 * 1024 * 1024;

const ERRORS = {
  MISSING_JWT_HEADER: 'Липсва API ключ.',
  MISSING_AUTH_HEADER: 'Липсва API ключ.',
  MALFORMED_TOKEN: 'API ключът е невалиден. Проверете дали е копиран целият.',
  AUTH_TYPE_MISMATCH: 'API ключът не е за тази среда (тестова/реална).',
  CLIENT_INACTIVE: 'API ключът е неактивен или е отменен в портала на НАП.',
  API_ACCESS_DENIED: 'НАП отказа достъпа с този API ключ.',
  API_UNRECOGNIZED_CERTIFICATE_OR_USER: 'НАП не разпозна потребителя или сертификата.',
  API_ACCESS_TAXPAYER_DENIED: 'Подписващият няма права да подава данни за това задължено лице (проверете упълномощаването в НАП).',
  API_ACCESS_TAXPAYER_SERVICE_DENIED: 'Подписващият няма права за тази услуга на задълженото лице.',
  API_ACCESS_TAXPAYER_DOCUMENT_DENIED: 'Нямате достъп до този документ.',
  API_DOCUMENT_SIGNATURE_MISMATCH: 'Подписът на файла не съответства на сертификата.',
  API_DOCUMENT_RESULT_NOT_FOUND: 'Резултатът още не е готов. Проверете отново след малко.',
  API_DOCUMENT_NOT_FOUND: 'Няма такъв документ.',
  API_TAXPAYER_NOT_FOUND: 'Задълженото лице не е намерено в НАП.',
  API_DUPLICATED_FILE: 'Този файл вече е подаден.',
  API_IDENTICAL_FILES_ATTACHED: 'Приложени са еднакви файлове.',
  API_FILE_FORMAT_ERROR: 'Файлът не е в изисквания формат.',
  API_XML_VALIDATION_ERROR: 'XML файлът не отговаря на схемата на НАП.',
  API_INVALID_NUM_RECORDS: 'Броят записи не съответства на файла.',
  API_INTERNAL_ERROR: 'Вътрешна грешка в системата на НАП. Опитайте по-късно.',
};

/** Съобщение за грешка от НАП: нашият превод по кода, после текста им; без вътрешни подробности. */
export function napErrorMessage(status, body) {
  const code = body?.errorCode || '';
  const theirs = String(body?.i18nMessage || body?.reason || '').slice(0, 300);
  const ours = ERRORS[code];
  if (status === 429) return 'НАП ограничи броя заявки. Опитайте след минута.';
  const text = ours || theirs || `НАП върна грешка ${status}.`;
  return code && !ours ? `${text} (${code})` : text;
}

/** ЕГН/ЛНЧ на подписващия от сертификата (ETSI EN 319 412-1: PNOBG-…, PI:BG-…). */
export function userPinOf(identifier) {
  const id = String(identifier || '').trim();
  let m = id.match(/^PNOBG-(\d{10})$/);
  if (m) return { pin: m[1], type: 'IND_EGN' };
  m = id.match(/^(?:PI:BG|IDCBG|LNCBG)-(\d{10})$/);
  if (m) return { pin: m[1], type: 'IND_LNCH' };
  return null;
}

/** Вид на идентификатора на задълженото лице: 9 или 13 цифри — ЕИК; 10 — ЕГН. */
export const taxpayerTypeOf = (pin) => (/^\d{10}$/.test(pin) ? 'IND_EGN' : 'BUS_BULSTAT');

/** Брой записи (непразни редове) в TXT файл обр. 1/6. */
export function countRecords(bytes) {
  const text = new TextDecoder('latin1').decode(bytes);
  return text.split(/\r?\n/).filter((line) => line.trim()).length;
}

const MONTH = /^(0[1-9]|1[0-2])$/;

/**
 * Проверява заявката от портала. Връща { service, files, period } или хвърля Error със .fields.
 * files: [{ name, docType, bytes }] (байтовете вече декодирани).
 */
export function checkSubmission(input) {
  const fields = {};
  const service = NAP_SERVICES[input.service];
  if (!service) fields.service = 'Изберете вид документ.';
  const files = Array.isArray(input.files) ? input.files : [];
  const out = [];
  if (service) {
    for (const spec of service.files) {
      const given = files.filter((f) => (spec.docType === 'DEC_FISC_RISK' ? String(f.docType).startsWith('DEC_FISC_RISK_') : f.docType === spec.docType));
      if (given.length > 1) fields[spec.docType] = 'Само един файл от този вид.';
      if (!given.length) {
        if (spec.required) fields[spec.docType] = 'Изберете файл.';
        continue;
      }
      const f = given[0];
      if (spec.docType === 'DEC_FISC_RISK' && !service.kinds[f.docType]) { fields[spec.docType] = 'Изберете вид на уведомлението.'; continue; }
      if (!f.bytes?.length) { fields[spec.docType] = 'Файлът е празен.'; continue; }
      if (f.bytes.length > MAX_NAP_FILE) { fields[spec.docType] = 'Файлът е по-голям от 4 MB.'; continue; }
      const ext = String(f.name || '').split('.').pop().toLowerCase();
      if (ext !== spec.type) { fields[spec.docType] = `Файлът трябва да е .${spec.type}.`; continue; }
      if (spec.type === XML && !/^\s*(?:\uFEFF)?<\?xml|^\s*</.test(new TextDecoder().decode(f.bytes.subarray(0, 200)))) {
        fields[spec.docType] = 'Файлът не е XML.';
        continue;
      }
      out.push({
        fileName: String(f.name).replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 120),
        fileType: spec.type,
        fileDocumentType: f.docType,
        bytes: f.bytes,
        ...(spec.records ? { numRecords: countRecords(f.bytes) } : {}),
      });
    }
    if (files.length > out.length && !Object.keys(fields).length) fields.files = 'Има излишни файлове.';
  }
  const period = {};
  if (service?.period) {
    if (!MONTH.test(input.taxPeriodFrom || '')) fields.taxPeriodFrom = 'Изберете месец.';
    if (!MONTH.test(input.taxPeriodTo || '')) fields.taxPeriodTo = 'Изберете месец.';
    if (!/^20\d{2}$/.test(String(input.year || ''))) fields.year = 'Въведете година.';
    if (input.taxPeriodFrom > input.taxPeriodTo) fields.taxPeriodTo = 'Краят е преди началото.';
    if (![0, 1, '0', '1'].includes(input.insuranceFund)) fields.insuranceFund = 'Изберете.';
    Object.assign(period, {
      taxPeriodFrom: input.taxPeriodFrom, taxPeriodTo: input.taxPeriodTo, year: String(input.year), insuranceFund: Number(input.insuranceFund),
    });
  }
  if (Object.keys(fields).length) throw Object.assign(new Error('Проверете маркираните полета.'), { fields });
  return { service: input.service, files: out, period };
}

/** Тялото на заявката за подаване (ApiDeclarationsSubmitInputDto). */
export function submitBody({ taxpayer, user, certB64, service, period, files }) {
  return {
    taxpayerPin: taxpayer.pin,
    taxpayerPinType: taxpayer.type,
    userPin: user.pin,
    userPinType: user.type,
    serviceDocumentType: service,
    userSignatureBase64: certB64,
    ...period,
    files: files.map((f) => ({
      fileName: f.fileName,
      fileType: f.fileType,
      fileSize: f.bytes.length,
      fileContentBase64: f.contentBase64,
      base64EncodedPkcs7: f.pkcs7Base64,
      fileDocumentType: f.fileDocumentType,
      ...(f.numRecords != null ? { numRecords: f.numRecords } : {}),
    })),
  };
}

/** Тялото на справката за резултат (ApiDeclarationsResultInputDto). */
export function resultBody({ taxpayer, user, certB64, documentId, entryNumber, entryDate }) {
  return {
    taxpayerPin: taxpayer.pin,
    taxpayerPinType: taxpayer.type,
    userPin: user.pin,
    userPinType: user.type,
    userSignatureBase64: certB64,
    // НАП търси или по ID на документа, или по входящ номер + дата — не по двете заедно.
    ...(documentId ? { documentId: Number(documentId) } : { entryNumber, entryDate }),
  };
}

const utf8 = (b64) => {
  if (!b64) return '';
  const bytes = Uint8Array.from(atob(String(b64).replace(/\s/g, '')), (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
};

/** Резултатът от НАП в четим вид: HTML (за показване в изолиран прозорец) и кратък текст за списъка. */
export function decodeResult(body) {
  const html = utf8(body.base64FullHtmlResultInfo) || utf8(body.base64HtmlResult);
  const raw = utf8(body.base64Result);
  const text = (html || raw)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return {
    entryNumber: body.entryNumber || '',
    entryDate: body.entryDate || '',
    taxPeriodFrom: body.taxPeriodFrom || '',
    taxPeriodTo: body.taxPeriodTo || '',
    html,
    raw,
    summary: text.slice(0, 240),
  };
}

/** Маскиран ключ за показване: само последните 4 знака. */
export const maskKey = (key) => (key ? `••••${String(key).slice(-4)}` : '');

/** Почиства въведения ключ: без „Bearer “, без интервали. */
export function cleanKey(value) {
  const key = String(value || '').trim().replace(/^Bearer\s+/i, '').replace(/\s+/g, '');
  if (!key) return '';
  if (key.length < 16 || key.length > 4000 || !/^[\x21-\x7e]+$/.test(key)) {
    throw Object.assign(new Error('API ключът изглежда невалиден.'), { fields: { key: 'Поставете целия ключ от портала на НАП.' } });
  }
  return key;
}
