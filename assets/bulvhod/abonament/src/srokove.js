// Срокове по дати „ГГГГ-ММ-ДД“. Месецът се брои от деня, в който започва абонаментът.

export function dobaviDni(data, dni) {
  const d = new Date(`${data}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dni);
  return d.toISOString().slice(0, 10);
}
export const dniMezhdu = (ot, kam) => Math.round((Date.parse(`${kam}T00:00:00Z`) - Date.parse(`${ot}T00:00:00Z`)) / 86400000);

/** Същият ден след `meseci` месеца. Ако го няма (31 февруари), взима последния ден на месеца. */
export function dobaviMesetsi(data, meseci, den = Number(data.slice(8))) {
  const [g, m] = data.split('-').map(Number);
  const posleden = new Date(Date.UTC(g, m - 1 + meseci + 1, 0));
  posleden.setUTCDate(Math.min(den, posleden.getUTCDate()));
  return posleden.toISOString().slice(0, 10);
}

/** Последният ден на период, който започва на `ot`. `den` пази първоначалния ден: 31.01 → 28.02 → 31.03. */
export const krayNaPeriod = (ot, meseci, den) => dobaviDni(dobaviMesetsi(ot, meseci, den), -1);
