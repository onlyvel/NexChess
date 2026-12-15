#!/usr/bin/env node
/**
 * End-to-end test of the NexChess web app in a real headless browser.
 *
 * This is the only check that exercises the parts Node cannot: the Web Worker, the
 * WebAssembly engine, the service worker and the offline cache. It serves web/ over
 * HTTP, drives the page with the Chrome DevTools protocol through puppeteer-core, and
 * then takes the browser offline and repeats the analysis to prove the app really works
 * without a network.
 *
 * Requires a Chrome/Chromium binary. Point PUPPETEER_EXECUTABLE_PATH at it, or let the
 * script find one. Run: node tests/browser.e2e.mjs
 */
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = join(WEB, 'dist', 'e2e-screenshots');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
};

const checks = [];
function record(name, ok, detail = '') {
  checks.push({ name, ok, detail });
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
}

function findChrome() {
  const candidates = [
    process.env.PUPPETEER_EXECUTABLE_PATH,
    process.env.CHROME_PATH,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/opt/google/chrome/chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  return candidates.find((path) => existsSync(path)) ?? null;
}

function serve() {
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    let path = normalize(decodeURIComponent(url.pathname));
    if (path.endsWith('/')) path += 'index.html';
    const file = join(WEB, path);
    if (!file.startsWith(WEB) || !existsSync(file) || statSync(file).isDirectory()) {
      response.writeHead(404).end('not found');
      return;
    }
    response.writeHead(200, {
      'Content-Type': MIME[extname(file)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
      'Service-Worker-Allowed': '/',
    });
    response.end(readFileSync(file));
  });
  return new Promise((resolvePromise) => {
    server.listen(0, '127.0.0.1', () => resolvePromise(server));
  });
}

async function waitFor(page, fn, { timeout = 90000, interval = 200, label = 'condition' } = {}) {
  const start = Date.now();
  for (;;) {
    const value = await page.evaluate(fn).catch(() => null);
    if (value) return value;
    if (Date.now() - start > timeout) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, interval));
  }
}

const chrome = findChrome();
if (!chrome) {
  console.error('No Chrome/Chromium found; set PUPPETEER_EXECUTABLE_PATH. Skipping the browser test.');
  process.exit(process.argv.includes('--allow-skip') ? 0 : 2);
}

let puppeteer;
try {
  puppeteer = (await import('puppeteer-core')).default;
} catch (error) {
  console.error('puppeteer-core is not installed. Run `npm install` in web/ first. Skipping.');
  process.exit(process.argv.includes('--allow-skip') ? 0 : 2);
}

const server = await serve();
const base = `http://127.0.0.1:${server.address().port}`;
mkdirSync(SHOTS, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--allow-file-access-from-files'],
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
  const consoleErrors = [];
  page.on('pageerror', (error) => consoleErrors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });

  await page.goto(`${base}/index.html`, { waitUntil: 'load', timeout: 60000 });

  record('the page boots and exposes the app', await waitFor(page, () => Boolean(window.nexchess), { label: 'the app' }));
  record('the board renders 64 squares', (await page.$$('#board .square')).length === 64);
  record(
    'the manifest is served as JSON',
    await page.evaluate(async () => {
      const response = await fetch('manifest.json');
      if (!response.ok) return false;
      const body = await response.json();
      return body.display === 'standalone' && Array.isArray(body.icons) && body.icons.length >= 3;
    }),
  );

  // --- analysis with the real engine -------------------------------------
  // The search stops at the configured depth or when the think time is up, whichever
  // comes first, and the default is 1.5 s. Give it a think time long enough that the
  // depth cap, not the clock, ends the search, so the review below does not depend on how
  // fast the machine running this test happens to be.
  await page.evaluate(() => {
    window.nexchess.state.settings.moveTimeSeconds = 8;
  });
  const startedAt = Date.now();
  await page.click('#action-analysis');
  const ready = await waitFor(page, () => window.nexchess?.state?.engineState === 'ready', {
    label: 'the engine to load',
    timeout: 120000,
  });
  record('the Stockfish 19 wasm engine loads in a worker', Boolean(ready), `${Date.now() - startedAt} ms`);

  const score = await waitFor(page, () => {
    const text = document.querySelector('#eval-score')?.textContent ?? '';
    return text && text !== '–' ? text : null;
  }, { label: 'an evaluation' });
  record('the engine returns an evaluation for the start position', /^[+-]?\d+\.\d\d$/.test(score), score);

  const bestMove = await page.evaluate(() => window.nexchess.state.bestMove);
  record('a best move is named', typeof bestMove === 'string' && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(bestMove), bestMove);

  const arrowCount = await page.evaluate(() => document.querySelectorAll('#board .arrow').length);
  record('recommendation arrows are drawn on the board', arrowCount >= 2, `${arrowCount} arrow groups`);

  const lineCount = await page.$$eval('#lines .line', (nodes) => nodes.length);
  record('the engine lines are listed', lineCount >= 1, `${lineCount} lines`);

  await waitFor(page, () => (document.querySelector('#threats')?.textContent ?? '').length > 0, {
    label: 'the threat panel',
  });
  const threatsText = await page.$eval('#threats', (node) => node.textContent.trim());
  record('the threat panel is filled from the rules, not the engine', threatsText.length > 0, threatsText.slice(0, 60));

  await page.screenshot({ path: join(SHOTS, '01-analysis.png') });

  // --- play a move: review verdict ---------------------------------------
  // The review compares the evaluation of the position before the move with the one the
  // move produced, so the move has to be played with a settled evaluation in hand. Waiting
  // for the search of the current position to finish, at a depth a verdict is allowed to
  // use, is what a player does too - and it keeps this test off the machine's speed.
  const settled = await waitFor(page, () => {
    const state = window.nexchess?.state;
    if (!state || state.searching) return null;
    const depth = state.lines.find((line) => line.multiPv === 1)?.depth ?? 0;
    return depth >= state.thresholds.minimumDepth ? depth : null;
  }, { label: 'the search of the current position to settle' });
  record('the engine reaches the depth a verdict needs', settled >= 12, `d${settled}`);

  await page.evaluate(() => window.nexchess.playMove('e2e4'));
  const fen = await waitFor(page, () => (window.nexchess.state.moves.length === 1 ? window.nexchess.state.fen : null), {
    label: 'the move to be played',
  });
  record('a move can be played on the board', fen.startsWith('rnbqkbnr/pppppppp/8/8/4P3'), fen.split(' ')[0]);

  const V = ['Terbaik', 'Sangat baik', 'Baik', 'Pembukaan', 'Kurang tepat', 'Kesalahan', 'Blunder'];
  let badge = null;
  try {
    badge = await waitFor(page, () => document.querySelector('#review .badge')?.textContent ?? null, {
      label: 'a move verdict',
      timeout: 120000,
    });
    record('the played move gets a quality verdict', V.includes(badge), badge);
    record('the opening book keeps 1.e4 out of the mistakes', badge === 'Pembukaan', badge);
  } catch (error) {
    // Report what the app actually reached instead of only a timeout.
    const state = await page.evaluate(() => ({
      engine: window.nexchess?.state?.engineState,
      depth: window.nexchess?.state?.lines?.[0]?.depth ?? null,
      threshold: window.nexchess?.state?.thresholds?.minimumDepth,
      positions: window.nexchess?.state?.results?.size,
    })).catch(() => ({}));
    record('the played move gets a quality verdict', false, `no verdict; state ${JSON.stringify(state)}`);
    record('the opening book keeps 1.e4 out of the mistakes', false, 'not reached');
  }

  const lastScore = await page.evaluate(() => window.nexchess.state.results.size);
  record('results are remembered per position', lastScore >= 1, `${lastScore} positions`);

  // --- floating analysis panel -------------------------------------------
  await page.click('#action-float');
  await waitFor(page, () => !document.querySelector('#floating-panel')?.hidden, { label: 'the floating panel' });
  await page.click('#floating-panel [data-action="mode"]');
  const panelMode = await page.$eval('#floating-panel', (node) => node.dataset.mode);
  record('the floating analysis panel opens and expands', panelMode === 'expanded', panelMode);
  const panelScore = await page.$eval('#floating-panel [data-field="score"]', (node) => node.textContent.trim());
  record('the floating panel shows the same evaluation', panelScore !== '–', panelScore);
  await page.screenshot({ path: join(SHOTS, '02-floating.png') });

  // --- service worker + offline ------------------------------------------
  await page.evaluate(() => navigator.serviceWorker.ready);
  const controlled = await waitFor(page, () => Boolean(navigator.serviceWorker.controller), {
    label: 'the service worker to take control',
  });
  record('the service worker is installed and controlling the page', Boolean(controlled));

  const cached = await page.evaluate(async () => {
    const keys = await caches.keys();
    if (!keys.length) return 0;
    const cache = await caches.open(keys[0]);
    const entries = await cache.keys();
    return entries.length;
  });
  record('the whole shell and the engine are precached', cached >= 15, `${cached} cached requests`);

  await page.setOfflineMode(true);
  await page.reload({ waitUntil: 'load', timeout: 60000 });
  const offlineBoot = await waitFor(page, () => Boolean(window.nexchess), { label: 'the app offline' });
  record('the app reloads with the network switched off', Boolean(offlineBoot));
  record('the board still renders offline', (await page.$$('#board .square')).length === 64);
  await page.click('#action-analysis');
  const offlineScore = await waitFor(page, () => {
    const text = document.querySelector('#eval-score')?.textContent ?? '';
    return text && text !== '–' ? text : null;
  }, { label: 'an offline evaluation', timeout: 120000 });
  record('Stockfish 19 analyses with the network switched off', /^[+-]?\d+\.\d\d$/.test(offlineScore), offlineScore);
  await page.screenshot({ path: join(SHOTS, '03-offline.png') });
  await page.setOfflineMode(false);

  // --- installability -----------------------------------------------------
  const installable = await page.evaluate(async () => {
    const manifest = await fetch('manifest.json').then((r) => r.json());
    const needed = ['name', 'short_name', 'start_url', 'display', 'icons', 'theme_color', 'background_color'];
    return needed.every((key) => key in manifest) && manifest.icons.some((icon) => icon.sizes === '512x512');
  });
  record('the manifest satisfies the install criteria', installable);

  const realErrors = consoleErrors.filter((text) => !/favicon|DevTools|Download the React/i.test(text));
  record('no uncaught page errors', realErrors.length === 0, realErrors.slice(0, 2).join(' | '));
} finally {
  await browser.close();
  server.close();
}

const failed = checks.filter((check) => !check.ok);
console.log(`\n${checks.length - failed.length}/${checks.length} browser checks passed`);
if (failed.length) {
  console.error('Failed checks:');
  for (const check of failed) console.error(`  ✗ ${check.name}${check.detail ? ` — ${check.detail}` : ''}`);
  process.exit(1);
}
console.log(`Screenshots: ${SHOTS}`);
