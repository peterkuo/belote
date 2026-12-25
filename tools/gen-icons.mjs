import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}

function roundedRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function rot(px, py, cx, cy, deg) {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const x = px - cx, y = py - cy;
  return [cx + x * c - y * s, cy + x * s + y * c];
}

function inHeart(x, y) {
  const sx = Math.abs(x);
  const top = Math.hypot(sx - 0.17, y + 0.14) < 0.21;
  const body = y > -0.10 && y < 0.40 && sx < (0.40 - y) * 0.78;
  return top || body;
}

function inSpade(x, y) {
  const sx = Math.abs(x);
  const top = y > -0.42 && y < 0.10 && sx < (y + 0.42) * 0.84;
  const lobe = Math.hypot(sx - 0.18, y - 0.08) < 0.20;
  const stem = y > 0.12 && y < 0.40 && sx < 0.06 + ((y - 0.12) * 0.34);
  return top || lobe || stem;
}

function renderPNG(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const bg = [0x2a, 0x4b, 0x3e];       // Deep pine felt
  const bgDark = [0x1a, 0x33, 0x29];
  const cardFront = [0xfb, 0xf9, 0xf4];
  const border = [0xc9, 0xc0, 0xae];
  const ink = [0x22, 0x20, 0x1d];
  const red = [0xb8, 0x32, 0x27];
  const gold = [0xd4, 0xa2, 0x38];
  const blueFr = [0x24, 0x52, 0x8f];

  const ss = 2;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let rAcc = 0, gAcc = 0, bAcc = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const rad = Math.hypot(u - 0.5, v - 0.5);
          const t = Math.min(1, rad / 0.72);
          let col = [
            bg[0] + (bgDark[0] - bg[0]) * t * 0.65,
            bg[1] + (bgDark[1] - bg[1]) * t * 0.65,
            bg[2] + (bgDark[2] - bg[2]) * t * 0.65
          ];

          // Subtle French tricolor arc crest on deep pine felt
          if (rad > 0.405 && rad < 0.434) {
            const ang = Math.atan2(v - 0.5, u - 0.5);
            if (ang < -0.52) col = blueFr;
            else if (ang > 0.52) col = red;
            else col = gold;
          }

          // Back-left Spade 9 (Le Neuf — 14 pts trump!)
          const [bx, by] = rot(u, v, 0.36, 0.53, -15);
          const dBack = roundedRect(bx, by, 0.36, 0.53, 0.175, 0.255, 0.034);
          if (dBack < 0) {
            col = dBack > -0.013 ? border : cardFront;
            if (inSpade((bx - 0.36) / 0.24, (by - 0.53) / 0.24)) col = ink;
          }

          // Front-right Heart Jack (Le Valet — 20 pts top trump!) with gold border
          const [fx, fy] = rot(u, v, 0.62, 0.48, 12);
          const dSh = roundedRect(fx - 0.016, fy - 0.018, 0.62, 0.48, 0.188, 0.27, 0.036);
          if (dSh < 0 && roundedRect(fx, fy, 0.62, 0.48, 0.188, 0.27, 0.036) >= 0) {
            col = [col[0] * 0.55, col[1] * 0.55, col[2] * 0.55];
          }
          const dFront = roundedRect(fx, fy, 0.62, 0.48, 0.188, 0.27, 0.036);
          if (dFront < 0) {
            col = dFront > -0.018 ? gold : cardFront;
            if (inHeart((fx - 0.62) / 0.25, (fy - 0.50) / 0.25)) col = red;
            // Small gold crown bar representing Belote + Rebelote
            if (Math.abs(fx - 0.62) < 0.08 && fy > 0.245 && fy < 0.28) col = gold;
          }

          rAcc += col[0]; gAcc += col[1]; bAcc += col[2];
        }
      }
      const off = y * (size * 3 + 1) + 1 + x * 3;
      raw[off] = Math.round(rAcc / (ss * ss));
      raw[off + 1] = Math.round(gAcc / (ss * ss));
      raw[off + 2] = Math.round(bAcc / (ss * ss));
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(size), u32(size), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

mkdirSync('icons', { recursive: true });
for (const n of [180, 192, 512]) {
  writeFileSync(`icons/app-${n}.png`, renderPNG(n));
}
console.log('Generated belote icons: 180, 192, 512');
