// Квалифициран електронен подпис (КЕП) чрез BISS (B-Trust BISS, локалната услуга за подписване на Борика,
// която работи с картите и токените на всички български доставчици).
//
// Сървърът отговаря за:
//  • доверените доставчици — от официалния национален списък (Trusted List) на КРС, част от EU LOTL:
//    https://crc.bg/files/_en/TSL_BG.xml; приемат се удостоверяващите органи с услуга CA/QC;
//  • проверката на веригата сертификати (всяка връзка се проверява криптографски до орган от списъка),
//    на срока на валидност, на предназначението (подпис), на квалифицирания статус (QcStatements) и на
//    отменянето (OCSP при доставчика);
//  • проверката на подписа, положен от BISS, и сглобяването на CMS (PAdES) подписа за PDF;
//  • подписа на заявките към BISS със сървърния сертификат на услугата (изискване на BISS: сертификат от
//    доверена верига, не самоподписан). Сертификатът и ключът му се пазят криптирани в SharePoint.
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';

pkijs.setEngine('webcrypto', new pkijs.CryptoEngine({ name: 'webcrypto', crypto: globalThis.crypto }));

export const TSL_URL = 'https://crc.bg/files/_en/TSL_BG.xml';
export const BISS_PORTS = [53952, 53953, 53954, 53955];
export const BISS_FILE = 'BISS/server-cert.json';
const CA_QC = 'http://uri.etsi.org/TrstSvc/Svctype/CA/QC';
const OID = {
  cn: '2.5.4.3', serialNumber: '2.5.4.5', country: '2.5.4.6', org: '2.5.4.10', orgId: '2.5.4.97', givenName: '2.5.4.42', surname: '2.5.4.4', email: '1.2.840.113549.1.9.1',
  keyUsage: '2.5.29.15', ski: '2.5.29.14', aki: '2.5.29.35', aia: '1.3.6.1.5.5.7.1.1', ocsp: '1.3.6.1.5.5.7.48.1', qc: '1.3.6.1.5.5.7.1.3',
  qcCompliance: '0.4.0.1862.1.1', qcSscd: '0.4.0.1862.1.4', qcType: '0.4.0.1862.1.6', esign: '0.4.0.1862.1.6.1', eseal: '0.4.0.1862.1.6.2',
  rsa: '1.2.840.113549.1.1.1', ec: '1.2.840.10045.2.1', p256: '1.2.840.10045.3.1.7', p384: '1.3.132.0.34',
  sha256: '2.16.840.1.101.3.4.2.1', sha256Rsa: '1.2.840.113549.1.1.11', ecdsaSha256: '1.2.840.10045.4.3.2', ecdsaSha384: '1.2.840.10045.4.3.3',
  data: '1.2.840.113549.1.7.1', signedData: '1.2.840.113549.1.7.2', contentType: '1.2.840.113549.1.9.3', messageDigest: '1.2.840.113549.1.9.4', signingCertV2: '1.2.840.113549.1.9.16.2.47',
};

const enc = new TextEncoder();
export const toB64 = (bytes) => {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
export const fromB64 = (b64) => Uint8Array.from(atob(String(b64 || '').replace(/[\s-]/g, '')), (c) => c.charCodeAt(0));
const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
const equalBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// --- Сертификати ---

export const parseCert = (b64) => pkijs.Certificate.fromBER(fromB64(b64));
const certDer = (cert) => new Uint8Array(cert.toSchema(true).toBER());
const nameValue = (name, oid) => name.typesAndValues.filter((t) => t.type === oid).map((t) => String(t.value.valueBlock.value)).join(', ');
const ext = (cert, oid) => (cert.extensions || []).find((e) => e.extnID === oid);
const keyId = (cert, oid) => {
  const e = ext(cert, oid);
  if (!e) return '';
  const v = oid === OID.aki ? e.parsedValue?.keyIdentifier : e.parsedValue;
  return v ? toB64(v.valueBlock.valueHexView) : '';
};

// Лицето в сертификата: име, организация, идентификатор (ЕГН/ЕИК по ETSI EN 319 412-1) и т.н.
export function certInfo(cert) {
  const ku = ext(cert, OID.keyUsage)?.parsedValue?.valueBlock?.valueHexView?.[0] ?? 0;
  const qc = ext(cert, OID.qc)?.parsedValue?.values || [];
  const qcIds = qc.map((s) => s.id);
  const qcTypes = qc.filter((s) => s.id === OID.qcType).flatMap((s) => (s.type?.valueBlock?.value || []).map((v) => v.valueBlock?.toString?.() || ''));
  const aia = ext(cert, OID.aia)?.parsedValue?.accessDescriptions || [];
  return {
    name: nameValue(cert.subject, OID.cn),
    givenName: nameValue(cert.subject, OID.givenName),
    surname: nameValue(cert.subject, OID.surname),
    organization: nameValue(cert.subject, OID.org),
    organizationId: nameValue(cert.subject, OID.orgId),
    identifier: nameValue(cert.subject, OID.serialNumber),
    email: nameValue(cert.subject, OID.email),
    country: nameValue(cert.subject, OID.country),
    issuer: nameValue(cert.issuer, OID.cn),
    issuerOrg: nameValue(cert.issuer, OID.org),
    serial: hex(cert.serialNumber.valueBlock.valueHexView),
    notBefore: cert.notBefore.value.toISOString(),
    notAfter: cert.notAfter.value.toISOString(),
    digitalSignature: !!(ku & 0x80),
    nonRepudiation: !!(ku & 0x40),
    qualified: qcIds.includes(OID.qcCompliance),
    qscd: qcIds.includes(OID.qcSscd),
    qcType: qcTypes.includes(OID.eseal) ? 'печат' : qcTypes.includes(OID.esign) || qcIds.includes(OID.qcCompliance) ? 'подпис' : '',
    ocsp: aia.filter((a) => a.accessMethod === OID.ocsp && a.accessLocation?.type === 6).map((a) => a.accessLocation.value),
    ski: keyId(cert, OID.ski),
    aki: keyId(cert, OID.aki),
  };
}

// ЕГН/ЛНЧ в сертификата се показва само частично.
export const maskId = (id) => String(id || '').replace(/^([A-Z]{3}[A-Z]{2}-)(\d{2})(\d+)(\d{2})$/, (m, p, a, mid, b) => `${p}${a}${'*'.repeat(mid.length)}${b}`);

// --- Национален списък на доверените доставчици (Trusted List на КРС) ---

const xmlText = (s, tag) => (s.match(new RegExp(`<(?:\\w+:)?${tag}[^>]*>([^<]*)</(?:\\w+:)?${tag}>`)) || [])[1]?.trim() || '';
const xmlName = (s, tag, lang) => {
  const block = (s.match(new RegExp(`<(?:\\w+:)?${tag}>([\\s\\S]*?)</(?:\\w+:)?${tag}>`)) || [])[1] || '';
  return (block.match(new RegExp(`<(?:\\w+:)?Name xml:lang="${lang}">([^<]*)<`)) || [])[1]?.trim() || '';
};

export function parseTrustedList(xml) {
  const tsps = [];
  for (const part of xml.split(/<(?:\w+:)?TrustServiceProvider>/).slice(1)) {
    const tsp = { name: xmlName(part, 'TSPName', 'bg') || xmlName(part, 'TSPName', 'en'), nameEn: xmlName(part, 'TSPName', 'en'), services: [] };
    for (const svc of part.split(/<(?:\w+:)?TSPService>/).slice(1)) {
      // Само текущото състояние на услугата (историята е в ServiceHistory след него).
      const current = svc.split(/<(?:\w+:)?ServiceHistory>/)[0];
      if (xmlText(current, 'ServiceTypeIdentifier') !== CA_QC) continue;
      const certs = [...current.matchAll(/<(?:\w+:)?X509Certificate>([^<]+)</g)].map((m) => m[1].replace(/\s/g, ''));
      tsp.services.push({
        name: xmlName(current, 'ServiceName', 'en') || xmlName(current, 'ServiceName', 'bg'),
        status: xmlText(current, 'ServiceStatus').split('/').pop(),
        since: xmlText(current, 'StatusStartingTime'),
        certs,
      });
    }
    if (tsp.services.length) tsps.push(tsp);
  }
  return { fetchedAt: '', issued: xmlText(xml, 'ListIssueDateTime'), nextUpdate: xmlText(xml, 'dateTime'), tsps };
}

let tslMemo = null;
// backup: { get(), put(list) } — копие на последния успешно изтеглен списък (в SharePoint), което се ползва,
// когато сървърът на КРС не отговаря. Копието се обновява най-много веднъж на ден.
export async function loadTrustedList(fetchImpl, { nowMs = Date.now(), cache = typeof caches !== 'undefined' ? caches.default : null, backup = null } = {}) {
  if (tslMemo && nowMs - tslMemo.at < 6 * 3600e3) return tslMemo.list;
  const key = 'https://cache.buladmin.internal/kep/tsl-bg-v1';
  const hit = cache && await cache.match(key).catch(() => null);
  let list = hit ? await hit.json() : null;
  if (!list) {
    try {
      const signal = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined;
      const res = await fetchImpl(TSL_URL, { headers: { accept: 'application/xml' }, signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      list = { ...parseTrustedList(await res.text()), fetchedAt: new Date(nowMs).toISOString() };
      if (!list.tsps.length) throw new Error('празен списък');
      if (backup) {
        const old = await backup.get().catch(() => null);
        if (!old || nowMs - Date.parse(old.fetchedAt || 0) > 864e5) await backup.put(list).catch(() => {});
      }
    } catch (err) {
      list = backup ? await backup.get().catch(() => null) : null;
      if (!list) throw new Error(`Списъкът на доверените доставчици (КРС) не е наличен: ${err.message}. Опитайте отново след малко.`);
      list = { ...list, stale: true };
    }
    if (cache) await cache.put(key, new Response(JSON.stringify(list), { headers: { 'content-type': 'application/json', 'cache-control': `max-age=${list.stale ? 900 : 86400}` } })).catch(() => {});
  }
  tslMemo = { at: nowMs, list };
  return list;
}
export const resetTrustedListCache = () => { tslMemo = null; };

// Идентификаторите на ключовете на доверените органи — за филтъра „akis“ при избора на сертификат в BISS.
// Спецификацията на BISS казва base64, но BISS 3.46 сравнява с hex с малки букви (проверено с карта на
// B-Trust: с base64 връща „Не са намерени сертификати“, reasonCode 500). Затова се пращат и двата вида.
export function trustedAkis(list) {
  const out = new Set();
  for (const tsp of list.tsps) for (const svc of tsp.services) for (const c of svc.certs) {
    try {
      const ski = keyId(parseCert(c), OID.ski);
      if (ski) out.add(hex(fromB64(ski))).add(ski);
    } catch { /* повреден запис в списъка */ }
  }
  return [...out];
}

// --- Проверка на веригата ---

// RSA PKCS#1 v1.5 проверка без WebCrypto. WebCrypto в Cloudflare Workers приема само публичен експонент
// 3 или 65537, а органите на B-Trust са с други (напр. 38825, 52221): „Imported RSA key has invalid
// publicExponent“. Проверката е само с публичния ключ, затова няма нужда от постоянно време.
const DIGEST_INFO = {
  'SHA-1': '3021300906052b0e03021a05000414',
  'SHA-256': '3031300d060960864801650304020105000420',
  'SHA-384': '3041300d060960864801650304020205000430',
  'SHA-512': '3051300d060960864801650304020305000440',
};
const RSA_SIG_HASH = { '1.2.840.113549.1.1.5': 'SHA-1', '1.2.840.113549.1.1.11': 'SHA-256', '1.2.840.113549.1.1.12': 'SHA-384', '1.2.840.113549.1.1.13': 'SHA-512' };
const bigOf = (bytes) => BigInt(`0x${hex(bytes) || '0'}`);
function modPow(base, exp, mod) {
  let r = 1n;
  let b = base % mod;
  for (let e = exp; e > 0n; e >>= 1n) {
    if (e & 1n) r = (r * b) % mod;
    b = (b * b) % mod;
  }
  return r;
}
const isRsaKey = (cert) => cert.subjectPublicKeyInfo.algorithm.algorithmId === OID.rsa;
export async function rsaPkcs1Verify(cert, hashName, data, signature) {
  const key = cert.subjectPublicKeyInfo.parsedKey;
  const n = bigOf(key.modulus.valueBlock.valueHexView);
  const e = bigOf(key.publicExponent.valueBlock.valueHexView);
  const k = (n.toString(16).length + 1) >> 1;
  const s = bigOf(signature);
  if (!DIGEST_INFO[hashName] || signature.length > k || s >= n) return false;
  const t = DIGEST_INFO[hashName] + hex(await crypto.subtle.digest(hashName, data));
  const padLen = k - 3 - t.length / 2;
  if (padLen < 8) return false;
  return modPow(s, e, n).toString(16).padStart(k * 2, '0') === `0001${'ff'.repeat(padLen)}00${t}`;
}

const sameName = (a, b) => a.isEqual(b);
async function issuedBy(child, parent) {
  if (!sameName(child.issuer, parent.subject)) return false;
  const aki = keyId(child, OID.aki);
  const ski = keyId(parent, OID.ski);
  if (aki && ski && aki !== ski) return false;
  try {
    const hashName = RSA_SIG_HASH[child.signatureAlgorithm.algorithmId];
    if (hashName && isRsaKey(parent)) return await rsaPkcs1Verify(parent, hashName, child.tbsView, child.signatureValue.valueBlock.valueHexView);
    return await child.verify(parent);
  } catch { return false; }
}

async function checkOcsp(fetchImpl, cert, issuer, url) {
  try {
    const req = new pkijs.OCSPRequest();
    await req.createForCertificate(cert, { hashAlgorithm: 'SHA-1', issuerCertificate: issuer });
    const ctrl = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(6000) : undefined;
    const res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/ocsp-request', accept: 'application/ocsp-response' }, body: new Uint8Array(req.toSchema(true).toBER()), signal: ctrl });
    if (!res.ok) return { checked: false, url, error: `OCSP ${res.status}` };
    const ocsp = pkijs.OCSPResponse.fromBER(await res.arrayBuffer());
    if (ocsp.responseStatus.valueBlock.valueDec !== 0 || !ocsp.responseBytes) return { checked: false, url, error: 'OCSP отказа справката' };
    const basic = pkijs.BasicOCSPResponse.fromBER(ocsp.responseBytes.response.valueBlock.valueHexView);
    const st = await basic.getCertificateStatus(cert, issuer);
    if (!st.isForCertificate) return { checked: false, url, error: 'OCSP отговорът не е за този сертификат' };
    const status = ['good', 'revoked', 'unknown'][st.status] || 'unknown';
    return { checked: true, url, status, at: basic.tbsResponseData.producedAt?.toISOString?.() || '' };
  } catch (err) {
    return { checked: false, url, error: err.message };
  }
}

/**
 * Проверява сертификата за подпис: веригата до доставчик от националния списък, срок, предназначение,
 * квалифициран статус и отменяне. chain: base64 сертификати, подписващият е първи (както ги връща BISS).
 */
export async function validateChain(chainB64, { fetchImpl, trustedList, now = new Date(), ocsp = true } = {}) {
  const errors = [];
  const warnings = [];
  if (!Array.isArray(chainB64) || !chainB64.length) throw Object.assign(new Error('Няма сертификат.'), { status: 422 });
  let certs;
  try {
    certs = chainB64.slice(0, 8).map(parseCert);
  } catch {
    throw Object.assign(new Error('Сертификатът не може да бъде прочетен.'), { status: 422 });
  }
  const signer = certs[0];
  const info = certInfo(signer);
  // Доверените органи: от списъка; заедно с тях — сертификатите, които BISS е върнал във веригата.
  const anchors = [];
  for (const tsp of trustedList.tsps) for (const svc of tsp.services) for (const c of svc.certs) {
    try { anchors.push({ cert: parseCert(c), tsp, svc }); } catch { /* пропуска повреден запис */ }
  }
  const pool = [...certs.slice(1), ...anchors.map((a) => a.cert)];

  const path = [{ cert: signer, info }];
  let current = signer;
  let anchor = null;
  for (let depth = 0; depth < 6 && !anchor; depth++) {
    let parent = null;
    // Под едно име може да има няколко сертификата на органа (поколения, подновени ключове).
    for (const a of anchors) {
      if (sameName(current.issuer, a.cert.subject) && await issuedBy(current, a.cert)) { parent = a.cert; anchor = a; break; }
    }
    if (!parent) {
      for (const c of pool) if (c !== current && await issuedBy(current, c)) { parent = c; break; }
    }
    if (!parent) break;
    path.push({ cert: parent, info: certInfo(parent) });
    if (!anchor) anchor = anchors.find((a) => equalBytes(certDer(a.cert), certDer(parent))) || null;
    current = parent;
  }

  const at = now.getTime();
  const links = path.map((p, i) => ({
    name: p.info.name || p.info.organization,
    issuer: p.info.issuer,
    notBefore: p.info.notBefore,
    notAfter: p.info.notAfter,
    valid: Date.parse(p.info.notBefore) <= at && at <= Date.parse(p.info.notAfter),
    signedByNext: i < path.length - 1,
  }));
  if (!anchor) errors.push(`Издателят „${info.issuer || '—'}“ не е доставчик от националния списък на доверените доставчици или веригата не може да бъде изградена.`);
  for (const l of links) if (!l.valid) errors.push(`Сертификатът „${l.name}“ не е валиден към момента (валиден от ${l.notBefore.slice(0, 10)} до ${l.notAfter.slice(0, 10)}).`);
  if (!info.digitalSignature && !info.nonRepudiation) errors.push('Сертификатът не е предназначен за електронен подпис.');

  let provider = null;
  if (anchor) {
    const { tsp, svc } = anchor;
    const issuedWhileGranted = svc.status === 'granted' || (svc.since && Date.parse(info.notBefore) < Date.parse(svc.since));
    provider = { name: tsp.name, nameEn: tsp.nameEn, service: svc.name, status: svc.status, since: svc.since };
    if (!issuedWhileGranted) errors.push(`Услугата „${svc.name}“ на ${tsp.name} е със статус „${svc.status}“ и сертификатът е издаден след това.`);
    else if (svc.status !== 'granted') warnings.push(`Услугата „${svc.name}“ вече е прекратена; сертификатът е издаден преди това.`);
  }
  const qualified = !!(anchor && info.qualified && !errors.length);
  if (anchor && !info.qualified) warnings.push('Сертификатът не е обявен като квалифициран (няма QcCompliance): подписът е усъвършенстван, а не квалифициран.');

  let revocation = { checked: false };
  if (ocsp && path.length > 1 && info.ocsp.length && !errors.length) {
    revocation = await checkOcsp(fetchImpl, signer, path[1].cert, info.ocsp[0]);
    if (revocation.status === 'revoked') errors.push('Сертификатът е отменен от доставчика (OCSP).');
    else if (!revocation.checked) warnings.push(`Отменянето не можа да бъде проверено: ${revocation.error || 'няма отговор'}.`);
    else if (revocation.status === 'unknown') warnings.push('Доставчикът не познава сертификата (OCSP: unknown).');
  } else if (ocsp && !info.ocsp.length) warnings.push('В сертификата няма адрес за проверка на отменянето (OCSP).');

  return {
    ok: !errors.length,
    qualified,
    signer: {
      name: info.name, organization: info.organization, organizationId: info.organizationId, identifier: maskId(info.identifier), email: info.email,
      type: info.qcType, qscd: info.qscd, notBefore: info.notBefore, notAfter: info.notAfter, serial: info.serial,
    },
    provider,
    chain: links,
    revocation,
    errors,
    warnings,
    checkedAt: now.toISOString(),
    trustedList: { url: TSL_URL, issued: trustedList.issued || '', fetchedAt: trustedList.fetchedAt || '' },
    // Пълният идентификатор не излиза към браузъра; ползва се само на сървъра.
    _identifier: info.identifier,
  };
}

export function publicReport(report) {
  const { _identifier, ...rest } = report;
  return rest;
}

// --- Подпис от BISS ---

function ecdsaDerToRaw(der, size) {
  const seq = asn1js.fromBER(der).result;
  const part = (i) => {
    let v = new Uint8Array(seq.valueBlock.value[i].valueBlock.valueHexView);
    while (v.length > size && v[0] === 0) v = v.subarray(1);
    const out = new Uint8Array(size);
    out.set(v, size - v.length);
    return out;
  };
  const raw = new Uint8Array(size * 2);
  raw.set(part(0), 0);
  raw.set(part(1), size);
  return raw;
}

function keyAlgorithm(cert) {
  const alg = cert.subjectPublicKeyInfo.algorithm;
  if (alg.algorithmId === OID.rsa) return { kind: 'rsa', import: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, signatureOid: OID.sha256Rsa };
  if (alg.algorithmId === OID.ec) {
    const curve = alg.algorithmParams?.valueBlock?.toString?.();
    if (curve === OID.p256) return { kind: 'ec', size: 32, import: { name: 'ECDSA', namedCurve: 'P-256' }, signatureOid: OID.ecdsaSha256 };
    if (curve === OID.p384) return { kind: 'ec', size: 48, import: { name: 'ECDSA', namedCurve: 'P-384' }, signatureOid: OID.ecdsaSha256 };
  }
  throw Object.assign(new Error('Видът ключ на сертификата не се поддържа.'), { status: 422 });
}

// BISS подписва contents с SHA-256 (contentType "data"): RSA PKCS#1 v1.5 или ECDSA (DER).
export async function verifyBissSignature(certB64, contentBytes, signatureB64) {
  const cert = parseCert(certB64);
  const alg = keyAlgorithm(cert);
  if (alg.kind === 'rsa') return rsaPkcs1Verify(cert, 'SHA-256', contentBytes, fromB64(signatureB64));
  const key = await crypto.subtle.importKey('spki', cert.subjectPublicKeyInfo.toSchema().toBER(), alg.import, false, ['verify']);
  let sig = fromB64(signatureB64);
  if (alg.kind === 'ec' && sig[0] === 0x30) sig = ecdsaDerToRaw(sig, alg.size);
  const params = alg.kind === 'ec' ? { name: 'ECDSA', hash: 'SHA-256' } : alg.import;
  return crypto.subtle.verify(params, key, sig, contentBytes);
}

// --- CMS подпис за PDF (PAdES B-B, ETSI.CAdES.detached) ---

function signingCertificateV2(cert, certHash) {
  const issuerSerial = new asn1js.Sequence({
    value: [
      new asn1js.Sequence({ value: [new asn1js.Constructed({ idBlock: { tagClass: 3, tagNumber: 4 }, value: [cert.issuer.toSchema()] })] }),
      new asn1js.Integer({ valueHex: cert.serialNumber.valueBlock.valueHexView }),
    ],
  });
  const essCertIdV2 = new asn1js.Sequence({ value: [new asn1js.OctetString({ valueHex: certHash }), issuerSerial] });
  return new asn1js.Sequence({ value: [new asn1js.Sequence({ value: [essCertIdV2] })] });
}

export async function signedAttributes(certB64, digestB64) {
  const cert = parseCert(certB64);
  const digest = fromB64(digestB64);
  if (digest.length !== 32) throw Object.assign(new Error('Невалиден хеш на документа.'), { status: 422 });
  const attrs = new pkijs.SignedAndUnsignedAttributes({
    type: 0,
    attributes: [
      new pkijs.Attribute({ type: OID.contentType, values: [new asn1js.ObjectIdentifier({ value: OID.data })] }),
      new pkijs.Attribute({ type: OID.messageDigest, values: [new asn1js.OctetString({ valueHex: digest })] }),
      new pkijs.Attribute({ type: OID.signingCertV2, values: [signingCertificateV2(cert, await sha256(fromB64(certB64)))] }),
    ],
  });
  // За подписване атрибутите се кодират като SET (0x31), а в CMS стоят като [0] IMPLICIT.
  const der = new Uint8Array(attrs.toSchema().toBER());
  der[0] = 0x31;
  return der;
}

export function buildCms(chainB64, attrsDer, signatureB64) {
  const certs = chainB64.slice(0, 8).map(parseCert);
  const signer = certs[0];
  const alg = keyAlgorithm(signer);
  // Подписаните атрибути са кодирани като SET (0x31); в CMS се връщат като [0] IMPLICIT (0xA0).
  const implicit = new Uint8Array(attrsDer);
  implicit[0] = 0xa0;
  const attrs = new pkijs.SignedAndUnsignedAttributes({ type: 0, schema: asn1js.fromBER(implicit).result });
  const signedData = new pkijs.SignedData({
    version: 1,
    digestAlgorithms: [new pkijs.AlgorithmIdentifier({ algorithmId: OID.sha256 })],
    encapContentInfo: new pkijs.EncapsulatedContentInfo({ eContentType: OID.data }),
    certificates: certs,
    signerInfos: [new pkijs.SignerInfo({
      version: 1,
      sid: new pkijs.IssuerAndSerialNumber({ issuer: signer.issuer, serialNumber: signer.serialNumber }),
      digestAlgorithm: new pkijs.AlgorithmIdentifier({ algorithmId: OID.sha256 }),
      signedAttrs: attrs,
      signatureAlgorithm: new pkijs.AlgorithmIdentifier({ algorithmId: alg.signatureOid }),
      signature: new asn1js.OctetString({ valueHex: fromB64(signatureB64) }),
    })],
  });
  const info = new pkijs.ContentInfo({ contentType: OID.signedData, content: signedData.toSchema(true) });
  return new Uint8Array(info.toSchema().toBER());
}

// --- Сървърният сертификат за BISS (криптиран в SharePoint) ---

async function kek(env, label = 'buladmin-biss-v1') {
  const material = await sha256(enc.encode(`${label}:${env.MS_CERT_PRIVATE_KEY || env.SESSION_SECRET || ''}`));
  return crypto.subtle.importKey('raw', material, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function encryptServerCert(env, data, label) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await kek(env, label), enc.encode(JSON.stringify(data)));
  return JSON.stringify({ v: 1, iv: toB64(iv), data: toB64(new Uint8Array(ct)) });
}
export async function decryptServerCert(env, text, label) {
  const box = JSON.parse(text);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(box.iv) }, await kek(env, label), fromB64(box.data));
  return JSON.parse(new TextDecoder().decode(pt));
}

let serverMemo = null;
// { key: PKCS#8 base64 (RSA), chain: [base64 DER], notAfter, domain } или null, ако още не е настроен.
export async function loadServerCert(store, env, nowMs = Date.now()) {
  if (env.BISS_SERVER_JSON) return JSON.parse(env.BISS_SERVER_JSON);
  // Наличният сертификат се помни до час; липсата — само минута (за да се вижда веднага след издаване).
  if (serverMemo && nowMs - serverMemo.at < (serverMemo.value ? 3600e3 : 60e3)) return serverMemo.value;
  const bytes = await store.downloadPath(BISS_FILE).catch(() => null);
  const value = bytes ? await decryptServerCert(env, new TextDecoder().decode(bytes)) : null;
  serverMemo = { at: nowMs, value };
  return value;
}
export const resetServerCertCache = () => { serverMemo = null; };

// signedContents за BISS: SHA256withRSA върху SHA-256 хеша на данните (както в примерите на Java и PHP
// в спецификацията на BISS: първо хеш на документа, после подпис на хеша), със сървърния ключ.
export async function signForBiss(server, contentBytes) {
  const key = await crypto.subtle.importKey('pkcs8', fromB64(server.key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  return toB64(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, await sha256(contentBytes))));
}
