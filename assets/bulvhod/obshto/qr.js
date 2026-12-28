// QR код като SVG. Прави се в браузъра.
import qrcode from './qr/qrcode.js';
import { Html, esc } from '../kasa/src/html.js';

export function qr(tekst, etiket) {
  qrcode.stringToBytes = (t) => [...new TextEncoder().encode(t)];
  const q = qrcode(0, 'M');
  q.addData(tekst);
  q.make();
  const n = q.getModuleCount();
  let put = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) { let w = 1; while (x + w < n && q.isDark(y, x + w)) w++; put += `M${x} ${y}h${w}v1h-${w}z`; x += w; }
  return new Html(`<svg class="qr" viewBox="0 0 ${n} ${n}" role="img" aria-label="${esc(etiket)}"><path d="${put}"/></svg>`);
}
