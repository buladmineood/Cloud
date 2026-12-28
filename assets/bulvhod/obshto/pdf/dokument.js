// Листът от екрана като PDF. Прави се в браузъра на човека: съдържанието не се праща никъде.
// Текстът е истински, а не снимка, за да може да се търси и да се чете от екранен четец.
const TUK = import.meta.url;
const W = 595.28, H = 841.89, L = 45, GORE = 42, DOLU = 58, SH = W - 2 * L;
const MASTILO = '#10294c', TIHO = '#4a5a75', LINIYA = '#ddd8cb', ZLATO = '#b5862a', FON = '#f3efe6';
const KOY = 'БУЛАДМИН ЕООД', KAKVO = 'БулВход, www.bulvhod.eu';

let gotovo = null;
/** Библиотеката и шрифтът са около половин мегабайт. Взимат се чак при първото сваляне. */
function podgotvi() {
  gotovo ??= (async () => {
    const vzemi = async (ime, kato) => { const r = await fetch(new URL(ime, TUK)); if (!r.ok) throw new Error(`${ime}: ${r.status}`); return r[kato](); };
    const skript = new Promise((da, ne) => {
      const el = document.createElement('script');
      el.src = new URL('pdfkit.js', TUK); el.onload = da; el.onerror = () => ne(new Error('pdfkit'));
      document.head.append(el);
    });
    const imena = ['latin-400', 'cyrillic-400', 'latin-700', 'cyrillic-700'];
    const [logo, , ...sh] = await Promise.all([vzemi('../../brand/logos/bulvhod-logo-color.svg', 'text'), skript, ...imena.map((x) => vzemi(`onest-${x}-normal.woff`, 'arrayBuffer'))]);
    return { PDF: window.PDFDocument, shriftove: imena.map((x, i) => [x, new Uint8Array(sh[i])]), logo: [...new DOMParser().parseFromString(logo, 'image/svg+xml').querySelectorAll('path')].map((p) => [p.getAttribute('d'), p.getAttribute('fill')]) };
  })().catch((g) => { gotovo = null; throw g; });
  return gotovo;
}

/** Думите в един елемент: { t, b, r, c } или { nov: true } за нов ред. */
function dumi(el, stil) {
  const izhod = [];
  const obhodi = (n, st) => {
    if (n.nodeType === 3) {
      const t = n.data, chasti = t.split(/[ \t\r\n]+/);
      chasti.forEach((x, i) => {
        if (i > 0) { const p = izhod.at(-1); if (p && !p.nov) p.sled = true; }
        const p = izhod.at(-1);
        if (x === 'г.' && p?.sled && /\d$/.test(p.t)) { p.t += '\u00a0г.'; p.sled = false; } // датата остава на един ред
        else if (x) izhod.push({ ...st, t: x });
      });
      return;
    }
    if (n.nodeType !== 1) return;
    if (n.tagName === 'BR') { izhod.push({ nov: true }); return; }
    const s2 = { ...st, ...(/^(B|STRONG)$/.test(n.tagName) && { b: true }), ...(n.classList.contains('s') && { r: st.r - 0.8, c: TIHO }) };
    n.childNodes.forEach((x) => obhodi(x, s2));
  };
  el.childNodes.forEach((x) => obhodi(x, { b: false, r: 9.5, c: MASTILO, ...stil }));
  return izhod;
}

/** `zaklyuchen: false` е за файл, който после се подписва с КЕП в Cloud: заключеният не се отваря за подпис.
 * @returns {Promise<Uint8Array>} */
export async function pdfOt(list, zaglavie, { zaklyuchen = true } = {}) {
  const { PDF, shriftove, logo } = await podgotvi();
  const kod = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const sega = new Date();
  const d = new PDF({
    size: 'A4', margin: 0, bufferPages: true, pdfVersion: '1.7', lang: 'bg-BG', displayTitle: true,
    // Отваря се без парола. Паролата на собственика не се пази никъде, затова никой не може да вдигне забраната с нея.
    ...(zaklyuchen && { ownerPassword: kod }),
    permissions: { printing: 'highResolution', copying: true, contentAccessibility: true, modifying: false, annotating: false, fillingForms: false, documentAssembly: false },
    info: { Title: zaglavie, Author: KOY, Creator: KAKVO, Producer: `${KOY}, ${KAKVO}`, Subject: list.dataset.predmet ?? 'Документ на етажна собственост', Keywords: 'БулВход, БУЛАДМИН, етажна собственост', CreationDate: sega, ModDate: sega },
  });
  const chasti = [], kray = new Promise((da, ne) => { d.on('data', (x) => chasti.push(x)); d.on('end', da); d.on('error', ne); });
  for (const [ime, x] of shriftove) d.registerFont(ime, x);
  const ima = {};
  for (const [ime] of shriftove) { d.font(ime); const f = d._font.font; ima[ime] = (k) => f.hasGlyphForCodePoint(k); }

  // ---- текст: знаците на кирилица и на латиница са в отделни шрифтове
  const pamet = new Map();
  function otryazatsi(t, b) {
    const kl = `${b ? 1 : 0}${t}`;
    if (pamet.has(kl)) return pamet.get(kl);
    const teg = b ? '700' : '400', r = [];
    for (let z of t.normalize('NFC')) {
      const k = z.codePointAt(0);
      let sh = r.at(-1)?.sh;
      if (!sh || !ima[sh](k)) sh = [`cyrillic-${teg}`, `latin-${teg}`].find((x) => ima[x](k));
      if (!sh) { z = z.normalize('NFD')[0]; sh = [`cyrillic-${teg}`, `latin-${teg}`].find((x) => ima[x](z.codePointAt(0))); }
      if (!sh) { z = '?'; sh = `latin-${teg}`; }
      if (r.at(-1)?.sh === sh) r.at(-1).t += z; else r.push({ sh, t: z });
    }
    pamet.set(kl, r);
    return r;
  }
  const shir = new Map();
  function shirina(t, b, r) {
    const kl = `${b ? 1 : 0}|${t}`;
    if (!shir.has(kl)) shir.set(kl, otryazatsi(t, b).reduce((s, x) => s + d.font(x.sh).fontSize(100).widthOfString(x.t), 0));
    return shir.get(kl) * r / 100;
  }
  /** Подрежда думите в редове. Дума, по-широка от мястото, се пренася по знак. */
  function redove(spisak, w) {
    const izhod = [];
    let red = [], sh = 0;
    const zatvori = () => { izhod.push({ dumi: red, w: sh, r: Math.max(9.5 - 0.8, ...red.map((x) => x.r)) }); red = []; sh = 0; };
    const slozhi = (x) => {
      const p = red.at(-1), mezh = p?.sled ? shirina(' ', p.b, p.r) : 0, sw = shirina(x.t, x.b, x.r);
      if (red.length && p.sled && sh + mezh + sw > w + 0.01) { zatvori(); return slozhi(x); }
      if (!red.length && sw > w && x.t.length > 1) {
        let n = x.t.length;
        while (n > 1 && shirina(x.t.slice(0, n), x.b, x.r) > w) n--;
        red.push({ ...x, t: x.t.slice(0, n), sled: true, x: 0 }); sh = w; zatvori();
        return slozhi({ ...x, t: x.t.slice(n) });
      }
      red.push({ ...x, x: sh + mezh }); sh += mezh + sw;
    };
    for (const x of spisak) { if (x.nov) zatvori(); else slozhi(x); }
    if (red.length || !izhod.length) zatvori();
    return izhod;
  }
  const visRed = (r) => r.r * 1.42;
  const visoko = (rr) => rr.reduce((s, r) => s + visRed(r), 0);
  function pishi(rr, x0, y, w, vdyasno = false) {
    for (const r of rr) {
      const x1 = vdyasno ? x0 + w - r.w : x0;
      // Съседните думи с еднакъв вид се пишат наведнъж, за да се търсят и копират като изречение.
      const kupove = [];
      for (const q of r.dumi) {
        const p = kupove.at(-1);
        if (p && p.b === q.b && p.r === q.r && p.c === q.c) p.t += (p.sled ? ' ' : '') + q.t; else kupove.push({ ...q });
        kupove.at(-1).sled = q.sled;
      }
      for (const q of kupove) {
        let x = x1 + q.x;
        for (const o of otryazatsi(q.t + (q.sled ? ' ' : ''), q.b)) {
          d.font(o.sh).fontSize(q.r).fillColor(q.c).text(o.t, x, y + (r.r - q.r) * 0.95, { lineBreak: false });
          x += d.widthOfString(o.t);
        }
      }
      y += visRed(r);
    }
    return y;
  }

  // ---- страници
  let y = GORE;
  const dno = H - DOLU;
  const nova = () => { d.addPage(); y = GORE; };
  const mestoZa = (v) => { if (y + v > dno && y > GORE) nova(); };
  const linia = (x1, y1, x2, debela = 0.6, tsvyat = LINIYA) => d.moveTo(x1, y1).lineTo(x2, y1).lineWidth(debela).strokeColor(tsvyat).stroke();

  function tekst(el, stil, predi, sled, zaedno = 0) {
    const d_ = dumi(el, stil);
    if (el.tagName === 'LI') d_.unshift({ t: '–', b: false, r: 9.5, c: MASTILO, sled: true });
    const rr = redove(d_, SH);
    if (y > GORE) y += predi;
    mestoZa(visRed(rr[0]) * Math.min(rr.length, 2) + zaedno);
    for (const r of rr) { mestoZa(visRed(r)); y = pishi([r], L, y, SH); }
    y += sled;
  }
  function tablitsa(t) {
    const PH = 5, PV = 2.5;
    const redovete = [...t.rows].map((tr) => {
      const glava = tr.parentElement.tagName === 'THEAD', kl = tr.classList, gl = kl.contains('grupa') || kl.contains('obshto') || glava;
      let k = 0;
      return { glava, obshto: kl.contains('obshto'), prazen: kl.contains('prazen'), kletki: [...tr.cells].map((c) => {
        const x = { ot: k, broy: c.colSpan, vdyasno: c.classList.contains('n'), navatre: kl.contains('red') && k === 0 ? 12 : 0, tseli: c.classList.contains('d') || c.classList.contains('n'), dumi: dumi(c, { b: gl, r: glava ? 8.7 : 9.5 }) };
        k += c.colSpan;
        return x;
      }) };
    });
    if (!redovete.length) return;
    const n = Math.max(...redovete.map((r) => r.kletki.reduce((s, c) => s + c.broy, 0)));
    const est = Array(n).fill(0), nay = Array(n).fill(0);
    for (const r of redovete) for (const c of r.kletki) if (c.broy === 1) {
      const pad = 2 * PH + c.navatre, e = Math.max(...redove(c.dumi, 1e6).map((x) => x.w)) + pad;
      est[c.ot] = Math.max(est[c.ot], e);
      nay[c.ot] = Math.max(nay[c.ot], c.tseli && !r.glava ? e : Math.min(e, 190, Math.max(0, ...c.dumi.filter((x) => !x.nov).map((x) => shirina(x.t, x.b, x.r))) + pad));
    }
    const sb = (a) => a.reduce((s, x) => s + x, 0);
    let shir_;
    if (sb(est) <= SH) {
      const chisla = est.map((_, i) => redovete.some((r) => r.kletki.some((c) => c.ot === i && c.vdyasno)));
      const svobodni = chisla.filter((x) => !x).length || n, dobavka = (SH - sb(est)) / svobodni;
      shir_ = est.map((x, i) => x + (chisla[i] && svobodni !== n ? 0 : dobavka));
    } else {
      const m = sb(nay), razl = est.map((x, i) => x - nay[i]);
      shir_ = m >= SH ? nay.map((x) => x * SH / m) : nay.map((x, i) => x + razl[i] * (SH - m) / sb(razl));
    }
    const otX = shir_.map((_, i) => L + sb(shir_.slice(0, i)));
    for (const r of redovete) {
      for (const c of r.kletki) { c.w = sb(shir_.slice(c.ot, c.ot + c.broy)) - 2 * PH - c.navatre; c.rr = redove(c.dumi, c.w); }
      r.v = Math.max(r.prazen ? 30 : 0, ...r.kletki.map((c) => visoko(c.rr) + 2 * PV));
    }
    const glavi = redovete.filter((r) => r.glava);
    const risuvay = (r) => {
      if (r.glava) d.rect(L, y, SH, r.v).fill(FON);
      if (r.obshto) linia(L, y, L + SH, 1.4, MASTILO);
      for (const c of r.kletki) pishi(c.rr, otX[c.ot] + PH + c.navatre, y + PV, c.w, c.vdyasno);
      y += r.v;
      if (!r.obshto) linia(L, y, L + SH);
    };
    redovete.forEach((r, i) => {
      const sledv = r.glava ? redovete[i + 1]?.v ?? 0 : 0;
      if (y + r.v + sledv > dno && y > GORE) { nova(); if (!r.glava) glavi.forEach(risuvay); }
      risuvay(r);
    });
    y += 6;
  }
  function podpisi(el) {
    const k = [...el.children], razst = 24, w = (SH - razst * (k.length - 1)) / k.length;
    mestoZa(62);
    y += 40;
    k.forEach((x, i) => { linia(L + i * (w + razst), y, L + i * (w + razst) + w, 0.7, '#85806f'); pishi(redove(dumi(x, { r: 9 }), w), L + i * (w + razst), y + 4, w); });
    y += 24;
  }
  /** Текст един до друг: всяко дете е колона от абзаци. */
  const abzatsi = (el, w) => [...el.children].map((p) => redove(dumi(p, p.classList.contains('s') ? { r: 8.7, c: TIHO } : {}), w));
  function koloni(el) {
    const k = [...el.children], razst = 24, w = (SH - razst * (k.length - 1)) / k.length, vs = k.map((x) => abzatsi(x, w));
    const v = Math.max(...vs.map((a) => a.reduce((s, rr) => s + visoko(rr) + 1.5, 0)));
    y += 8;
    mestoZa(v);
    vs.forEach((a, i) => { let yy = y; for (const rr of a) yy = pishi(rr, L + i * (w + razst), yy, w) + 1.5; });
    y += v + 10;
  }
  /** Кутията за плащане: вляво текст, вдясно QR код. */
  function kutiya(el) {
    const svg = el.querySelector('svg'), q = svg ? 92 : 0, p = 14, w = SH - 9 - 3 * p - q, a = abzatsi(el.firstElementChild, w);
    const v = Math.max(q, a.reduce((s, rr) => s + visoko(rr) + 2, 0)) + 2 * p;
    y += 8;
    mestoZa(v);
    d.rect(L, y, SH, v).fill(FON);
    d.rect(L, y, 9, v).fill(ZLATO);
    let yy = y + p;
    for (const rr of a) yy = pishi(rr, L + 9 + p, yy, w) + 2;
    if (svg) {
      const n = svg.viewBox.baseVal?.width || Number(svg.getAttribute('viewBox').split(' ')[2]), x = L + SH - p - q;
      d.rect(x, y + p, q, q).fill('#ffffff');
      d.save().translate(x + 6, y + p + 6).scale((q - 12) / n).path(svg.querySelector('path').getAttribute('d')).fill('#000000');
      d.restore();
    }
    y += v + 12;
  }
  function glava(el) {
    const m = 128 / 286;
    d.save().translate(L, y).scale(m);
    for (const [put, tsvyat] of logo) d.path(put).fill(tsvyat);
    d.restore();
    const p = el.querySelector('p'), rr = p ? redove(dumi(p, { r: 9, c: TIHO }), 230) : [];
    const kr = pishi(rr, L + SH - 230, y, 230);
    y = Math.max(y + 56 * m, kr) + 10;
    d.rect(L, y, SH, 4).fill(ZLATO);
    y += 18;
  }
  function blok(el) {
    for (const x of el.children) {
      if (x.tagName === 'HEADER') glava(x);
      else if (x.tagName === 'H2') tekst(x, { b: true, r: 15 }, 0, 3, 40);
      else if (x.tagName === 'H3') tekst(x, { b: true, r: 11 }, 12, 4, 46);
      else if (x.tagName === 'P') tekst(x, x.classList.contains('s') ? { r: 8.7, c: TIHO } : {}, 0, 5);
      else if (x.tagName === 'LI') tekst(x, {}, 0, 3);
      else if (x.tagName === 'TABLE') tablitsa(x);
      else if (x.classList.contains('podpisi')) podpisi(x);
      else if (x.classList.contains('koloni')) koloni(x);
      else if (x.classList.contains('kutiya')) kutiya(x);
      else blok(x);
    }
  }
  blok(list);

  // ---- подът на всяка страница
  const { count } = d.bufferedPageRange();
  const koga = new Intl.DateTimeFormat('bg-BG', { timeZone: 'Europe/Sofia', dateStyle: 'short', timeStyle: 'short' }).format(sega);
  const red = (t) => redove([{ t, b: false, r: 7.8, c: TIHO }], 1e6);
  for (let i = 0; i < count; i++) {
    d.switchToPage(i);
    linia(L, H - 40, L + SH);
    pishi(red(`Създаден с ${KAKVO} на ${koga}`), L, H - 33, SH);
    pishi(red(`Страница ${i + 1} от ${count}`), L, H - 33, SH, true);
  }
  d.end();
  await kray;
  return new Uint8Array(await new Blob(chasti).arrayBuffer());
}
