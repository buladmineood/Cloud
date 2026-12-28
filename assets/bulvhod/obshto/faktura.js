// Фактурата и кредитното известие като лист: един и същ на екрана, в PDF и в писмото.
import { qr } from './qr.js';
import { h } from '../kasa/src/html.js';
import { format } from '../kasa/src/pari.js';
import { pokazhiData as data } from '../kasa/src/dati.js';
import { PLANOVE } from '../abonament/src/abonament.js';
import { NIVA } from '../abonament/src/niva.js';
import { pokazhiIban } from '../abonament/src/firma.js';

const LOGO = new URL('../brand/logos/bulvhod-logo-color.svg', import.meta.url).href;
export const osnovanie = (nomer) => `Фактура ${nomer}`;

/** Данните за превода в европейския вид за QR код (EPC069-12), който банковите приложения четат. */
export const danniZaPrevod = ({ titulyar, iban, bic }, suma, nomer) => ['BCD', '002', '1', 'SCT', bic, titulyar.slice(0, 70), iban, `EUR${Math.floor(suma / 100)}.${String(suma % 100).padStart(2, '0')}`, '', '', osnovanie(nomer)].join('\n');
const strana = (etiket, p, dds) => h`<div><p class="s">${etiket}</p><p><b>${p.ime}</b></p><p>${p.adres}</p><p>${p.eik ? `ЕИК ${p.eik}` : 'Без ЕИК'}</p>${dds && h`<p>ДДС № ${dds}</p>`}<p>МОЛ ${p.mol}</p></div>`;

/** `i` е записаната фактура, `k` е кредитното известие към нея. */
export function listFaktura(i, k = null) {
  const { prodavach: p, kupuvach, smetka: s } = i.faktura, c = i.smetka, nomer = k?.nomer ?? i.faktura.nomer, den = k?.data ?? i.faktura.data;
  const red = (etiket, suma, kl = '') => h`<tr class="${kl}"><td>${etiket}</td><td class="n">${format(suma)}</td></tr>`;
  return h`<article class="list" id="list" data-predmet="Абонамент за БулВход"><header><img src="${LOGO}" alt="БулВход"></header>
  <h2>${k ? 'Кредитно известие' : 'Фактура'} ${nomer}</h2><p class="s">Оригинал${k && `. Към фактура ${i.faktura.nomer} от ${data(i.faktura.data)}`}</p>
  <div class="koloni"><div><p class="s">Дата на издаване</p><p><b>${data(den)}</b></p></div><div><p class="s">Дата на данъчното събитие</p><p><b>${data(den)}</b></p></div></div>
  <div class="koloni">${strana('Доставчик', p, p.ddsNomer)}${strana('Получател', kupuvach)}</div>
  <table><thead><tr><th>Услуга</th><th class="n">Количество</th><th class="n">Цена без ДДС</th><th class="n">Стойност</th></tr></thead><tbody><tr><td>Абонамент за БулВход, ${i.nivo ? `план „${NIVA[i.nivo].ime}“, ` : ''}${PLANOVE[i.plan].ime.toLowerCase()}<br><span class="s">${data(i.predi?.ot ?? i.ot)} до ${data(i.predi?.do ?? i.do)}${c.minimum && `. Най-малката сума за плана, ${c.obekti} ${c.obekti === 1 ? 'обект' : 'обекта'}`}</span></td><td class="n">${c.edinitsa === 'obekt' && !c.minimum ? `${c.obekti} ${c.obekti === 1 ? 'обект' : 'обекта'}` : '1 вход'}</td><td class="n">${format(c.minimum ?? c.tsena)}</td><td class="n">${format(c.redovno ?? c.osnova)}</td></tr></tbody></table>
  <table class="sbor"><tbody>${c.otstapka && red(`Отстъпка ${c.protsent}%`, -c.otstapka)}${red('Данъчна основа', c.osnova)}${red(`ДДС ${c.stavka}%`, c.danak)}${red(k ? 'Намаление общо' : 'За плащане', c.obshto, 'obshto')}</tbody></table>
  ${!c.stavka && h`<p>Основание за неначисляване на ДДС: ${p.osnovanie}</p>`}
  ${k ? h`<p>Основание за издаване: ${k.prichina}</p>` : h`<div class="kutiya"><div><p><b>Платете по банков път до ${data(i.padezh)}</b></p><p>Получател: ${s.titulyar}</p><p>Банка: ${s.banka}</p><p>IBAN: ${pokazhiIban(s.iban)}</p><p>BIC: ${s.bic}</p><p>Основание: ${osnovanie(nomer)}</p></div>${qr(danniZaPrevod(s, c.obshto, nomer), 'QR код с данните за превода')}</div>`}
  <p class="s">Съставил: ${k?.sastavitel ?? p.sastavitel}</p></article>`;
}
/** PDF от лист, който не се показва. */
export async function pdfNaFaktura(i, k = null, nastroyki = {}) {
  const { pdfOt } = await import('./pdf/dokument.js');
  const t = document.createElement('template');
  t.innerHTML = listFaktura(i, k).t;
  return pdfOt(t.content.firstElementChild, `${k ? 'Кредитно известие' : 'Фактура'} ${k?.nomer ?? i.faktura.nomer}`, nastroyki);
}
