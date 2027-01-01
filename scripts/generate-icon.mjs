import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_ICO = path.resolve(__dirname, '../installer/app-icon.ico');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Renders a sleek Prime On Deck Overlay DJ jog-platter / vinyl icon at size x size.
 */
function renderIconPng(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const half = size / 2;
  const cornerR = size * 0.22;
  const boxHalf = size * 0.47;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - half;
      const dy = y + 0.5 - half;

      // Rounded-square SDF for outer badge
      const qx = Math.abs(dx) - (boxHalf - cornerR);
      const qy = Math.abs(dy) - (boxHalf - cornerR);
      const sdf = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - cornerR;

      const alphaOuter = clamp(0.5 - sdf, 0, 1);
      if (alphaOuter <= 0) continue;

      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;

      // Deep obsidian gradient backdrop
      let r = lerp(11, 18, u * 0.6 + v * 0.4);
      let g = lerp(15, 24, u * 0.5 + v * 0.5);
      let b = lerp(26, 42, u * 0.6 + v * 0.4);

      // Subtle glowing rim border
      const rimMask = clamp(1 - Math.abs(sdf + size * 0.015) / (size * 0.022), 0, 1);
      if (rimMask > 0) {
        const gt = clamp(u * 0.7 + v * 0.3, 0, 1);
        r = lerp(r, lerp(56, 168, gt), rimMask * 0.75);
        g = lerp(g, lerp(189, 85, gt), rimMask * 0.75);
        b = lerp(b, lerp(248, 247, gt), rimMask * 0.75);
      }

      const dist = Math.hypot(dx, dy) / size;
      const angle = Math.atan2(dy, dx);

      // Outer luminous jog ring (cyan -> violet gradient)
      const ringOuter = 0.35;
      const ringWidth = 0.042;
      const ringMask = clamp(1 - Math.abs(dist - ringOuter) / (ringWidth * 0.55), 0, 1);
      if (ringMask > 0) {
        const gt = (Math.sin(angle + 0.8) + 1) * 0.5;
        r = lerp(r, lerp(34, 168, gt), ringMask);
        g = lerp(g, lerp(211, 85, gt), ringMask);
        b = lerp(b, lerp(238, 247, gt), ringMask);
      }

      // Inner dark platter + subtle vinyl groove rings
      if (dist < ringOuter - ringWidth * 0.45 && dist > 0.145) {
        r = lerp(r, 9, 0.7);
        g = lerp(g, 12, 0.7);
        b = lerp(b, 20, 0.7);
        const groove = Math.sin(dist * size * 1.45) * 0.5 + 0.5;
        r += groove * 8;
        g += groove * 10;
        b += groove * 14;
      }

      // Center illuminated deck hub (cyan -> purple)
      const hubMask = clamp((0.145 - dist) * size * 0.9, 0, 1);
      if (hubMask > 0) {
        const gt = clamp(u * 0.65 + v * 0.35, 0, 1);
        r = lerp(r, lerp(56, 168, gt), hubMask);
        g = lerp(g, lerp(189, 85, gt), hubMask);
        b = lerp(b, lerp(248, 247, gt), hubMask);
      }

      // Center spindle hole
      const spindleMask = clamp((0.048 - dist) * size * 0.9, 0, 1);
      if (spindleMask > 0) {
        r = lerp(r, 10, spindleMask);
        g = lerp(g, 14, spindleMask);
        b = lerp(b, 24, spindleMask);
      }

      // Play/cue indicator tick at top of jog ring
      const tickDist = Math.hypot(dx, dy + size * ringOuter);
      const tickMask = clamp((size * 0.036 - tickDist) * 1.4, 0, 1);
      if (tickMask > 0) {
        r = lerp(r, 255, tickMask);
        g = lerp(g, 255, tickMask);
        b = lerp(b, 255, tickMask);
      }

      const idx = (y * size + x) * 4;
      rgba[idx] = clamp(Math.round(r), 0, 255);
      rgba[idx + 1] = clamp(Math.round(g), 0, 255);
      rgba[idx + 2] = clamp(Math.round(b), 0, 255);
      rgba[idx + 3] = clamp(Math.round(alphaOuter * 255), 0, 255);
    }
  }

  return encodePng(size, size, rgba);
}

function buildIco(pngBuffers, sizes) {
  const count = pngBuffers.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICO type
  header.writeUInt16LE(count, 4);

  const entries = [];
  let offset = 6 + count * 16;

  for (let i = 0; i < count; i++) {
    const png = pngBuffers[i];
    const sz = sizes[i];
    const entry = Buffer.alloc(16);
    entry[0] = sz >= 256 ? 0 : sz;
    entry[1] = sz >= 256 ? 0 : sz;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += png.length;
  }

  return Buffer.concat([header, ...entries, ...pngBuffers]);
}

fs.mkdirSync(path.dirname(OUT_ICO), { recursive: true });
const sizes = [16, 32, 48, 64, 128, 256];
const pngs = sizes.map(renderIconPng);
const ico = buildIco(pngs, sizes);
fs.writeFileSync(OUT_ICO, ico);
console.log(`[Icon] Generated ${OUT_ICO} (${(ico.length / 1024).toFixed(1)} KB, sizes: ${sizes.join(', ')})`);
