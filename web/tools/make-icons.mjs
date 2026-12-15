/**
 * Generates the NexChess web app icons.
 *
 * No image library is used: the pixels are drawn here and written as PNG with zlib,
 * so the icons can be regenerated anywhere Node runs. Run: node tools/make-icons.mjs
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'icons');

const BACKGROUND = [16, 20, 26];
const WHITE = [243, 246, 251];
const ACCENT = [62, 168, 122];

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

/** RGBA pixel buffer -> PNG bytes. `pixels` is a Uint8Array of size*size*4. */
function encodePng(pixels, size) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    pixels.subarray(y * size * 4, (y + 1) * size * 4).forEach((value, index) => {
      raw[y * (size * 4 + 1) + 1 + index] = value;
    });
  }
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function distanceToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSquared = dx * dx + dy * dy || 1;
  let t = ((px - x1) * dx + (py - y1) * dy) / lengthSquared;
  t = Math.max(0, Math.min(1, t));
  const cx = x1 + t * dx;
  const cy = y1 + t * dy;
  return Math.hypot(px - cx, py - cy);
}

function mix(a, b, amount) {
  return [a[0] + (b[0] - a[0]) * amount, a[1] + (b[1] - a[1]) * amount, a[2] + (b[2] - a[2]) * amount];
}

function coverage(distance, halfWidth, softness = 1) {
  const value = (halfWidth - distance) / softness + 0.5;
  return Math.max(0, Math.min(1, value));
}

/**
 * Draws the icon. `maskable` keeps every mark inside the inner 80% safe circle and
 * fills the whole square with the background, which is what a launcher mask expects.
 */
function drawIcon(size, { maskable = false } = {}) {
  const pixels = new Uint8Array(size * size * 4);
  const centre = size / 2;
  const cornerRadius = maskable ? 0 : size * 0.2;
  const scale = maskable ? 0.66 : 0.86;

  // The monogram box.
  const boxHeight = size * 0.5 * scale;
  const boxWidth = size * 0.4 * scale;
  const left = centre - boxWidth / 2;
  const right = centre + boxWidth / 2;
  const top = centre - boxHeight / 2;
  const bottom = centre + boxHeight / 2;
  const stroke = size * 0.135 * scale;
  const half = stroke / 2;
  const inset = half;

  const segments = [
    { x1: left + inset, y1: bottom, x2: left + inset, y2: top, colour: WHITE },
    { x1: right - inset, y1: bottom, x2: right - inset, y2: top, colour: WHITE },
    { x1: left + inset, y1: top, x2: right - inset, y2: bottom, colour: ACCENT },
  ];

  const cell = size / 8;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;

      // Rounded-square background.
      let inside = 1;
      if (cornerRadius > 0) {
        const cx = Math.min(Math.max(px, cornerRadius), size - cornerRadius);
        const cy = Math.min(Math.max(py, cornerRadius), size - cornerRadius);
        const distance = Math.hypot(px - cx, py - cy);
        inside = coverage(cornerRadius - distance, 0, 1);
      }
      if (inside <= 0) continue;

      let colour = BACKGROUND.slice();

      // A faint chessboard so the icon reads as a chess app.
      const square = (Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0;
      if (square) colour = mix(colour, [255, 255, 255], 0.05);

      // Monogram.
      for (const segment of segments) {
        const distance = distanceToSegment(px, py, segment.x1, segment.y1, segment.x2, segment.y2);
        const alpha = coverage(distance, half, 1.2);
        if (alpha > 0) colour = mix(colour, segment.colour, alpha);
      }

      const index = (y * size + x) * 4;
      pixels[index] = Math.round(colour[0]);
      pixels[index + 1] = Math.round(colour[1]);
      pixels[index + 2] = Math.round(colour[2]);
      pixels[index + 3] = Math.round(inside * 255);
    }
  }
  return encodePng(pixels, size);
}

mkdirSync(OUT_DIR, { recursive: true });
const outputs = [
  ['icon-192.png', 192, {}],
  ['icon-512.png', 512, {}],
  ['icon-maskable-512.png', 512, { maskable: true }],
  ['favicon.png', 32, {}],
];
for (const [name, size, options] of outputs) {
  const bytes = drawIcon(size, options);
  writeFileSync(join(OUT_DIR, name), bytes);
  console.log(`${name}: ${size}x${size}, ${bytes.length} bytes`);
}
