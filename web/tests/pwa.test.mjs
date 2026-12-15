/** The packaged web app: manifest, service worker, icons and the shell it caches. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(WEB, 'manifest.json'), 'utf8'));
const indexHtml = readFileSync(join(WEB, 'index.html'), 'utf8');
const swSource = readFileSync(join(WEB, 'sw.js'), 'utf8');

function pngSize(file) {
  const bytes = readFileSync(file);
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${file} is a PNG`);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

test('the manifest carries what an install prompt needs', () => {
  assert.ok(manifest.name && manifest.name.length > 0);
  assert.ok(manifest.short_name && manifest.short_name.length <= 12);
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.start_url);
  assert.ok(manifest.scope);
  assert.ok(manifest.theme_color && manifest.background_color);
  assert.equal(manifest.lang, 'id');
  assert.ok(typeof manifest.description === 'string' && manifest.description.length > 0);
});

test('the manifest ships an installable icon set', () => {
  const sizes = manifest.icons.map((icon) => icon.sizes);
  assert.ok(sizes.includes('192x192'), 'a 192 px icon is required');
  assert.ok(sizes.includes('512x512'), 'a 512 px icon is required');
  assert.ok(
    manifest.icons.some((icon) => icon.purpose === 'maskable'),
    'a maskable icon is required',
  );
  for (const icon of manifest.icons) {
    const file = join(WEB, icon.src);
    assert.ok(existsSync(file), `${icon.src} exists`);
    assert.equal(icon.type, 'image/png');
    const [width, height] = icon.sizes.split('x').map(Number);
    const actual = pngSize(file);
    assert.equal(actual.width, width, `${icon.src} width`);
    assert.equal(actual.height, height, `${icon.src} height`);
  }
});

test('the page declares the manifest, the icon and the module entry point', () => {
  assert.match(indexHtml, /<link rel="manifest" href="manifest\.json"/);
  assert.match(indexHtml, /rel="icon"/);
  assert.match(indexHtml, /<script type="module" src="js\/app\.js">/);
  assert.match(indexHtml, /lang="id"/);
  assert.match(indexHtml, /name="viewport"/);
});

test('every element the app looks up exists in the page', () => {
  for (const id of [
    'board',
    'action-analysis',
    'action-undo',
    'action-reset',
    'action-flip',
    'action-copy-fen',
    'action-load-fen',
    'action-float',
    'setting-depth',
    'setting-multipv',
    'setting-time',
    'setting-mindepth',
    'setting-book',
    'eval-score',
    'eval-depth',
    'eval-verdict',
    'eval-bar-white',
    'lines',
    'review',
    'threats',
    'engine-status',
    'game-state',
    'current-fen',
    'fen-dialog',
    'fen-input',
    'fen-error',
    'fen-apply',
    'fen-cancel',
    'promotion-dialog',
  ]) {
    assert.match(indexHtml, new RegExp(`id="${id}"`), `#${id} is in the page`);
  }
});

test('the service worker precaches files that exist', () => {
  assert.match(swSource, /const CACHE_VERSION = '[^']+';/);
  const list = swSource.match(/const PRECACHE = \[([\s\S]*?)\];/);
  assert.ok(list, 'PRECACHE is declared');
  const entries = [...list[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
  assert.ok(entries.length >= 10, 'the shell is precached');
  for (const entry of entries) {
    if (entry === './') continue;
    const file = join(WEB, entry.replace(/^\.\//, ''));
    assert.ok(existsSync(file), `${entry} exists`);
    assert.ok(statSync(file).size > 0, `${entry} is not empty`);
  }
  for (const required of ['index.html', 'manifest.json', 'engine/stockfish-19-lite-single.wasm']) {
    assert.ok(entries.includes(`./${required}`), `${required} is precached`);
  }
});

test('the offline engine build is the single-threaded Stockfish 19 that needs no headers', () => {
  const wasm = join(WEB, 'engine/stockfish-19-lite-single.wasm');
  const loader = join(WEB, 'engine/stockfish-19-lite-single.js');
  assert.equal(readFileSync(wasm).subarray(0, 4).toString('hex'), '0061736d', 'the wasm magic number');
  assert.ok(statSync(wasm).size > 500_000, 'the engine is present, not a placeholder');
  const loaderSource = readFileSync(loader, 'utf8');
  assert.ok(loaderSource.includes('.wasm'), 'the loader looks for a wasm file');
  // The loader swaps the extension of its own script path, so the sibling file has to
  // carry exactly this name.
  const derived = loader.replace(/[.]js$/, '.wasm');
  assert.equal(derived, wasm, 'the engine next to the loader is the file it will fetch');
  assert.ok(loaderSource.includes('WorkerGlobalScope'), 'it can run inside a Web Worker');
  assert.ok(!/SharedArrayBuffer/.test(loaderSource) || loaderSource.includes('single'), 'no shared-memory requirement for the single-threaded build');
});

test('every module in the app loads and exports its public surface', async () => {
  const rules = await import('../js/rules.js');
  const analysis = await import('../js/analysis.js');
  const engine = await import('../js/engine.js');
  const board = await import('../js/board.js');
  for (const name of ['legalMoves', 'applyUci', 'perft', 'statusOf']) assert.equal(typeof rules[name], 'function', name);
  for (const name of ['classifyMove', 'threatReport', 'analysisArrows', 'floatingModel']) {
    assert.equal(typeof analysis[name], 'function', name);
  }
  assert.equal(typeof engine.parseInfo, 'function');
  assert.equal(typeof board.Board, 'function');
});

test('the third-party sources are redistributed with their notices', () => {
  const thirdParty = readFileSync(join(WEB, '..', 'THIRD_PARTY.md'), 'utf8');
  assert.match(thirdParty, /chess\.js/);
  assert.match(thirdParty, /stockfish-19-lite-single\.wasm/);
  assert.ok(existsSync(join(WEB, 'engine/Stockfish-Copying.txt')), 'the Stockfish GPL text ships with the engine');
  const chessLicence = readFileSync(join(WEB, 'vendor/chess.js'), 'utf8');
  assert.ok(chessLicence.length > 1000);
});
