// Датите са текст „ГГГГ-ММ-ДД“ по българско време, периодите са „ГГГГ-ММ“.

const MESETSI = ['януари', 'февруари', 'март', 'април', 'май', 'юни', 'юли', 'август', 'септември', 'октомври', 'ноември', 'декември'];

let fiksiran = null; // само демонстрацията спира часовника, за да са верни измислените ѝ дати
export const spriChasovnika = (ms) => { fiksiran = ms; };
export const sega = () => fiksiran ?? Date.now();
export const dnesVSofia = (x = new Date(sega())) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Sofia', year: 'numeric', month: '2-digit', day: '2-digit' }).format(x);

export function validnaData(d) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d ?? '')) return false;
  const x = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(x.getTime()) && x.toISOString().slice(0, 10) === d;
}
export const validenPeriod = (p) => /^\d{4}-(0[1-9]|1[0-2])$/.test(p ?? '');

export const periodNa = (data) => data.slice(0, 7);
export function posledenDen(period) {
  const [g, m] = period.split('-').map(Number);
  return `${period}-${String(new Date(Date.UTC(g, m, 0)).getUTCDate()).padStart(2, '0')}`;
}
export function sledvasht(period) {
  const [g, m] = period.split('-').map(Number);
  return m === 12 ? `${g + 1}-01` : `${g}-${String(m + 1).padStart(2, '0')}`;
}

export const pokazhiData = (d) => d.split('-').reverse().join('.') + ' г.';
export const pokazhiPeriod = (p) => `${MESETSI[Number(p.slice(5)) - 1]} ${p.slice(0, 4)} г.`;
/** Миг в милисекунди → „25.12.2026 г., 19:40 ч.“ по българско време. */
export function pokazhiChas(ms) {
  const x = new Date(ms);
  return `${pokazhiData(dnesVSofia(x))}, ${new Intl.DateTimeFormat('bg-BG', { timeZone: 'Europe/Sofia', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(x).replace(/[^\d:]/g, '')} ч.`;
}
