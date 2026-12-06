// Демо за КЕП (DEV_KEP=1 npm run dev): тестов доставчик в „националния списък“, сертификат на лице
// и сървърен сертификат за BISS. Ключът на лицето се записва в dev/.kep-user.json, за да може тест в
// браузъра да играе ролята на BISS. Нищо от това не е истински сертификат.
import { writeFileSync } from 'node:fs';
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';
import { TSL_URL, toB64 } from '../src/kep.js';

const RSA = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
const rdn = (pairs) => {
  const n = new pkijs.RelativeDistinguishedNames();
  for (const [type, value] of pairs) n.typesAndValues.push(new pkijs.AttributeTypeAndValue({ type, value: ['2.5.4.5', '2.5.4.6'].includes(type) ? new asn1js.PrintableString({ value }) : new asn1js.Utf8String({ value }) }));
  return n;
};
let serial = 7000;
async function cert({ subject, issuer, issuerKey, keys, ca }) {
  const c = new pkijs.Certificate();
  c.version = 2;
  c.serialNumber = new asn1js.Integer({ value: serial++ });
  c.subject = rdn(subject);
  c.issuer = rdn(issuer || subject);
  c.notBefore.value = new Date(Date.now() - 864e5);
  c.notAfter.value = new Date(Date.now() + 365 * 864e5);
  await c.subjectPublicKeyInfo.importKey(keys.publicKey);
  const ski = new Uint8Array(await crypto.subtle.digest('SHA-1', c.subjectPublicKeyInfo.subjectPublicKey.valueBlock.valueHexView));
  c.extensions = [
    new pkijs.Extension({ extnID: '2.5.29.19', critical: true, extnValue: new pkijs.BasicConstraints({ cA: !!ca }).toSchema().toBER(false) }),
    new pkijs.Extension({ extnID: '2.5.29.15', critical: true, extnValue: new asn1js.BitString({ valueHex: new Uint8Array([ca ? 0x06 : 0xc0]).buffer, unusedBits: ca ? 1 : 6 }).toBER(false) }),
    new pkijs.Extension({ extnID: '2.5.29.14', extnValue: new asn1js.OctetString({ valueHex: ski }).toBER(false) }),
  ];
  if (!ca) c.extensions.push(new pkijs.Extension({ extnID: '1.3.6.1.5.5.7.1.3', extnValue: new pkijs.QCStatements({ values: [new pkijs.QCStatement({ id: '0.4.0.1862.1.1' }), new pkijs.QCStatement({ id: '0.4.0.1862.1.4' })] }).toSchema().toBER(false) }));
  await c.sign((issuerKey || keys.privateKey), 'SHA-256');
  return toB64(c.toSchema(true).toBER());
}

export async function kepFixture(file) {
  const ca = await crypto.subtle.generateKey(RSA, true, ['sign', 'verify']);
  const user = await crypto.subtle.generateKey(RSA, true, ['sign', 'verify']);
  const server = await crypto.subtle.generateKey(RSA, true, ['sign', 'verify']);
  const caName = [['2.5.4.6', 'BG'], ['2.5.4.10', 'Демо Доставчик АД'], ['2.5.4.3', 'Demo Qualified CA']];
  const caCert = await cert({ subject: caName, keys: ca, ca: true });
  const userCert = await cert({ subject: [['2.5.4.6', 'BG'], ['2.5.4.3', 'Демо Администратор'], ['2.5.4.5', 'PNOBG-8001010000']], issuer: caName, issuerKey: ca.privateKey, keys: user });
  const serverCert = await cert({ subject: [['2.5.4.3', 'localhost']], keys: server });
  const tsl = `<TrustServiceStatusList><SchemeInformation><ListIssueDateTime>${new Date().toISOString()}</ListIssueDateTime></SchemeInformation><TrustServiceProvider><TSPInformation><TSPName><Name xml:lang="bg">Демо Доставчик АД</Name><Name xml:lang="en">Demo Provider</Name></TSPName></TSPInformation><TSPServices><TSPService><ServiceInformation><ServiceTypeIdentifier>http://uri.etsi.org/TrstSvc/Svctype/CA/QC</ServiceTypeIdentifier><ServiceName><Name xml:lang="en">Demo Qualified CA</Name></ServiceName><ServiceDigitalIdentity><DigitalId><X509Certificate>${caCert}</X509Certificate></DigitalId></ServiceDigitalIdentity><ServiceStatus>http://uri.etsi.org/TrstSvc/TrustedList/Svcstatus/granted</ServiceStatus><StatusStartingTime>2024-01-01T00:00:00Z</StatusStartingTime></ServiceInformation></TSPService></TSPServices></TrustServiceProvider></TrustServiceStatusList>`;
  writeFileSync(file, JSON.stringify({ chain: [userCert, caCert], key: await crypto.subtle.exportKey('jwk', user.privateKey) }));
  return {
    serverJson: JSON.stringify({ key: toB64(await crypto.subtle.exportKey('pkcs8', server.privateKey)), chain: [serverCert] }),
    fetchImpl: (url, init) => (url === TSL_URL ? Promise.resolve(new Response(tsl, { headers: { 'content-type': 'application/xml' } })) : fetch(url, init)),
  };
}
