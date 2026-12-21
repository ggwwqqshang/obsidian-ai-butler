import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sourcePath = join(root, 'src', 'main.js');
const filePath = existsSync(sourcePath) ? sourcePath : join(root, 'main.js');
const source = readFileSync(filePath, 'utf8');

const start = source.indexOf('const I18N = {');
const end = source.indexOf('function isBuiltinSystemPrompt');
if (start < 0 || end < 0 || end <= start) {
  console.error('Could not locate I18N dictionary');
  process.exit(1);
}
const block = source.slice(start, end);
const zhStart = block.indexOf('  zh: {');
const enStart = block.indexOf('  en: {');
if (zhStart < 0 || enStart < 0) {
  console.error('Could not locate zh/en dictionaries');
  process.exit(1);
}
const zhBlock = block.slice(zhStart, enStart);
const enBlock = block.slice(enStart);

function parseDict(text) {
  const map = new Map();
  for (const m of text.matchAll(/^    '([^']+)':\s*(['"])((?:\\.|(?!\2).)*)\2,?$/gm)) {
    map.set(m[1], m[3]);
  }
  return map;
}

function placeholders(text) {
  return [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
}

const zh = parseDict(zhBlock);
const en = parseDict(enBlock);
const errors = [];
if (zh.size !== en.size) errors.push(`Key count mismatch: zh=${zh.size}, en=${en.size}`);
for (const key of zh.keys()) if (!en.has(key)) errors.push(`Missing in en: ${key}`);
for (const key of en.keys()) if (!zh.has(key)) errors.push(`Missing in zh: ${key}`);
for (const [key, value] of zh) {
  if (!en.has(key)) continue;
  const a = placeholders(value).join(',');
  const b = placeholders(en.get(key)).join(',');
  if (a !== b) errors.push(`Placeholder mismatch for ${key}: zh=[${a}] en=[${b}]`);
}
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`i18n OK: ${zh.size} keys in zh and en, placeholders match`);
