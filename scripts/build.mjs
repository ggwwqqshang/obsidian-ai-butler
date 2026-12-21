import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const srcPath = join(root, 'src', 'main.js');
const outPath = join(root, 'main.js');
if (!existsSync(srcPath)) {
  console.error('Missing source file: src/main.js');
  process.exit(1);
}
const source = readFileSync(srcPath, 'utf8');
if (!/module\.exports\s*=\s*AiButlerPlugin\s*;/.test(source)) {
  console.error('src/main.js does not export AiButlerPlugin');
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
if (!/^[A-Za-z0-9 ._-]+$/.test(manifest.name || '')) {
  console.error('manifest.name must use Basic Latin characters');
  process.exit(1);
}
writeFileSync(outPath, source, 'utf8');
console.log(
  `Built main.js (${Buffer.byteLength(source, 'utf8')} bytes) for ${manifest.id} ${manifest.version}`
);
