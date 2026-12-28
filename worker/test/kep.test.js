// КЕП чрез BISS: доверени доставчици от списъка, веригата, срокът, подписът, вход, свързване, подпис на PDF.
// Сертификатите са на тестов удостоверяващ орган, създаден тук; „BISS“ подписва с ключа на тестовото лице.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';
import {
  encryptServerCert, decryptServerCert, fromB64, maskId, parseTrustedList, resetServerCertCache, resetTrustedListCache, toB64, verifyBissSignature,
} from '../src/kep.js';
import { setup } from './helpers.js';

const RSA = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
const name = (pairs) => {
  const rdn = new pkijs.RelativeDistinguishedNames();
  for (const [type, value] of pairs) {
    rdn.typesAndValues.push(new pkijs.AttributeTypeAndValue({ type, value: type === '2.5.4.5' || type === '2.5.4.6' ? new asn1js.PrintableString({ value }) : new asn1js.Utf8String({ value }) }));
  }
  return rdn;
};
let serial = 1000;
async function makeCert({ subject, issuer, issuerKeys, keys, ca = false, notBefore = new Date('2025-01-01'), notAfter = new Date('2028-01-01'), qualified = !ca, ocsp }) {
  const cert = new pkijs.Certificate();
  cert.version = 2;
  cert.serialNumber = new asn1js.Integer({ value: serial++ });
  cert.subject = name(subject);
  cert.issuer = name(issuer || subject);
  cert.notBefore.value = notBefore;
  cert.notAfter.value = notAfter;
  await cert.subjectPublicKeyInfo.importKey(keys.publicKey);
  const ski = new Uint8Array(await crypto.subtle.digest('SHA-1', cert.subjectPublicKeyInfo.subjectPublicKey.valueBlock.valueHexView));
  cert.extensions = [
    new pkijs.Extension({ extnID: '2.5.29.19', critical: true, extnValue: new pkijs.BasicConstraints({ cA: ca }).toSchema().toBER(false) }),
    new pkijs.Extension({ extnID: '2.5.29.15', critical: true, extnValue: new asn1js.BitString({ valueHex: new Uint8Array([ca ? 0x06 : 0xc0]).buffer, unusedBits: ca ? 1 : 6 }).toBER(false) }),
    new pkijs.Extension({ extnID: '2.5.29.14', extnValue: new asn1js.OctetString({ valueHex: ski }).toBER(false) }),
  ];
  if (qualified) {
    cert.extensions.push(new pkijs.Extension({ extnID: '1.3.6.1.5.5.7.1.3', extnValue: new pkijs.QCStatements({ values: [new pkijs.QCStatement({ id: '0.4.0.1862.1.1' }), new pkijs.QCStatement({ id: '0.4.0.1862.1.4' })] }).toSchema().toBER(false) }));
  }
  if (ocsp) {
    cert.extensions.push(new pkijs.Extension({ extnID: '1.3.6.1.5.5.7.1.1', extnValue: new pkijs.InfoAccess({ accessDescriptions: [new pkijs.AccessDescription({ accessMethod: '1.3.6.1.5.5.7.48.1', accessLocation: new pkijs.GeneralName({ type: 6, value: ocsp }) })] }).toSchema().toBER(false) }));
  }
  await cert.sign((issuerKeys || keys).privateKey, 'SHA-256');
  return toB64(cert.toSchema(true).toBER());
}

// Тестов доставчик в списък по образеца на националния (ETSI TS 119 612).
const keys = { ca: await crypto.subtle.generateKey(RSA, true, ['sign', 'verify']), user: await crypto.subtle.generateKey(RSA, true, ['sign', 'verify']), other: await crypto.subtle.generateKey(RSA, true, ['sign', 'verify']), server: await crypto.subtle.generateKey(RSA, true, ['sign', 'verify']) };
const CA_NAME = [['2.5.4.6', 'BG'], ['2.5.4.10', 'Тест Доставчик АД'], ['2.5.4.3', 'Test Qualified CA']];
const CA = await makeCert({ subject: CA_NAME, keys: keys.ca, ca: true });
const PERSON = [['2.5.4.6', 'BG'], ['2.5.4.3', 'Иван Петров Иванов'], ['2.5.4.5', 'PNOBG-8001010000']];
const USER = await makeCert({ subject: PERSON, issuer: CA_NAME, issuerKeys: keys.ca, keys: keys.user });
const EXPIRED = await makeCert({ subject: PERSON, issuer: CA_NAME, issuerKeys: keys.ca, keys: keys.user, notBefore: new Date('2020-01-01'), notAfter: new Date('2023-01-01') });
const STRANGER = await makeCert({ subject: [['2.5.4.3', 'Чужд Издател'], ['2.5.4.5', 'PNOBG-8001010000']], keys: keys.other });
const SERVER = { key: toB64(await crypto.subtle.exportKey('pkcs8', keys.server.privateKey)), chain: [await makeCert({ subject: [['2.5.4.3', 'cloud.example']], keys: keys.server, ca: false, qualified: false })] };
const TSL = `<?xml version="1.0"?><TrustServiceStatusList><SchemeInformation><ListIssueDateTime>2026-11-01T00:00:00Z</ListIssueDateTime></SchemeInformation><TrustServiceProviderList>
<TrustServiceProvider><TSPInformation><TSPName><Name xml:lang="en">Test Provider JSC</Name><Name xml:lang="bg">Тест Доставчик АД</Name></TSPName></TSPInformation><TSPServices>
<TSPService><ServiceInformation><ServiceTypeIdentifier>http://uri.etsi.org/TrstSvc/Svctype/CA/QC</ServiceTypeIdentifier><ServiceName><Name xml:lang="en">Test Qualified CA</Name></ServiceName>
<ServiceDigitalIdentity><DigitalId><X509Certificate>${CA}</X509Certificate></DigitalId></ServiceDigitalIdentity><ServiceStatus>http://uri.etsi.org/TrstSvc/TrustedList/Svcstatus/granted</ServiceStatus><StatusStartingTime>2024-01-01T00:00:00Z</StatusStartingTime></ServiceInformation></TSPService>
<TSPService><ServiceInformation><ServiceTypeIdentifier>http://uri.etsi.org/TrstSvc/Svctype/TSA/QTST</ServiceTypeIdentifier><ServiceName><Name xml:lang="en">Timestamps</Name></ServiceName><ServiceStatus>granted</ServiceStatus></ServiceInformation></TSPService>
</TSPServices></TrustServiceProvider></TrustServiceProviderList></TrustServiceStatusList>`;

const fetchImpl = async (url) => {
  if (url === 'https://crc.bg/files/_en/TSL_BG.xml') return new Response(TSL, { headers: { 'content-type': 'application/xml' } });
  throw new Error(`unexpected ${url}`);
};
const biss = async (contentsB64, key = keys.user.privateKey) => toB64(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, fromB64(contentsB64))));
function app(opts = {}) {
  resetTrustedListCache();
  resetServerCertCache();
  return setup({}, { fetchImpl, env: { BISS_SERVER_JSON: JSON.stringify(SERVER), ACME_THUMBPRINT: 'thumb-123', ...opts.env } });
}

test('национален списък: само удостоверяващите органи (CA/QC) с текущия им статус', () => {
  const list = parseTrustedList(TSL);
  assert.equal(list.tsps.length, 1);
  assert.deepEqual([list.tsps[0].name, list.tsps[0].services.length, list.tsps[0].services[0].status], ['Тест Доставчик АД', 1, 'granted']);
  assert.equal(maskId('PNOBG-8001010000'), 'PNOBG-80******00');
});

test('настройки за BISS и подпис на заявката със сървърния сертификат', async () => {
  const off = setup({}, { fetchImpl });
  resetServerCertCache();
  assert.equal((await off.call('GET', '/api/kep/config')).data.enabled, false);
  assert.equal((await off.call('POST', '/api/kep/prepare', { body: { purpose: 'login' } })).status, 503);

  const { call } = app();
  const cfg = (await call('GET', '/api/kep/config')).data;
  assert.equal(cfg.enabled, true);
  assert.deepEqual(cfg.ports, [53952, 53953, 53954, 53955]);
  // Идентификаторът на ключа на доверения орган: hex (както сравнява BISS 3.46) и base64 (по спецификацията).
  assert.equal(cfg.akis.length, 2, 'идентификаторът на ключа на доверения орган');
  assert.match(cfg.akis[0], /^[0-9a-f]{40}$/);
  assert.deepEqual(fromB64(cfg.akis[1]), Uint8Array.from(cfg.akis[0].match(/../g), (x) => parseInt(x, 16)));
  const prep = (await call('POST', '/api/kep/prepare', { body: { purpose: 'login' } })).data;
  assert.deepEqual(prep.signedContentsCert, [SERVER.chain[0]]);
  // BISS проверява signedContents със сървърния сертификат: SHA256withRSA върху SHA-256 хеша на данните.
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', fromB64(prep.contents)));
  assert.equal(await verifyBissSignature(SERVER.chain[0], hash, prep.signedContents), true);
  assert.equal(await verifyBissSignature(SERVER.chain[0], fromB64(prep.contents), prep.signedContents), false, 'не върху самите данни');
  const challenge = JSON.parse(new TextDecoder().decode(fromB64(prep.contents)));
  assert.equal(challenge.purpose, 'login');
  assert.equal((await call('POST', '/api/kep/prepare', { body: { purpose: 'link' } })).status, 401, 'свързването е само за влезли');
});

test('проверка на сертификат: доставчик от списъка, веригата, срок, квалифициран; чужд и изтекъл се отхвърлят', async () => {
  const { call } = app();
  const ok = (await call('POST', '/api/kep/check', { body: { chain: [USER] } })).data;
  assert.equal(ok.ok, true);
  assert.equal(ok.qualified, true);
  assert.deepEqual([ok.provider.name, ok.provider.service, ok.signer.identifier], ['Тест Доставчик АД', 'Test Qualified CA', 'PNOBG-80******00']);
  assert.equal(ok.chain.length, 2);
  assert.equal(ok._identifier, undefined, 'пълният ЕГН не излиза');
  assert.ok(ok.warnings.some((w) => /OCSP/.test(w)));
  const stranger = (await call('POST', '/api/kep/check', { body: { chain: [STRANGER] } })).data;
  assert.equal(stranger.ok, false);
  assert.match(stranger.errors[0], /не е доставчик от националния списък/);
  const expired = (await call('POST', '/api/kep/check', { body: { chain: [EXPIRED] } })).data;
  assert.equal(expired.ok, false);
  assert.ok(expired.errors.some((e) => /не е валиден/.test(e)));
  assert.equal((await call('POST', '/api/kep/check', { body: { chain: ['bm90IGEgY2VydA=='] } })).status, 422);
});

async function signed(call, purpose, { as, cert = USER, key, body = {} } = {}) {
  const prep = (await call('POST', '/api/kep/prepare', { as, body: { purpose, chain: [cert], ...body } })).data;
  return { token: prep.token, contents: prep.contents, signature: await biss(prep.contents, key), chain: [cert] };
}

test('вход с КЕП: първо свързване от профила, после вход; несвързан, подправен и чужд се отказват', async () => {
  const { call, store } = app();
  const notLinked = await call('POST', '/api/auth/kep', { body: await signed(call, 'login') });
  assert.equal(notLinked.status, 401);
  assert.match(notLinked.data.error.message, /не е свързан/);

  const link = await call('POST', '/api/me/kep', { as: 'user@x.bg', body: await signed(call, 'link', { as: 'user@x.bg' }) });
  assert.equal(link.status, 200);
  assert.deepEqual([link.data.kep.name, link.data.kep.identifier, link.data.kep.provider], ['Иван Петров Иванов', 'PNOBG-80******00', 'Тест Доставчик АД']);
  const [u] = await store.find('users', 'id', 'user@x.bg');
  assert.ok(u.kepId && !u.kepId.includes('8001010000'), 'пази се само HMAC');
  assert.equal((await call('GET', '/api/me', { as: 'user@x.bg' })).data.security.kep.identifier, 'PNOBG-80******00');
  const login = await call('POST', '/api/auth/kep', { body: await signed(call, 'login') });
  assert.equal(login.status, 200);
  assert.match(login.headers.get('set-cookie'), /__Host-bc_session=/);

  // Същият КЕП и във втори профил: при вход лицето избира профила, без да подписва отново.
  const again = await call('POST', '/api/me/kep', { as: 'admin@x.bg', body: await signed(call, 'link', { as: 'admin@x.bg' }) });
  assert.equal(again.status, 200, 'един КЕП може да е в няколко профила');
  const choice = await call('POST', '/api/auth/kep', { body: await signed(call, 'login') });
  assert.equal(choice.status, 200);
  assert.equal(choice.headers.get('set-cookie'), null, 'без сесия преди избора');
  assert.deepEqual(choice.data.choose.map((c) => c.email).sort(), ['admin@x.bg', 'user@x.bg']);
  assert.equal((await call('POST', '/api/auth/kep/choose', { body: { token: choice.data.token, userId: 'other@x.bg' } })).status, 403, 'само свързаните профили');
  assert.equal((await call('POST', '/api/auth/kep/choose', { body: { token: 'подправен', userId: 'admin@x.bg' } })).status, 400);
  const chosen = await call('POST', '/api/auth/kep/choose', { body: { token: choice.data.token, userId: 'admin@x.bg' } });
  assert.equal(chosen.status, 200);
  assert.match(chosen.headers.get('set-cookie'), /__Host-bc_session=/);
  assert.equal((await call('DELETE', '/api/me/kep', { as: 'admin@x.bg' })).status, 200);
  const stale = await call('POST', '/api/auth/kep/choose', { body: { token: choice.data.token, userId: 'admin@x.bg' } });
  assert.equal(stale.status, 401, 'след развързване изборът не важи');

  const forged = await signed(call, 'login', { key: keys.other.privateKey });
  assert.equal((await call('POST', '/api/auth/kep', { body: forged })).status, 422, 'подпис с друг ключ');
  const swapped = await signed(call, 'login');
  swapped.contents = toB64(new TextEncoder().encode('{"purpose":"login"}'));
  assert.equal((await call('POST', '/api/auth/kep', { body: swapped })).status, 400, 'други данни от подписаните');
  const wrongPurpose = await signed(call, 'link', { as: 'user@x.bg' });
  assert.equal((await call('POST', '/api/auth/kep', { body: wrongPurpose })).status, 400, 'заявка за свързване не става за вход');
  const strangerLogin = await call('POST', '/api/auth/kep', { body: await signed(call, 'login', { cert: STRANGER, key: keys.other.privateKey }) });
  assert.equal(strangerLogin.status, 401);
  assert.match(strangerLogin.data.error.message, /националния списък/);

  assert.equal((await call('DELETE', '/api/me/kep', { as: 'user@x.bg' })).status, 200);
  assert.equal((await call('POST', '/api/auth/kep', { body: await signed(call, 'login') })).status, 401, 'след развързване');
});

test('подпис на PDF: подписани атрибути с хеша на документа, CMS с веригата и отчет за проверката', async () => {
  const { call } = app();
  const digest = toB64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('%PDF-1.7 тест'))));
  assert.equal((await call('POST', '/api/kep/prepare', { body: { purpose: 'pdf', digest, chain: [USER] } })).status, 401);
  const body = await signed(call, 'pdf', { as: 'user@x.bg', body: { digest } });
  const res = await call('POST', '/api/kep/sign', { as: 'user@x.bg', body });
  assert.equal(res.status, 200);
  assert.equal(res.data.report.qualified, true);
  const info = pkijs.ContentInfo.fromBER(fromB64(res.data.cms));
  assert.equal(info.contentType, '1.2.840.113549.1.7.2');
  const sd = new pkijs.SignedData({ schema: info.content });
  assert.equal(sd.certificates.length, 1);
  const si = sd.signerInfos[0];
  const md = si.signedAttrs.attributes.find((a) => a.type === '1.2.840.113549.1.9.4').values[0].valueBlock.valueHexView;
  assert.equal(toB64(md), digest, 'хешът на PDF е в messageDigest');
  assert.ok(si.signedAttrs.attributes.some((a) => a.type === '1.2.840.113549.1.9.16.2.47'), 'signingCertificateV2 (PAdES)');
  assert.equal(await verifyBissSignature(USER, fromB64(body.contents), toB64(si.signature.valueBlock.valueHexView)), true);
  // Атрибутите в CMS трябва да са байт по байт подписаните, иначе четците на PDF отчитат невалиден подпис.
  const reencoded = new Uint8Array(si.signedAttrs.toSchema().toBER());
  reencoded[0] = 0x31;
  assert.deepEqual(reencoded, fromB64(body.contents));
  assert.equal((await call('POST', '/api/kep/sign', { as: 'admin@x.bg', body })).status, 403, 'заявката е на друг потребител');
  assert.equal((await call('POST', '/api/kep/prepare', { as: 'user@x.bg', body: { purpose: 'pdf', digest: 'abc', chain: [USER] } })).status, 422);
});

test('сървърният сертификат се пази криптиран; Let’s Encrypt проверката минава през Worker-а', async () => {
  const env = { MS_CERT_PRIVATE_KEY: 'тайна' };
  const box = await encryptServerCert(env, SERVER);
  assert.ok(!box.includes(SERVER.key.slice(0, 40)));
  assert.deepEqual(await decryptServerCert(env, box), SERVER);
  await assert.rejects(decryptServerCert({ MS_CERT_PRIVATE_KEY: 'друга' }, box));
  const { call } = app();
  const r = await call('GET', '/.well-known/acme-challenge/abcdefghijkl');
  assert.equal(r.status, 200);
  assert.equal(new TextDecoder().decode(r.data), 'abcdefghijkl.thumb-123');
});

test('КРС не отговаря: ползва се копието на списъка от SharePoint', async () => {
  const { loadTrustedList } = await import('../src/kep.js');
  let saved = null;
  const backup = { get: async () => saved, put: async (l) => { saved = l; } };
  resetTrustedListCache();
  const live = await loadTrustedList(fetchImpl, { cache: null, backup });
  assert.equal(live.tsps.length, 1);
  assert.ok(saved, 'копието е записано');
  resetTrustedListCache();
  const down = async () => { throw new Error('connect timeout'); };
  const fromBackup = await loadTrustedList(down, { cache: null, backup });
  assert.equal(fromBackup.stale, true);
  assert.equal(fromBackup.tsps[0].name, 'Тест Доставчик АД');
  resetTrustedListCache();
  await assert.rejects(loadTrustedList(down, { cache: null }), /не е наличен/);
});

// Органите на B-Trust са с RSA ключове с необичаен публичен експонент (38825, 52221). WebCrypto в
// Cloudflare Workers ги отказва, затова RSA подписите се проверяват без него (rsaPkcs1Verify).
test('верига на B-Trust: RSA ключ с публичен експонент, различен от 65537', async () => {
  const { readFileSync } = await import('node:fs');
  const { rsaPkcs1Verify, parseCert, validateChain } = await import('../src/kep.js');
  const bt = JSON.parse(readFileSync(new URL('./fixtures/btrust-qualified.json', import.meta.url), 'utf8'));
  const op = parseCert(bt.operational);
  const root = parseCert(bt.root);
  assert.notEqual(new Uint8Array(root.subjectPublicKeyInfo.parsedKey.publicExponent.valueBlock.valueHexView).join(), '1,0,1');
  const sig = new Uint8Array(op.signatureValue.valueBlock.valueHexView);
  assert.equal(await rsaPkcs1Verify(root, 'SHA-256', op.tbsView, sig), true);
  const bad = sig.slice();
  bad[bad.length - 1] ^= 1;
  assert.equal(await rsaPkcs1Verify(root, 'SHA-256', op.tbsView, bad), false);
  assert.equal(await rsaPkcs1Verify(op, 'SHA-256', op.tbsView, sig), false, 'друг ключ');

  const list = { tsps: [{ name: 'БОРИКА АД', services: [{ name: 'B-Trust Root Qualified CA', status: 'granted', certs: [bt.root] }] }] };
  const report = await validateChain([bt.operational], { trustedList: list, ocsp: false, now: new Date('2026-12-07') });
  assert.equal(report.provider?.name, 'БОРИКА АД', 'веригата стига до органа от списъка');
});

// PDF с място за подписа, както го прави браузърът: ByteRange с числа с фиксирана ширина и <00…> за CMS.
function placeholderPdf(slot = 8192) {
  const pad = (n) => String(n).padStart(10, '0');
  const build = (b, c, d) => `%PDF-1.7\n1 0 obj << /Type /Sig /ByteRange [0 ${pad(b)} ${pad(c)} ${pad(d)}] /Contents <${'0'.repeat(slot * 2)}> >>\nendobj\n%%EOF\n`;
  const probe = build(0, 0, 0);
  const start = probe.indexOf('<0');
  const end = start + slot * 2 + 2;
  const bytes = new TextEncoder().encode(build(start, end, probe.length - end));
  const covered = new Uint8Array(start + bytes.length - end);
  covered.set(bytes.subarray(0, start), 0);
  covered.set(bytes.subarray(end), start);
  return { bytes, start, covered };
}

test('подписан документ: пази се веднъж при документа, сваля се и се изпраща същият файл', async () => {
  resetTrustedListCache();
  resetServerCertCache();
  const { call, store } = setup({}, { fetchImpl, mail: true, env: { BISS_SERVER_JSON: JSON.stringify(SERVER) } });
  const draft = await call('POST', '/api/documents', { as: 'user@x.bg', body: { docType: 'Фактура', companyId: 'CO-1', lines: [{ name: 'Услуга', qty: 1, price: 10, vatRate: 20 }] } });
  const id = draft.data.id;
  await call('POST', `/api/documents/${id}/issue`, { as: 'user@x.bg' });
  const pdf = placeholderPdf();
  const digest = toB64(new Uint8Array(await crypto.subtle.digest('SHA-256', pdf.covered)));
  const body = await signed(call, 'pdf', { as: 'user@x.bg', body: { digest, ref: id } });
  const done = (await call('POST', '/api/kep/sign', { as: 'user@x.bg', body })).data;
  assert.ok(done.receipt, 'разписка за запазване');
  const hex = [...fromB64(done.cms)].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
  const final = pdf.bytes.slice();
  final.set(new TextEncoder().encode(hex), pdf.start + 1);
  const put = (bytes, receipt = done.receipt, as = 'user@x.bg', docId = id) => call('PUT', `/api/documents/${docId}/signed?receipt=${encodeURIComponent(receipt)}`, { as, raw: bytes, type: 'application/pdf' });

  const tampered = final.slice();
  tampered[10] ^= 1;
  assert.equal((await put(tampered)).status, 422, 'променен PDF');
  const wrongCms = final.slice();
  wrongCms[pdf.start + 40] = wrongCms[pdf.start + 40] === 0x41 ? 0x42 : 0x41;
  assert.equal((await put(wrongCms)).status, 422, 'друг подпис');
  assert.equal((await put(final, 'x.y')).status, 400, 'подправена разписка');
  assert.equal((await put(final, done.receipt, 'admin@x.bg')).status, 403, 'разписката е на друг потребител');
  assert.equal((await put(final, done.receipt, 'viewer@x.bg')).status, 403, 'наблюдател не записва');
  assert.equal((await call('GET', `/api/documents/${id}/signed`, { as: 'user@x.bg' })).status, 404);

  const saved = await put(final);
  assert.equal(saved.status, 200);
  assert.equal(saved.data.signedBy, 'Иван Петров Иванов');
  assert.ok(saved.data.signedAt);
  assert.equal(saved.data.signedFileId, undefined, 'ID на файла не излиза навън');
  assert.equal((await put(final)).status, 409, 'подписва се веднъж');
  const got = await call('GET', `/api/documents/${id}/signed`, { as: 'viewer@x.bg' });
  assert.deepEqual(got.data, final);

  const sent = await call('POST', `/api/documents/${id}/send`, { as: 'user@x.bg', body: { to: 'klient@firma.bg', pdf: '' } });
  assert.equal(sent.status, 200);
  const mail = (store.sentMail || store.parent?.sentMail).at(-1);
  assert.match(mail.attachments[0].name, /подписан с КЕП/);
  assert.deepEqual(mail.attachments[0].bytes, final);
});

// --- Подаване към НАП през публичното API ---

test('НАП API: ключът е шифрован, подписът на файловете е PKCS#7, заявката е по документацията', async () => {
  const sent = [];
  const napFetch = async (url, init) => {
    if (String(url).startsWith('https://public-api.nra.bg/')) {
      sent.push({ url: String(url), auth: init.headers.authorization, body: JSON.parse(init.body) });
      if (String(url).endsWith('/result')) {
        const html = btoa(String.fromCharCode(...new TextEncoder().encode('<!-- x --><table><tr><td>Подадената от Вас Декларация е приета.</td></tr></table>')));
        return Response.json({ entryNumber: '30E000000001', entryDate: '2026-11-14', base64FullHtmlResultInfo: html });
      }
      return Response.json({ entryNumber: '30E000000001', entryDate: '2026-11-14', documentId: 1 });
    }
    return fetchImpl(url, init);
  };
  resetTrustedListCache();
  resetServerCertCache();
  const { call, store } = setup({}, { fetchImpl: napFetch, env: { BISS_SERVER_JSON: JSON.stringify(SERVER) } });
  const KEY = 'eyJhbGciOiJSUzI1NiJ9.test-key-for-nap.signature-1234';

  // Настройки: само администратор; ключът не се връща и не стои в явен вид.
  assert.equal((await call('PUT', '/api/org/nap', { as: 'user@x.bg', body: { testKey: KEY } })).status, 403);
  assert.equal((await call('PUT', '/api/org/nap', { as: 'admin@x.bg', body: { testKey: 'къс' } })).status, 422);
  const saved = await call('PUT', '/api/org/nap', { as: 'admin@x.bg', body: { env: 'test', testKey: `Bearer ${KEY}` } });
  assert.deepEqual(saved.data, { env: 'test', test: '••••1234', prod: '' });
  const [org] = await store.find('orgs', 'id', 'ORG-A');
  assert.ok(org.napKeys && !org.napKeys.includes('test-key'), 'шифрован');
  assert.deepEqual((await call('GET', '/api/data', { as: 'viewer@x.bg' })).data.nap, { env: 'test', test: '••••1234', prod: '' });

  // Подаване на обр. 1 и обр. 6: хешът на всеки файл → подписани атрибути → „BISS“ → PKCS#7.
  const d1 = new TextEncoder().encode('ред 1\r\nред 2\r\n');
  const d6 = new TextEncoder().encode('ред 1\r\n');
  const digest = async (b) => toB64(new Uint8Array(await crypto.subtle.digest('SHA-256', b)));
  assert.equal((await call('POST', '/api/nap/prepare', { as: 'viewer@x.bg', body: { chain: [USER], digests: [await digest(d1)] } })).status, 403);
  const prep = (await call('POST', '/api/nap/prepare', { as: 'user@x.bg', body: { chain: [USER], digests: [await digest(d1), await digest(d6)] } })).data;
  assert.equal(prep.contents.length, 2);
  assert.equal(prep.signedContentsCert.length, 2);
  const signatures = await Promise.all(prep.contents.map((c) => biss(c)));
  const files = [{ name: 'D1.txt', docType: 'DEC_1', content: toB64(d1) }, { name: 'D6.txt', docType: 'DEC_6', content: toB64(d6) }];
  const base = { token: prep.token, contents: prep.contents, signatures, chain: [USER, CA], service: 'DEC_1_6', taxPeriodFrom: '10', taxPeriodTo: '10', year: 2026, insuranceFund: 0 };
  const tampered = await call('POST', '/api/nap/submit', { as: 'user@x.bg', body: { ...base, files: [{ ...files[0], content: toB64(new TextEncoder().encode('друго')) }, files[1]] } });
  assert.equal(tampered.status, 400, 'файлът е сменен след подписа');
  assert.equal((await call('POST', '/api/nap/submit', { as: 'user@x.bg', body: { ...base, files, taxPeriodFrom: '13' } })).status, 422);
  assert.equal(sent.length, 0);
  const res = await call('POST', '/api/nap/submit', { as: 'user@x.bg', body: { ...base, files } });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.entryNumber, '30E000000001');
  assert.equal(res.data.signerCert, undefined, 'сертификатът не се връща');
  const [req] = sent;
  assert.equal(req.url, 'https://public-api.nra.bg/declaration/api-declarations-test/');
  assert.equal(req.auth, `Bearer ${KEY}`);
  assert.deepEqual(
    [req.body.taxpayerPin, req.body.taxpayerPinType, req.body.userPin, req.body.userPinType, req.body.serviceDocumentType, req.body.taxPeriodFrom, req.body.year, req.body.insuranceFund],
    ['123456786', 'BUS_BULSTAT', '8001010000', 'IND_EGN', 'DEC_1_6', '10', '2026', 0],
  );
  assert.equal(req.body.userSignatureBase64, USER);
  assert.deepEqual(req.body.files.map((f) => [f.fileName, f.fileType, f.fileDocumentType, f.fileSize, f.numRecords]), [['D1.txt', 'txt', 'DEC_1', d1.length, 2], ['D6.txt', 'txt', 'DEC_6', d6.length, 1]]);
  // PKCS#7 detached: подписаните атрибути съдържат хеша на файла, подписът е с ключа на лицето.
  const cms = new pkijs.SignedData({ schema: pkijs.ContentInfo.fromBER(fromB64(req.body.files[0].base64EncodedPkcs7)).content });
  assert.equal(cms.encapContentInfo.eContent, undefined, 'detached');
  const ok = await cms.verify({ signer: 0, data: d1.buffer.slice(d1.byteOffset, d1.byteOffset + d1.length), trustedCerts: [cms.certificates[1]], checkChain: false });
  assert.equal(ok, true);

  // Повторно ползване на подписа не минава.
  assert.equal((await call('POST', '/api/nap/submit', { as: 'admin@x.bg', body: { ...base, files } })).status, 400, 'токенът е на друг потребител');

  // Резултат: по записа, със запазения сертификат; текстът се пази за списъка.
  const result = await call('POST', '/api/nap/result', { as: 'viewer@x.bg', body: { id: res.data.id } });
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.match(result.data.html, /приета/);
  assert.equal(result.data.summary, 'Подадената от Вас Декларация е приета.');
  assert.deepEqual(sent[1].body, { taxpayerPin: '123456786', taxpayerPinType: 'BUS_BULSTAT', userPin: '8001010000', userPinType: 'IND_EGN', userSignatureBase64: USER, documentId: 1, entryNumber: '30E000000001', entryDate: '2026-11-14' });
  // Ръчна проверка (тестовите случаи на НАП): по ID на документ.
  const manual = await call('POST', '/api/nap/result', { as: 'user@x.bg', body: { chain: [USER], documentId: '2' } });
  assert.equal(manual.status, 200);
  assert.equal(sent[2].body.documentId, 2);
  assert.equal((await call('POST', '/api/nap/result', { as: 'user@x.bg', body: { chain: [USER] } })).status, 422);
  const list = (await call('GET', '/api/data', { as: 'user@x.bg' })).data.napSubmissions;
  assert.equal(list.length, 1);
  assert.equal(list[0].resultSummary, 'Подадената от Вас Декларация е приета.');
  assert.deepEqual(list[0].fileNames.map((f) => f.records), [2, 1]);

  // Без ключ за реалната среда: ясно съобщение, без заявка към НАП.
  await call('PUT', '/api/org/nap', { as: 'admin@x.bg', body: { env: 'prod' } });
  const noKey = await call('POST', '/api/nap/result', { as: 'user@x.bg', body: { chain: [USER], documentId: '2' } });
  assert.equal(noKey.status, 409);
  assert.match(noKey.data.error.message, /API ключ/);
  assert.equal(sent.length, 3);
});

test('НАП API: грешките на НАП се превеждат', async () => {
  const { napErrorMessage, userPinOf, checkSubmission } = await import('../src/nap-api.js');
  assert.equal(napErrorMessage(401, { errorCode: 'MALFORMED_TOKEN' }), 'API ключът е невалиден. Проверете дали е копиран целият.');
  assert.equal(napErrorMessage(400, { errorCode: 'API_NEW_CODE', i18nMessage: 'Нещо' }), 'Нещо (API_NEW_CODE)');
  assert.deepEqual(userPinOf('PNOBG-8001010000'), { pin: '8001010000', type: 'IND_EGN' });
  assert.equal(userPinOf('NTRBG-204567890'), null);
  const xml = new TextEncoder().encode('<?xml version="1.0"?><a/>');
  assert.equal(checkSubmission({ service: 'DEC_ETZ62', files: [{ name: 'e.xml', docType: 'DEC_ETZ62', bytes: xml }] }).files[0].fileType, 'xml');
  assert.throws(() => checkSubmission({ service: 'DEC_ETZ62', files: [{ name: 'e.txt', docType: 'DEC_ETZ62', bytes: xml }] }), (e) => !!e.fields.DEC_ETZ62);
  assert.throws(() => checkSubmission({ service: 'DEC_HIGH_FISC_RISK', files: [{ name: 'e.xml', docType: 'DEC_FISC_RISK_X', bytes: xml }] }), (e) => !!e.fields.DEC_FISC_RISK);
  assert.equal(checkSubmission({ service: 'DEC_HIGH_FISC_RISK', files: [{ name: 'e.xml', docType: 'DEC_FISC_RISK_BG_BG', bytes: xml }] }).files[0].fileDocumentType, 'DEC_FISC_RISK_BG_BG');
});
