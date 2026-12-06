// Сървърен сертификат за BISS (подписването с КЕП): Let's Encrypt за домейна на приложението.
// BISS приема заявки за подпис само ако са подписани със сертификат от доверена верига (не самоподписан).
// Проверката на домейна е HTTP-01 без състояние: Worker-ът отговаря на /.well-known/acme-challenge/<токен>
// с „<токен>.<ACME_THUMBPRINT>“, където ACME_THUMBPRINT е отпечатъкът на ACME акаунта (wrangler.toml).
// Сертификатът, ключът му и ключът на акаунта се пазят криптирани в SharePoint (BISS/server-cert.json).
//
//   node scripts/biss-cert.mjs            – издава или подновява (ако остават под 30 дни)
//   node scripts/biss-cert.mjs --force    – издава нов сега
//   node scripts/biss-cert.mjs --status   – показва състоянието
//
// Пуска се седмично от GitHub Actions (.github/workflows/biss-cert.yml). Тайната MS_CERT_PRIVATE_KEY
// се взема от средата или от worker/.dev.vars; с нея се криптира и файлът.
import { createHash, createPrivateKey, createPublicKey, X509Certificate } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import acme from 'acme-client';
import { BISS_FILE, decryptServerCert, encryptServerCert } from '../src/kep.js';
import { GraphStore } from '../src/store.js';

const devVars = new URL('../.dev.vars', import.meta.url);
const vars = existsSync(devVars)
  ? Object.fromEntries(readFileSync(devVars, 'utf8').split(/\r?\n/).filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => {
    const i = l.indexOf('=');
    return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^"|"$/g, '')];
  }))
  : {};
const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
const tomlVars = Object.fromEntries([...toml.matchAll(/^([A-Z_]+) = "(.*)"$/gm)].map((m) => [m[1], m[2]]));
const env = { ...tomlVars, MS_CERT_PRIVATE_KEY: process.env.MS_CERT_PRIVATE_KEY || vars.MS_CERT_PRIVATE_KEY };
if (!env.MS_CERT_PRIVATE_KEY) {
  console.error('Липсва MS_CERT_PRIVATE_KEY (в средата или в worker/.dev.vars).');
  process.exit(1);
}
const domain = new URL(env.APP_ORIGIN).hostname;
const store = new GraphStore(env);
const force = process.argv.includes('--force');

const b64url = (buf) => Buffer.from(buf).toString('base64url');
// Отпечатък на ключа на акаунта по RFC 7638.
function thumbprint(accountPem) {
  const jwk = createPublicKey(accountPem).export({ format: 'jwk' });
  const canonical = jwk.kty === 'EC' ? JSON.stringify({ crv: jwk.crv, kty: 'EC', x: jwk.x, y: jwk.y }) : JSON.stringify({ e: jwk.e, kty: 'RSA', n: jwk.n });
  return b64url(createHash('sha256').update(canonical).digest());
}
const pemCerts = (pem) => [...pem.matchAll(/-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/g)].map((m) => m[1].replace(/\s/g, ''));

const bytes = await store.downloadPath(BISS_FILE);
let state = bytes ? await decryptServerCert(env, new TextDecoder().decode(bytes)) : {};
const save = async (next) => {
  await store.uploadFile(BISS_FILE, new TextEncoder().encode(await encryptServerCert(env, next)), 'application/json');
  state = next;
};

if (!state.account) {
  await save({ ...state, account: (await acme.crypto.createPrivateRsaKey(2048)).toString() });
  console.log('Създаден е ACME акаунт.');
}
const thumb = thumbprint(state.account);

if (process.argv.includes('--status')) {
  console.log(`Домейн: ${domain}\nACME_THUMBPRINT: ${thumb}\nСертификат: ${state.chain?.length ? `валиден до ${state.notAfter}` : 'няма'}`);
  process.exit(0);
}
const daysLeft = state.notAfter ? (Date.parse(state.notAfter) - Date.now()) / 864e5 : -1;
if (!force && daysLeft > 30) {
  console.log(`Сертификатът е валиден още ${Math.floor(daysLeft)} дни (до ${state.notAfter}). Нищо за правене.`);
  process.exit(0);
}

// Worker-ът трябва вече да отговаря с този отпечатък, иначе Let's Encrypt няма да потвърди домейна.
const probe = await fetch(`https://${domain}/.well-known/acme-challenge/probe-${Date.now()}`).then((r) => (r.ok ? r.text() : '')).catch(() => '');
if (!probe.endsWith(`.${thumb}`)) {
  console.error(`Worker-ът още не отговаря на проверката на Let's Encrypt.\nСложете в worker/wrangler.toml:\n  ACME_THUMBPRINT = "${thumb}"\nи маршрута „${domain}/.well-known/acme-challenge/*“, качете Worker-а (npm run deploy) и пуснете скрипта отново.`);
  process.exit(2);
}

const client = new acme.Client({ directoryUrl: acme.directory.letsencrypt.production, accountKey: state.account });
const [key, csr] = await acme.crypto.createCsr({ commonName: domain, altNames: [domain] }, await acme.crypto.createPrivateRsaKey(2048));
const pem = await client.auto({
  csr,
  termsOfServiceAgreed: true,
  challengePriority: ['http-01'],
  // Отговорът се изчислява от Worker-а, затова тук няма какво да се публикува или маха.
  challengeCreateFn: async () => {},
  challengeRemoveFn: async () => {},
});
const chain = pemCerts(pem);
const leaf = new X509Certificate(Buffer.from(chain[0], 'base64'));
await save({
  ...state,
  domain,
  key: createPrivateKey(key).export({ type: 'pkcs8', format: 'der' }).toString('base64'),
  chain,
  notAfter: new Date(leaf.validTo).toISOString(),
  issuer: leaf.issuer.replace(/\n/g, ', '),
  issuedAt: new Date().toISOString(),
});
console.log(`Издаден сертификат за ${domain}: ${leaf.issuer.replace(/\n/g, ', ')}, валиден до ${state.notAfter}. Записан криптиран в SharePoint: ${BISS_FILE}.`);
