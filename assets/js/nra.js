// Подаване към НАП през публичното API (раздел „Декларации“): настройки на ключа, подаване с КЕП,
// списък на подадените и справка за резултата. Ключът е само на сървъра; тук се вижда маскиран.
import { api, confirmDialog, formatDate, formatTime, h, icon, selectField, showError, showFieldErrors, toast } from './core.js?v=88f16f250f';
import { pickCertificate, reportView, signNapFiles } from './kep.js?v=88f16f250f';

export const NAP_ENV_LABELS = { test: 'Тестова среда', prod: 'Реална среда' };

// Същите услуги като в worker/src/nap-api.js (документацията на НАП, serviceDocumentType / fileDocumentType).
const SERVICES = {
  DEC_1_6: {
    label: 'Декларации обр. 1 и обр. 6',
    hint: 'TXT файловете от програмата за заплати. Обр. 6 е по желание: ако подавате само обр. 1, оставете го празно.',
    period: true,
    files: [
      { docType: 'DEC_1', accept: '.txt', label: 'Декларация обр. 1 (.txt)', required: true },
      { docType: 'DEC_6', accept: '.txt', label: 'Декларация обр. 6 (.txt, по желание)' },
    ],
  },
  DEC_ETZ62: {
    label: 'ЕТЗ по чл. 62 КТ (трудови договори)',
    hint: 'XML файл с електронните трудови записи за сключване, изменение и прекратяване.',
    files: [{ docType: 'DEC_ETZ62', accept: '.xml', label: 'Файл с ЕТЗ (.xml)', required: true }],
  },
  DEC_ETZ123: {
    label: 'ЕТЗ по чл. 123 / 123а КТ (смяна на работодател)',
    hint: 'XML файл с електронните трудови записи.',
    files: [{ docType: 'DEC_ETZ123', accept: '.xml', label: 'Файл с ЕТЗ (.xml)', required: true }],
  },
  DEC_HIGH_FISC_RISK: {
    label: 'Стоки с висок фискален риск (УНП)',
    hint: 'XML файл по Наредба Н-5 от 29.09.2023 г.',
    files: [{ docType: 'DEC_FISC_RISK', accept: '.xml', label: 'Файл с данните (.xml)', required: true }],
    kinds: [
      ['DEC_FISC_RISK_BG_BG', 'Превоз в България'],
      ['DEC_FISC_RISK_EU_BG', 'От друга държава от ЕС към България'],
      ['DEC_FISC_RISK_BG_EU', 'От България към друга държава от ЕС'],
      ['DEC_FISC_RISK_IMPORT', 'Внос от трета страна'],
      ['DEC_FISC_RISK_CONFIRM', 'Потвърждаване на получаване/изпращане'],
      ['DEC_FISC_RISK_ANNUL', 'Анулиране на УНП'],
    ],
  },
};
const MONTHS = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'));
const PIN_TYPES = [['', 'Автоматично (ЕИК / ЕГН)'], ['BUS_BULSTAT', 'ЕИК на юридическо лице'], ['IND_BULSTAT', 'ЕИК по БУЛСТАТ на физическо лице'], ['IND_EGN', 'ЕГН'], ['IND_LNCH', 'ЛНЧ'], ['IND_SLNO', 'Служебен номер']];

const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const envPill = (env) => h('span', { class: 'pill', 'data-napenv': env }, NAP_ENV_LABELS[env] || env);

// Резултатът от НАП е HTML: показва се само текстът и таблиците, без атрибути, стилове и скриптове.
const SAFE = new Set(['TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH', 'P', 'BR', 'B', 'STRONG', 'I', 'EM', 'UL', 'OL', 'LI', 'DIV', 'SPAN', 'H1', 'H2', 'H3', 'H4']);
function safeHtml(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const walk = (node) => [...node.childNodes].flatMap((n) => {
    if (n.nodeType === Node.TEXT_NODE) return [document.createTextNode(n.textContent)];
    if (n.nodeType !== Node.ELEMENT_NODE || ['SCRIPT', 'STYLE', 'TEMPLATE', 'IFRAME', 'OBJECT'].includes(n.tagName)) return [];
    if (!SAFE.has(n.tagName)) return walk(n);
    const el = document.createElement(n.tagName.toLowerCase());
    el.append(...walk(n));
    return [el];
  });
  return h('div', { class: 'nap-result' }, walk(doc.body));
}

function resultDialog(result) {
  const dialog = h('dialog', { class: 'dialog dialog--wide', 'aria-labelledby': 'nap-result-title' },
    h('div', { class: 'form' },
      h('h2', { id: 'nap-result-title' }, 'Резултат от НАП'),
      h('p', { class: 'small muted' }, [result.entryNumber && `Вх. № ${result.entryNumber}`, result.entryDate && `от ${formatDate(result.entryDate)}`, NAP_ENV_LABELS[result.env]].filter(Boolean).join(' · ')),
      result.html ? safeHtml(result.html) : h('pre', { class: 'nap-raw' }, result.raw || result.summary || 'НАП не върна текст.'),
      h('div', { class: 'row dialog__actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { dialog.close(); dialog.remove(); } }, 'Затворете'))));
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

function settingsCard(data, admin, refresh) {
  const nap = data.nap || { env: 'test', test: '', prod: '' };
  const alert = h('div', { 'aria-live': 'polite' });
  const keyRow = (name) => h('div', { class: 'field full' },
    h('label', { for: `f-${name}Key` }, `API ключ — ${NAP_ENV_LABELS[name].toLowerCase()}`, h('span', { class: 'field__hint' }, nap[name] ? ` (въведен: ${nap[name]})` : ' (не е въведен)')),
    h('input', { id: `f-${name}Key`, name: `${name}Key`, type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: nap[name] ? 'оставете празно, за да не се променя' : 'поставете ключа от портала на НАП' }),
    nap[name] && h('label', { class: 'check small' }, h('input', { type: 'checkbox', name: `${name}Clear`, value: '1' }), ' Премахнете този ключ'));
  if (!admin) {
    return h('section', { class: 'card stack' }, h('h2', {}, 'Връзка с НАП'),
      h('p', {}, 'Среда: ', envPill(nap.env), ' · ключ: ', nap[nap.env] ? 'въведен' : 'не е въведен (въвежда се от администратор)'));
  }
  const form = h('form', { class: 'form card', novalidate: true },
    h('h2', {}, 'API ключ на НАП'),
    h('p', { class: 'small muted' }, 'Ключът се издава в портала на НАП (Профил → API ключове). За тестовата и за реалната среда ключовете са различни. Пази се шифрован на сървъра и не се показва повече.'),
    h('div', { class: 'form__grid' },
      selectField({ name: 'env', label: 'Подаване в', options: Object.entries(NAP_ENV_LABELS), value: nap.env, wrapClass: 'full' }),
      keyRow('test'), keyRow('prod')),
    alert,
    h('div', {}, h('button', { class: 'btn', type: 'submit' }, 'Запазете')));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const fd = new FormData(form);
    const body = { env: fd.get('env') };
    for (const name of ['test', 'prod']) {
      if (fd.get(`${name}Clear`)) body[`${name}Clear`] = true;
      else if (fd.get(`${name}Key`)) body[`${name}Key`] = fd.get(`${name}Key`);
    }
    if (body.env === 'prod' && nap.env !== 'prod' && !(await confirmDialog({ title: 'Реална среда', text: 'Подаванията ще са истински и ще се приемат от НАП. Продължавате ли?', confirmLabel: 'Да, реална среда' }))) return;
    try {
      data.nap = await api('/org/nap', { method: 'PUT', body });
      toast('Настройките за НАП са запазени.');
      refresh();
    } catch (err) {
      showError(alert, err.message);
      showFieldErrors(form, Object.fromEntries(Object.entries(err.fields || {}).map(([k, v]) => [k === 'key' ? 'testKey' : k, v])));
    }
  });
  return form;
}

function submitCard(data, refresh) {
  const env = data.nap?.env || 'test';
  const alert = h('div', { 'aria-live': 'polite' });
  const dynamic = h('div', { class: 'form__grid' });
  const now = new Date();
  const prevMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const render = (service) => {
    const s = SERVICES[service];
    dynamic.replaceChildren(...[
      h('p', { class: 'small muted full' }, s.hint),
      s.period && selectField({ name: 'taxPeriodFrom', label: 'От месец', options: MONTHS, value: String(prevMonth.getMonth() + 1).padStart(2, '0') }),
      s.period && selectField({ name: 'taxPeriodTo', label: 'До месец', options: MONTHS, value: String(prevMonth.getMonth() + 1).padStart(2, '0') }),
      s.period && h('div', { class: 'field' }, h('label', { for: 'f-year' }, 'Година'), h('input', { id: 'f-year', name: 'year', type: 'text', inputmode: 'numeric', value: String(prevMonth.getFullYear()), maxlength: 4 })),
      s.period && selectField({ name: 'insuranceFund', label: 'Подава се от осигурителна каса', options: [['0', 'Не'], ['1', 'Да']], value: '0' }),
      s.kinds && selectField({ name: 'fiscKind', label: 'Вид', options: s.kinds, wrapClass: 'full' }),
      s.files.map((f) => h('div', { class: 'field full' },
        h('label', { for: `f-${f.docType}` }, f.label),
        h('input', { id: `f-${f.docType}`, name: f.docType, type: 'file', accept: f.accept, required: !!f.required })))].flat().filter(Boolean));
  };
  const serviceSelect = selectField({ name: 'service', label: 'Какво подавате', options: Object.entries(SERVICES).map(([k, v]) => [k, v.label]), wrapClass: 'full' });
  const form = h('form', { class: 'form card', novalidate: true },
    h('h2', {}, 'Ново подаване'),
    h('p', { class: 'small' }, 'Подава се в: ', envPill(env), env === 'test' ? ' — данните не се приемат реално.' : ' — подаването е истинско.'),
    h('div', { class: 'form__grid' }, serviceSelect),
    dynamic,
    h('details', { class: 'small' }, h('summary', {}, 'Подавате за друго лице (напр. като счетоводител)?'),
      h('div', { class: 'form__grid' },
        h('div', { class: 'field' }, h('label', { for: 'f-taxpayerPin' }, 'ЕИК / ЕГН на задълженото лице'), h('input', { id: 'f-taxpayerPin', name: 'taxpayerPin', type: 'text', inputmode: 'numeric', maxlength: 13, placeholder: data.company?.eik || '' })),
        selectField({ name: 'taxpayerPinType', label: 'Вид', options: PIN_TYPES })),
      h('p', { class: 'muted' }, 'По подразбиране е фирмата (ЕИК от настройките). Подписващият трябва да е упълномощен в НАП за задълженото лице.')),
    h('p', { class: 'small muted' }, 'Файловете се подписват с вашия КЕП през B-Trust BISS (ПИН се въвежда веднъж) и се изпращат към НАП. Пазят се само имената им, входящият номер и резултатът.'),
    alert,
    h('div', {}, h('button', { class: 'btn', type: 'submit' }, icon('send', 16), 'Подпишете с КЕП и подайте')));
  serviceSelect.querySelector('select').addEventListener('change', (e) => render(e.target.value));
  render('DEC_1_6');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    alert.replaceChildren();
    const button = form.querySelector('button[type=submit]');
    const fd = new FormData(form);
    const service = fd.get('service');
    const s = SERVICES[service];
    const files = [];
    const errors = {};
    for (const spec of s.files) {
      const file = form.elements[spec.docType]?.files?.[0];
      if (!file) { if (spec.required) errors[spec.docType] = 'Изберете файл.'; continue; }
      if (file.size > 4 * 1024 * 1024) { errors[spec.docType] = 'Файлът е по-голям от 4 MB.'; continue; }
      files.push({ name: file.name, docType: spec.docType === 'DEC_FISC_RISK' ? fd.get('fiscKind') : spec.docType, bytes: new Uint8Array(await file.arrayBuffer()) });
    }
    if (Object.keys(errors).length) return showFieldErrors(form, errors);
    if (env === 'prod' && !(await confirmDialog({ title: 'Подаване към НАП', text: `${s.label}: файловете ще бъдат подадени в реалната среда на НАП.`, confirmLabel: 'Подайте' }))) return;
    button.disabled = true;
    try {
      const signed = await signNapFiles(files.map((f) => f.bytes));
      if (!signed) return;
      const record = await api('/nap/submit', {
        method: 'POST',
        body: {
          token: signed.token, contents: signed.contents, signatures: signed.signatures, chain: signed.chain, env, service,
          files: files.map((f) => ({ name: f.name, docType: f.docType, content: b64(f.bytes) })),
          ...(s.period ? { taxPeriodFrom: fd.get('taxPeriodFrom'), taxPeriodTo: fd.get('taxPeriodTo'), year: fd.get('year'), insuranceFund: fd.get('insuranceFund') } : {}),
          taxpayerPin: fd.get('taxpayerPin') || '', taxpayerPinType: fd.get('taxpayerPinType') || '',
        },
      });
      data.napSubmissions = [record, ...(data.napSubmissions || [])];
      toast(`Подадено. Входящ № ${record.entryNumber || '—'}. Проверете резултата след малко.`);
      refresh();
    } catch (err) {
      showError(alert, err.message);
      if (err.fields?.report) alert.append(reportView(err.fields.report));
      if (err.fields) showFieldErrors(form, err.fields);
    } finally {
      button.disabled = false;
    }
  });
  return form;
}

function listCard(data, refresh) {
  const rows = [...(data.napSubmissions || [])].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const check = (r) => async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const result = await api('/nap/result', { method: 'POST', body: { id: r.id } });
      r.resultSummary = result.summary;
      r.resultCheckedAt = new Date().toISOString();
      resultDialog(result);
      refresh();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      button.disabled = false;
    }
  };
  return h('section', { class: 'card stack' },
    h('h2', {}, 'Подадени'),
    rows.length ? h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, ['Подадено', 'Вид', 'Среда', 'Период', 'Вх. №', 'Подписал', 'Резултат', ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, rows.map((r) => h('tr', {},
        h('td', { 'data-label': 'Подадено' }, formatTime(r.createdAt)),
        h('td', { 'data-label': 'Вид' }, SERVICES[r.service]?.label || r.service, h('div', { class: 'small muted' }, (r.fileNames || []).map((f) => f.name).join(', '))),
        h('td', { 'data-label': 'Среда' }, envPill(r.napEnv)),
        h('td', { 'data-label': 'Период' }, r.period || '—'),
        h('td', { 'data-label': 'Вх. №' }, r.entryNumber || '—', r.entryDate && h('div', { class: 'small muted' }, formatDate(r.entryDate))),
        h('td', { 'data-label': 'Подписал' }, r.signerName || '—'),
        h('td', { 'data-label': 'Резултат', class: 'small' }, r.resultSummary || h('span', { class: 'muted' }, 'не е проверен')),
        h('td', {}, h('button', { class: 'btn btn--ghost btn--small', type: 'button', onclick: check(r) }, 'Резултат'))))))) : h('p', { class: 'small muted' }, 'Още няма подадени документи.'));
}

function manualCard(data) {
  const env = data.nap?.env || 'test';
  const alert = h('div', { 'aria-live': 'polite' });
  const form = h('form', { class: 'form card', novalidate: true },
    h('h2', {}, 'Справка за резултат'),
    h('p', { class: 'small muted' }, 'За документ, подаден по друг начин или от друга програма: по ID на документа или по входящ номер и дата. Нужен е КЕП на лице с права за задълженото лице (без ПИН).'),
    env === 'test' && h('p', { class: 'notice small' }, 'Тестовата среда връща примерни резултати: ID 1–3 (обр. 1 и 6), 301–307 (фискален риск), 501 (ЕТЗ по чл. 62), 601 (ЕТЗ по чл. 123).'),
    h('div', { class: 'form__grid' },
      h('div', { class: 'field' }, h('label', { for: 'f-documentId' }, 'ID на документа'), h('input', { id: 'f-documentId', name: 'documentId', type: 'text', inputmode: 'numeric', maxlength: 18 })),
      h('div', { class: 'field' }, h('label', { for: 'f-entryNumber' }, 'Входящ номер'), h('input', { id: 'f-entryNumber', name: 'entryNumber', type: 'text', maxlength: 60 })),
      h('div', { class: 'field' }, h('label', { for: 'f-entryDate' }, 'Дата на входиране'), h('input', { id: 'f-entryDate', name: 'entryDate', type: 'date' })),
      h('div', { class: 'field' }, h('label', { for: 'f-mPin' }, 'ЕИК / ЕГН на задълженото лице'), h('input', { id: 'f-mPin', name: 'taxpayerPin', type: 'text', inputmode: 'numeric', maxlength: 13, placeholder: data.company?.eik || '' }))),
    alert,
    h('div', {}, h('button', { class: 'btn btn--ghost', type: 'submit' }, icon('search', 16), 'Проверете')));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    alert.replaceChildren();
    const fd = new FormData(form);
    if (!fd.get('documentId') && !(fd.get('entryNumber') && fd.get('entryDate'))) {
      return showFieldErrors(form, { documentId: 'Въведете ID или входящ номер и дата.' });
    }
    const button = form.querySelector('button[type=submit]');
    button.disabled = true;
    try {
      const chain = await pickCertificate();
      const result = await api('/nap/result', {
        method: 'POST',
        body: { chain, env, documentId: fd.get('documentId'), entryNumber: fd.get('entryNumber'), entryDate: fd.get('entryDate'), taxpayerPin: fd.get('taxpayerPin') || '' },
      });
      resultDialog(result);
    } catch (err) {
      showError(alert, err.message);
    } finally {
      button.disabled = false;
    }
  });
  return form;
}

/** Страницата „Подаване към НАП“. */
export function napView(data, { admin, canEdit, refresh }) {
  return [
    h('p', { class: 'notice small' }, 'Публичното API на НАП приема декларации обр. 1 и 6, електронни трудови записи (ЕТЗ) и данни за стоки с висок фискален риск. Справка-декларацията и дневниците по ЗДДС API-то не приема: файловете DEKLAR.TXT, PRODAGBI.TXT и POKUPKI.TXT от „Документи и бланки“ → ДДС се подават в портала на НАП с КЕП.'),
    settingsCard(data, admin, refresh),
    canEdit && data.nap?.[data.nap.env] ? submitCard(data, refresh) : canEdit && h('p', { class: 'small muted' }, `За да подавате, въведете API ключ за ${NAP_ENV_LABELS[data.nap?.env || 'test'].toLowerCase()}.`),
    listCard(data, refresh),
    data.nap?.[data.nap.env] && manualCard(data),
  ].filter(Boolean);
}
