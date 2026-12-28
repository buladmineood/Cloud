// Всички суми са цели евроцентове. Никъде в касата няма дробни евро.

export function format(centove) {
  const znak = centove < 0 ? '−' : '';
  const a = Math.abs(centove);
  const evro = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
  return `${znak}${evro},${String(a % 100).padStart(2, '0')}\u00a0€`;
}

/** „32,43“, „32.43“ или „1 250“ → центове. Връща null, ако записът не е еднозначен. */
export function procheti(tekst) {
  const t = String(tekst ?? '').replace(/[\s\u00a0€]/g, '');
  const m = /^(\d{1,8})(?:[.,](\d{1,2}))?$/.exec(t);
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null;
}

export const sbor = (spisak, f = (x) => x) => spisak.reduce((s, x) => s + f(x), 0);

/**
 * Дели цели центове по точни дроби така, че сборът да е точно `obshto`.
 * dyalove: числители (BigInt) при общ знаменател. Остатъчните центове отиват
 * при най-големите отрязани части, а при равенство по реда на обектите.
 */
export function razdeli(obshto, dyalove) {
  const vsichko = dyalove.reduce((s, d) => s + d, 0n);
  if (vsichko <= 0n) throw new Error('Няма между кого да се разпредели сумата.');
  const redove = dyalove.map((d, i) => {
    const p = BigInt(obshto) * d;
    return { i, tsyalo: Number(p / vsichko), ostatak: p % vsichko };
  });
  let ostavat = obshto - sbor(redove, (r) => r.tsyalo);
  const red = [...redove].sort((a, b) => (a.ostatak === b.ostatak ? a.i - b.i : a.ostatak > b.ostatak ? -1 : 1));
  for (const r of red) {
    if (ostavat === 0) break;
    r.tsyalo += 1;
    ostavat -= 1;
  }
  return redove.map((r) => r.tsyalo);
}
