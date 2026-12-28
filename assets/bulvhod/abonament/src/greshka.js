export class Greshka extends Error {}
export const iska = (uslovie, t) => { if (!uslovie) throw new Greshka(t); };
export const tekst = (x, kakvo) => { iska(typeof x === 'string' && x.trim() !== '', kakvo); return x.trim(); };
