// КЕП в браузъра чрез B-Trust BISS (локалната услуга на Борика, https://localhost:53952–53955).
// BISS показва избора на сертификат и пита за ПИН; сървърът подписва заявките към BISS със сертификата
// на услугата, проверява веригата до доставчик от националния списък, срока и отменянето (OCSP) и
// сглобява CMS подписа. PDF-ът се подписва тук (PAdES, ETSI.CAdES.detached) и не се пази никъде.
import { api, h, toast } from './core.js?v=c79b4cb581';
import { pdfLibs } from './pdf.js?v=c79b4cb581';

const SIG_BYTES = 16384; // място за CMS подписа в PDF (веригата + подписа)
const PLACEHOLDER = 9999999999;

const REASONS = {
  400: 'BISS отказа заявката (лоша заявка).',
  401: 'Подписването е отказано: не е избран сертификат, грешен или блокиран ПИН, или няма подходящ сертификат.',
  403: 'BISS отказа заявката: друго подписване е в процес или заявката не е от доверен сайт.',
  413: 'Документът е твърде голям за BISS.',
  441: 'BISS не намира удостоверителната верига на доставчика на сертификата.',
  500: 'BISS не работи правилно. Рестартирайте го.',
  501: 'Тази версия на BISS не поддържа заявената функция. Обновете BISS.',
};

let found = null;
const isFirefox = /firefox/i.test(navigator.userAgent);
// Браузърите питат дали сайтът може да достъпва устройства в локалната мрежа (localhost): Firefox
// („Достъп до локалната мрежа“) чака отговор до 5 минути, Chrome и Edge — също с прозорец. Затова първият
// порт се чака дълго, докато потребителят отговори; отказ на връзката (BISS не работи) идва веднага.
async function probe(port, ms) {
  try {
    const res = await fetch(`https://localhost:${port}/version`, { signal: AbortSignal.timeout(ms) });
    return res.ok ? { port, ...(await res.json()) } : null;
  } catch (err) {
    return err.name === 'TimeoutError' || err.name === 'AbortError' ? { timeout: true } : null;
  }
}
async function findBiss(ports) {
  if (found) return found;
  toast(`Свързване с BISS… Ако браузърът попита за достъп до ${isFirefox ? 'програми на това устройство' : 'устройства в локалната мрежа'}, изберете „Разреши“.`);
  let waited = false;
  for (const [i, port] of ports.entries()) {
    const r = await probe(port, i === 0 ? 300000 : 2500);
    if (r?.port) { found = r; return found; }
    if (r?.timeout) waited = true;
  }
  const allow = isFirefox
    ? 'Във Firefox: натиснете иконата вляво от адреса на сайта и разрешете достъпа до програми на това устройство (localhost), после опитайте отново. Ако BISS се ползва за първи път във Firefox, отворете веднъж https://localhost:53952/version и приемете сертификата му.'
    : 'В Chrome/Edge: натиснете иконата вляво от адреса → „Достъп до локалната мрежа“ → „Разреши“.';
  throw new Error(`${waited ? 'Браузърът не позволи връзка с BISS.' : 'BISS не е намерен.'} Проверете, че B-Trust BISS е стартиран (b-trust.bg → Софтуер) и картата е включена. ${allow}`);
}

async function bissCall(port, path, body) {
  let res;
  try {
    res = await fetch(`https://localhost:${port}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    found = null;
    throw new Error('Връзката с BISS прекъсна. Проверете дали BISS работи.');
  }
  const data = await res.json().catch(() => ({}));
  if (data.status !== 'ok') {
    // Точният отговор на BISS (код, стъпка и текст) се показва винаги: без него грешки като 500 не могат да се разберат.
    const code = data.reasonCode || res.status;
    const detail = `[BISS ${path} ${code}${data.reasonText ? `: ${data.reasonText}` : ''}]`;
    console.warn('BISS', path, res.status, data);
    // BISS връща 500 и когато просто няма подходящ сертификат (няма четец, няма карта или сертификатът не е
    // от доверен доставчик) — това не е повреда на BISS.
    if (/не са намерени сертификати|no-certs-found/i.test(data.reasonText || '')) {
      throw new Error(`BISS не намери подходящ сертификат. Проверете, че четецът и картата са включени (ако четецът е включен току-що, изчакайте няколко секунди) и че сертификатът е квалифициран, от доставчик от националния списък. ${detail}`);
    }
    throw new Error(REASONS[code] ? `${REASONS[code]} ${detail}` : detail);
  }
  return data;
}

async function chooseCertificate() {
  const cfg = await api('/kep/config');
  if (!cfg.enabled) throw new Error('Подписването с КЕП още не е настроено в системата. Пишете на БУЛАДМИН.');
  const biss = await findBiss(cfg.ports);
  const selector = cfg.akis?.length ? { akis: cfg.akis } : {};
  const res = await bissCall(biss.port, '/getsigner', { selector, showValidCerts: true });
  if (!res.chain?.length) throw new Error('BISS не върна сертификат.');
  return { biss, chain: res.chain };
}

async function bissSign(biss, chain, prep) {
  const res = await bissCall(biss.port, '/sign', {
    version: '1.0',
    contents: [prep.contents],
    signedContents: [prep.signedContents],
    signedContentsCert: prep.signedContentsCert,
    contentType: 'data',
    hashAlgorithm: 'SHA256',
    signatureType: 'signature',
    signerCertificateB64: chain[0],
    confirmText: prep.confirmText,
  });
  if (!res.signatures?.[0]) throw new Error('BISS не върна подпис.');
  return res.signatures[0];
}

// --- Отчет за проверката на сертификата ---

const fmt = (iso) => (iso ? new Date(iso).toLocaleDateString('bg-BG') : '—');
export function reportView(report) {
  const rev = report.revocation || {};
  const revText = rev.checked ? { good: 'не е отменен', revoked: 'ОТМЕНЕН', unknown: 'непознат за доставчика' }[rev.status] || rev.status : 'не е проверено';
  return h('div', { class: 'kep-report stack-tight' },
    h('p', { class: `kep-report__verdict ${report.ok ? 'is-ok' : 'is-bad'}` },
      report.ok ? (report.qualified ? '✓ Квалифициран електронен подпис' : '✓ Валиден усъвършенстван подпис') : '✕ Сертификатът не може да се ползва'),
    h('dl', { class: 'details details--stacked' },
      h('dt', {}, 'Титуляр'), h('dd', {}, [report.signer.name, report.signer.organization].filter(Boolean).join(', ') || '—'),
      report.signer.identifier && [h('dt', {}, 'Идентификатор'), h('dd', {}, report.signer.identifier)],
      h('dt', {}, 'Доставчик'), h('dd', {}, report.provider ? `${report.provider.name} · ${report.provider.service} (${report.provider.status === 'granted' ? 'активна услуга в националния списък' : report.provider.status})` : 'не е в националния списък'),
      h('dt', {}, 'Валиден'), h('dd', {}, `от ${fmt(report.signer.notBefore)} до ${fmt(report.signer.notAfter)}`),
      h('dt', {}, 'Отменяне (OCSP)'), h('dd', {}, `${revText}${rev.at ? `, към ${new Date(rev.at).toLocaleString('bg-BG')}` : ''}`),
      h('dt', {}, 'Верига'), h('dd', {}, h('ol', { class: 'kep-chain' }, report.chain.map((c) => h('li', {}, `${c.name}${c.issuer && c.issuer !== c.name ? ` ← ${c.issuer}` : ''} `, h('span', { class: c.valid ? 'muted' : 'text-error' }, c.valid ? `(до ${fmt(c.notAfter)})` : '(невалиден)')))))),
    report.errors.map((e) => h('p', { class: 'small text-error' }, e)),
    report.warnings.map((w) => h('p', { class: 'small muted' }, w)),
    h('p', { class: 'small muted' }, 'Проверено по националния списък на доверените доставчици (КРС, ', h('a', { href: report.trustedList.url, target: '_blank', rel: 'noopener' }, 'TSL_BG'), ').'));
}

function reportDialog(report, { confirmLabel } = {}) {
  return new Promise((resolve) => {
    const dialog = h('dialog', { class: 'dialog dialog--wide', 'aria-labelledby': 'kep-title' },
      h('div', { class: 'form' },
        h('h2', { id: 'kep-title' }, 'Сертификат за КЕП'),
        reportView(report),
        h('div', { class: 'row dialog__actions' },
          h('button', { class: 'btn btn--ghost', type: 'button', onclick: () => close(false) }, report.ok && confirmLabel ? 'Отказ' : 'Затворете'),
          report.ok && confirmLabel && h('button', { class: 'btn', type: 'button', onclick: () => close(true) }, confirmLabel))));
    const close = (v) => { dialog.close(); dialog.remove(); resolve(v); };
    dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(false); });
    document.body.append(dialog);
    dialog.showModal();
  });
}

// --- PDF: място за подписа и вграждане (PAdES) ---

const latin1 = (bytes) => new TextDecoder('latin1').decode(bytes);
async function withPlaceholder(pdfBytes, { reason, signer }) {
  const { PDFLib } = await pdfLibs();
  const { PDFDocument, PDFName, PDFHexString, PDFString } = PDFLib;
  const doc = await PDFDocument.load(pdfBytes);
  const ctx = doc.context;
  const sig = ctx.register(ctx.obj({
    Type: 'Sig', Filter: 'Adobe.PPKLite', SubFilter: 'ETSI.CAdES.detached',
    ByteRange: [0, PLACEHOLDER, PLACEHOLDER, PLACEHOLDER],
    Contents: PDFHexString.of('0'.repeat(SIG_BYTES * 2)),
    Reason: PDFHexString.fromText(reason), Name: PDFHexString.fromText(signer || ''), M: PDFString.fromDate(new Date()),
  }));
  const page = doc.getPages()[0];
  const widget = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', Rect: [0, 0, 0, 0], V: sig, T: PDFHexString.fromText('КЕП'), F: 132, P: page.ref }));
  const annots = page.node.lookup(PDFName.of('Annots'));
  if (annots) annots.push(widget); else page.node.set(PDFName.of('Annots'), ctx.obj([widget]));
  doc.catalog.set(PDFName.of('AcroForm'), ctx.obj({ SigFlags: 3, Fields: [widget] }));
  const bytes = await doc.save({ useObjectStreams: false });
  const text = latin1(bytes);
  const start = text.indexOf(`<${'0'.repeat(SIG_BYTES * 2)}>`);
  const end = start + SIG_BYTES * 2 + 2;
  const brMatch = text.match(/\/ByteRange\s*\[\s*0\s+9999999999\s+9999999999\s+9999999999\s*\]/);
  if (start < 0 || !brMatch) throw new Error('Мястото за подписа в PDF не беше създадено.');
  const range = `/ByteRange [0 ${start} ${end} ${bytes.length - end}`;
  const filled = `${range}${' '.repeat(brMatch[0].length - range.length - 1)}]`;
  bytes.set(new TextEncoder().encode(filled), brMatch.index);
  const signed = new Uint8Array(start + bytes.length - end);
  signed.set(bytes.subarray(0, start), 0);
  signed.set(bytes.subarray(end), start);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', signed));
  return { bytes, start, digest };
}

const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Подписва PDF с КЕП. Връща подписаните байтове и отчета за сертификата, или null при отказ. */
export async function signPdf(pdfBytes, { reason = 'Подписан с КЕП' } = {}) {
  const { biss, chain } = await chooseCertificate();
  const report = await api('/kep/check', { method: 'POST', body: { chain } });
  if (!(await reportDialog(report, { confirmLabel: 'Подпишете' }))) return null;
  const prepared = await withPlaceholder(pdfBytes, { reason, signer: report.signer.name });
  const prep = await api('/kep/prepare', { method: 'POST', body: { purpose: 'pdf', digest: b64(prepared.digest), chain } });
  const signature = await bissSign(biss, chain, prep);
  const done = await api('/kep/sign', { method: 'POST', body: { token: prep.token, contents: prep.contents, signature, chain } });
  const cms = unb64(done.cms);
  if (cms.length > SIG_BYTES) throw new Error('Подписът е по-голям от мястото в PDF.');
  const hexBytes = new TextEncoder().encode([...cms].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase());
  prepared.bytes.set(hexBytes, prepared.start + 1);
  return { bytes: prepared.bytes, report: done.report };
}

export const signedName = (name) => name.replace(/\.pdf$/i, ' (подписан с КЕП).pdf');
export const signedToast = (report) => toast(`Подписано с КЕП: ${report.signer.name}${report.provider ? ` (${report.provider.name})` : ''}.`);

// --- Вход и свързване с профила ---

async function signChallenge(purpose) {
  const { biss, chain } = await chooseCertificate();
  const prep = await api('/kep/prepare', { method: 'POST', body: { purpose } });
  const signature = await bissSign(biss, chain, prep);
  return { token: prep.token, contents: prep.contents, signature, chain };
}

export async function loginWithKep() {
  const body = await signChallenge('login');
  await api('/auth/kep', { method: 'POST', body });
}

export async function linkKep() {
  const { biss, chain } = await chooseCertificate();
  const report = await api('/kep/check', { method: 'POST', body: { chain } });
  if (!(await reportDialog(report, { confirmLabel: 'Свържете с профила' }))) return null;
  const prep = await api('/kep/prepare', { method: 'POST', body: { purpose: 'link' } });
  const signature = await bissSign(biss, chain, prep);
  return api('/me/kep', { method: 'POST', body: { token: prep.token, contents: prep.contents, signature, chain } });
}
