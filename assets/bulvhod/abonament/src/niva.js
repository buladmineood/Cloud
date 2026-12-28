// Плановете според функциите. Цените им се сменят от операторския панел, а какво влиза в тях е тук.
export const NIVA = {
  osnoven: { ime: 'Основен', za: 'Малък вход, който се управлява от съсед' },
  razshiren: { ime: 'Разширен', za: 'Вход с наематели, договори и ремонти' },
  profesionalen: { ime: 'Професионален', za: 'Управител с няколко входа' },
};
const BEZ = Infinity;
/** Колко може да се ползва всяка функция: 0 е „няма я“, BEZ е без ограничение. `ime` е за съобщението при отказ. */
export const FUNKTSII = {
  kontragenti: { ime: 'Контрагенти', broy: [5, 20, BEZ] },
  naemi: { ime: 'Договори за наем', broy: [1, 10, BEZ] },
  ankety: { ime: 'Анкети по едно и също време', broy: [1, BEZ, BEZ] },
  saorazheniya: { ime: 'Съоръжения в графика за поддръжка', broy: [3, BEZ, BEZ] },
  pomoshtnitsi: { ime: 'Помощници на домоуправителя', broy: [1, 3, BEZ] },
  avtomatichno: { ime: 'Автоматични напомняния по имейл', broy: [0, BEZ, BEZ] },
  zaemane: { ime: 'Заемане на общи помещения по час', broy: [0, BEZ, BEZ] },
  prenaem: { ime: 'Преотдадени помещения', broy: [0, BEZ, BEZ] },
  prevodi: { ime: 'Разпознаване на банкови преводи', broy: [0, BEZ, BEZ] },
  oferti: { ime: 'Сравняване на оферти', broy: [0, BEZ, BEZ] },
  izchisleniya: { ime: 'Бюджет и изчисления', broy: [0, BEZ, BEZ] },
  srokove: { ime: 'Срокове и задачи в деловодството', broy: [0, BEZ, BEZ] },
  mnogo: { ime: 'Общо табло за много входове', broy: [0, 0, BEZ] },
};
/** Във всеки план: това, което законът иска от входа, и сигурността. */
export const VAV_VSEKI = ['Каса, такси, два фонда и отчети', 'Книга, декларации и община', 'Общи събрания и протоколи', 'Сигнали и QR стикери', 'Дневник на документите', 'Документ за липса на задължения', 'Календар и писма за събития', 'Известия на телефона', 'Код от телефона при вход', 'Помощ от екипа в работно време'];
/** Място за прикачени файлове, в мегабайти. */
export const MYASTO = { osnoven: 1024, razshiren: 5120, profesionalen: 20480 };

const RED = Object.keys(NIVA);
export const granitsa = (nivo, f) => FUNKTSII[f].broy[RED.indexOf(nivo)];
/** Най-ниският план, в който функцията я има за `broy` неща. */
export const nayMalak = (f, broy = 1) => RED.find((n) => granitsa(n, f) >= broy);
export const pokazhiBroy = (n) => (n === 0 ? 'Не' : n === BEZ ? 'Да' : String(n));
/** За екрана: JSON няма безкрайност. */
export const granitsi = (nivo) => Object.fromEntries(Object.keys(FUNKTSII).map((f) => { const n = granitsa(nivo, f); return [f, n === BEZ ? 1e9 : n]; }));
export const otkazZa = (f, broy = 1) => { const n = nayMalak(f, broy); return `${FUNKTSII[f].ime}: ${broy > 1 ? 'стигнахте границата на Вашия план. Повече има' : 'има го'} в план „${NIVA[n].ime}“. Планът се сменя от „Абонамент“.`; };
