// Копира без промяна файловете, с които БулВход рисува фактурата (лист, PDF, QR, лого и шрифт), в assets/bulvhod/.
// Така фактурата в Cloud е същата като в БулВход. Пуска се, когато там се смени видът на фактурата:
//   node worker/scripts/sync-bulvhod.mjs [папка с хранилището bulvhod]   (по подразбиране ../bulvhod)
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const source = join(resolve(process.argv[2] || join(root, '../bulvhod')), 'public');
const target = join(root, 'assets/bulvhod');
if (!existsSync(join(source, 'obshto/faktura.js'))) throw new Error(`Няма БулВход в ${source}`);

const files = new Set([
  'kasa/list.css', 'brand/logos/bulvhod-logo-color.svg', 'brand/fonts/OFL.txt', 'obshto/qr/LICENSE',
  'obshto/pdf/LICENSE', 'obshto/pdf/pdfkit.js', ...['latin-400', 'cyrillic-400', 'latin-700', 'cyrillic-700'].map((x) => `obshto/pdf/onest-${x}-normal.woff`),
]);
// Модулите се намират по import-ите им, започвайки от фактурата.
const follow = (file) => {
  if (files.has(file)) return;
  files.add(file);
  for (const [, path] of readFileSync(join(source, file), 'utf8').matchAll(/(?:from|import)\s*\(?\s*'(\.[^']+\.js)'/g)) follow(posix.join(posix.dirname(file), path));
};
follow('obshto/faktura.js');

rmSync(target, { recursive: true, force: true });
for (const file of files) {
  mkdirSync(dirname(join(target, file)), { recursive: true });
  cpSync(join(source, file), join(target, file));
}
console.log(`assets/bulvhod: ${files.size} файла`);
