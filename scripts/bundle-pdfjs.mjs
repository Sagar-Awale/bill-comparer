import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = resolve(root, 'node_modules/pdfjs-dist/build');
const outDir = resolve(root, 'public/vendor');

const files = ['pdf.min.mjs', 'pdf.worker.min.mjs'];

await mkdir(outDir, { recursive: true });
for (const file of files) {
  await copyFile(resolve(srcDir, file), resolve(outDir, file));
}

console.log(`Bundled PDF.js into ${outDir}`);
