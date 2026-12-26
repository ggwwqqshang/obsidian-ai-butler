import { readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const srcPath = join(root, 'src', 'main.js');
const outPath = join(root, 'main.js');
if (!existsSync(srcPath)) {
  console.error('Missing source file: src/main.js');
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
if (!/^[A-Za-z0-9 ._-]+$/.test(manifest.name || '')) {
  console.error('manifest.name must use Basic Latin characters');
  process.exit(1);
}

await build({
  entryPoints: [srcPath],
  outfile: outPath,
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: ['es2020'],
  external: ['obsidian'],
  legalComments: 'eof',
  logLevel: 'warning',
  footer: {
    js: 'if (module.exports && module.exports.default) module.exports = module.exports.default;',
  },
});
const size = statSync(outPath).size;
console.log(`Built main.js (${size} bytes) for ${manifest.id} ${manifest.version}`);
