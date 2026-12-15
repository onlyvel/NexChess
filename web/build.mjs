#!/usr/bin/env node
/**
 * Builds and validates the NexChess web app.
 *
 * The app is plain ES modules and WebAssembly with no bundler, so "building" means:
 * regenerate the icons if they are missing, check that the manifest, the service worker
 * cache list, the page and the engine are all consistent, then copy the deployable files
 * into dist/. Everything is verified before anything is written.
 *
 * Usage: node build.mjs [--out ../dist]
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const WEB = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(WEB, '..');
const outIndex = process.argv.indexOf('--out');
const OUT = resolve(WEB, outIndex >= 0 ? process.argv[outIndex + 1] : '../dist');

const EXCLUDE = new Set([
  'tests',
  'tools',
  'node_modules',
  'dist',
  '.gitignore',
  'package.json',
  'package-lock.json',
  'build.mjs',
  'serve.mjs',
]);
const problems = [];

function check(condition, message) {
  if (!condition) problems.push(message);
  return condition;
}

function kb(bytes) {
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

// ---------------------------------------------------------------------------
// 1. Icons
// ---------------------------------------------------------------------------
const ICONS = ['icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'favicon.png'];
if (!ICONS.every((name) => existsSync(join(WEB, 'assets/icons', name)))) {
  console.log('• generating icons');
  execFileSync(process.execPath, [join(WEB, 'tools/make-icons.mjs')], { stdio: 'inherit' });
}

// ---------------------------------------------------------------------------
// 2. Validation
// ---------------------------------------------------------------------------
const manifest = JSON.parse(readFileSync(join(WEB, 'manifest.json'), 'utf8'));
check(manifest.display === 'standalone', 'manifest display should be standalone');
check(Boolean(manifest.start_url && manifest.scope), 'manifest needs start_url and scope');
check(
  manifest.icons.some((icon) => icon.sizes === '512x512' && icon.purpose === 'maskable'),
  'manifest needs a maskable 512 px icon',
);
for (const icon of manifest.icons) {
  const file = join(WEB, icon.src);
  if (!check(existsSync(file), `manifest icon is missing: ${icon.src}`)) continue;
  const bytes = readFileSync(file);
  const [width, height] = icon.sizes.split('x').map(Number);
  check(bytes.readUInt32BE(16) === width && bytes.readUInt32BE(20) === height, `${icon.src} is not ${icon.sizes}`);
}

const sw = readFileSync(join(WEB, 'sw.js'), 'utf8');
const precache = sw.match(/const PRECACHE = \[([\s\S]*?)\];/);
check(Boolean(precache), 'sw.js has no PRECACHE list');
const precacheEntries = precache ? [...precache[1].matchAll(/'([^']+)'/g)].map((match) => match[1]) : [];
for (const entry of precacheEntries) {
  if (entry === './') continue;
  check(existsSync(join(WEB, entry.replace(/^\.\//, ''))), `precached file is missing: ${entry}`);
}
check(precacheEntries.includes('./engine/stockfish-19-lite-single.wasm'), 'the engine wasm must be precached for offline use');

const index = readFileSync(join(WEB, 'index.html'), 'utf8');
check(index.includes('rel="manifest" href="manifest.json"'), 'index.html does not link the manifest');
check(index.includes('type="module" src="js/app.js"'), 'index.html does not load the app module');
for (const asset of [...index.matchAll(/(?:href|src)="([^"]+)"/g)].map((match) => match[1])) {
  if (/^(https?:|data:|#)/.test(asset)) continue;
  check(existsSync(join(WEB, asset)), `index.html references a missing file: ${asset}`);
}

const engineWasm = join(WEB, 'engine/stockfish-19-lite-single.wasm');
if (check(existsSync(engineWasm), 'the Stockfish wasm is missing')) {
  check(readFileSync(engineWasm).subarray(0, 4).toString('hex') === '0061736d', 'the Stockfish wasm is not a wasm module');
}
check(existsSync(join(WEB, 'vendor/chess.js')), 'the vendored chess.js is missing');
check(existsSync(join(REPO, 'THIRD_PARTY.md')), 'THIRD_PARTY.md is missing');

if (problems.length) {
  console.error('\nBuild failed:');
  for (const problem of problems) console.error(`  ✗ ${problem}`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// 3. Assemble dist/
// ---------------------------------------------------------------------------
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
cpSync(WEB, OUT, {
  recursive: true,
  filter: (source) => {
    const name = source.slice(WEB.length).replace(/^\//, '').split('/')[0];
    if (!name) return true;
    return !EXCLUDE.has(name);
  },
});

// A marker telling a static host to send the right MIME types.
writeFileSync(
  join(OUT, '_headers'),
  ['/*', '  X-Content-Type-Options: nosniff', '/engine/*.wasm', '  Content-Type: application/wasm', ''].join('\n'),
);

function walk(dir) {
  let total = 0;
  let count = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = walk(full);
      total += nested.total;
      count += nested.count;
    } else {
      total += statSync(full).size;
      count += 1;
    }
  }
  return { total, count };
}

const { total, count } = walk(OUT);
console.log(`✓ validated ${precacheEntries.length} precached files and ${manifest.icons.length} icons`);
console.log(`✓ wrote ${OUT} — ${count} files, ${kb(total)}`);
console.log(`  engine: ${kb(statSync(engineWasm).size)}`);
console.log('  deploy this directory as a static site; no server runtime is needed.');
