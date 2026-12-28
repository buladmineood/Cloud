// Малки помощници за екраните. Всяка стойност се екранира, освен готовите парчета от h``
export class Html { constructor(t) { this.t = t; } toString() { return this.t; } }
export const esc = (x) => String(x).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const parche = (x) => (x instanceof Html ? x.t : Array.isArray(x) ? x.map(parche).join('') : x === false || x == null ? '' : esc(x));
export const h = (s, ...v) => new Html(s.reduce((a, t, i) => a + parche(v[i - 1]) + t));
export const $ = (sel, kade = document) => kade.querySelector(sel);

const IKONI = { ok: 'M5 13l4 4L19 7', zle: 'M12 8v5m0 3.5v.01M12 3l10 18H2z', chaka: 'M12 7v5l3 2m6-2a9 9 0 11-18 0 9 9 0 0118 0z' };
export const znak = (vid, t) => h`<span class="znak ${vid}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${IKONI[vid]}"/></svg>${t}</span>`;
export const opts = (dvoyki, izbran) => dvoyki.map(([k, t]) => h`<option value="${k}" ${k === izbran ? 'selected' : ''}>${t}</option>`);
