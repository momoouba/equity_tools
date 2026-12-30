'use strict';

/**
 * 把短文本编码成 PNG 二维码。活码页不再把登录链接交给第三方出码站。
 * 字节模式，纠错 M，版本 1–10。
 */

const sharp = require('sharp');

const ECC_M = [
  null,
  { data: 16, ec: 10, g1: 1, d1: 16, g2: 0, d2: 0 },
  { data: 28, ec: 16, g1: 1, d1: 28, g2: 0, d2: 0 },
  { data: 44, ec: 26, g1: 1, d1: 44, g2: 0, d2: 0 },
  { data: 64, ec: 18, g1: 2, d1: 32, g2: 0, d2: 0 },
  { data: 86, ec: 24, g1: 2, d1: 43, g2: 0, d2: 0 },
  { data: 108, ec: 16, g1: 4, d1: 27, g2: 0, d2: 0 },
  { data: 124, ec: 18, g1: 4, d1: 31, g2: 0, d2: 0 },
  { data: 154, ec: 22, g1: 2, d1: 38, g2: 2, d2: 39 },
  { data: 182, ec: 22, g1: 3, d1: 36, g2: 2, d2: 37 },
  { data: 216, ec: 26, g1: 4, d1: 43, g2: 1, d2: 44 },
];

const ALIGN = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255];
})();

function gfMul(a, b) {
  if (!a || !b) return 0;
  return EXP[LOG[a] + LOG[b]];
}

function rsGenerator(ecLen) {
  let poly = [1];
  for (let i = 0; i < ecLen; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data, ecLen) {
  const gen = rsGenerator(ecLen);
  const buf = data.concat(new Array(ecLen).fill(0));
  for (let i = 0; i < data.length; i += 1) {
    const factor = buf[i];
    if (!factor) continue;
    for (let j = 0; j < gen.length; j += 1) {
      buf[i + j] ^= gfMul(gen[j], factor);
    }
  }
  return buf.slice(data.length);
}

function chooseVersion(byteLen) {
  for (let v = 1; v <= 10; v += 1) {
    const lenBits = v < 10 ? 8 : 16;
    const need = 4 + lenBits + byteLen * 8;
    if (need <= ECC_M[v].data * 8) return v;
  }
  const err = new Error('二维码内容过长');
  err.statusCode = 400;
  throw err;
}

function encodeData(bytes, version) {
  const info = ECC_M[version];
  const bits = [];
  const push = (value, width) => {
    for (let i = width - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) push(b, 8);
  const capacity = info.data * 8;
  const terminator = Math.min(4, capacity - bits.length);
  for (let i = 0; i < terminator; i += 1) bits.push(0);
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j += 1) v = (v << 1) | bits[i + j];
    data.push(v);
  }
  const pads = [0xec, 0x11];
  let pad = 0;
  while (data.length < info.data) {
    data.push(pads[pad % 2]);
    pad += 1;
  }
  return data;
}

function interleave(data, version) {
  const info = ECC_M[version];
  const blocks = [];
  let offset = 0;
  for (let i = 0; i < info.g1; i += 1) {
    const chunk = data.slice(offset, offset + info.d1);
    offset += info.d1;
    blocks.push({ data: chunk, ec: rsEncode(chunk, info.ec) });
  }
  for (let i = 0; i < info.g2; i += 1) {
    const chunk = data.slice(offset, offset + info.d2);
    offset += info.d2;
    blocks.push({ data: chunk, ec: rsEncode(chunk, info.ec) });
  }
  const out = [];
  const maxData = Math.max(info.d1, info.d2);
  for (let i = 0; i < maxData; i += 1) {
    for (const block of blocks) {
      if (i < block.data.length) out.push(block.data[i]);
    }
  }
  for (let i = 0; i < info.ec; i += 1) {
    for (const block of blocks) out.push(block.ec[i]);
  }
  return out;
}

function sizeOf(version) {
  return 21 + (version - 1) * 4;
}

function inFinder(x, y, size) {
  return (x < 9 && y < 9) || (x >= size - 8 && y < 9) || (x < 9 && y >= size - 8);
}

function drawFinder(mod, x0, y0) {
  for (let y = -1; y <= 7; y += 1) {
    for (let x = -1; x <= 7; x += 1) {
      const xx = x0 + x;
      const yy = y0 + y;
      if (yy < 0 || xx < 0 || yy >= mod.length || xx >= mod.length) continue;
      const on = x >= 0 && x <= 6 && y >= 0 && y <= 6
        && (x === 0 || x === 6 || y === 0 || y === 6 || (x >= 2 && x <= 4 && y >= 2 && y <= 4));
      mod[yy][xx] = on ? 1 : 0;
    }
  }
}

function drawAlign(mod, cx, cy) {
  for (let y = -2; y <= 2; y += 1) {
    for (let x = -2; x <= 2; x += 1) {
      const on = Math.max(Math.abs(x), Math.abs(y)) !== 1;
      mod[cy + y][cx + x] = on ? 1 : 0;
    }
  }
}

function reservedMask(version) {
  const size = sizeOf(version);
  const reserved = Array.from({ length: size }, () => Array(size).fill(false));
  const mark = (x, y) => {
    if (x >= 0 && y >= 0 && x < size && y < size) reserved[y][x] = true;
  };
  for (let y = 0; y < 9; y += 1) {
    for (let x = 0; x < 9; x += 1) mark(x, y);
  }
  for (let y = 0; y < 9; y += 1) {
    for (let x = size - 8; x < size; x += 1) mark(x, y);
  }
  for (let y = size - 8; y < size; y += 1) {
    for (let x = 0; x < 9; x += 1) mark(x, y);
  }
  for (let i = 0; i < size; i += 1) {
    mark(i, 6);
    mark(6, i);
  }
  for (const cy of ALIGN[version]) {
    for (const cx of ALIGN[version]) {
      if (inFinder(cx, cy, size)) continue;
      for (let y = -2; y <= 2; y += 1) {
        for (let x = -2; x <= 2; x += 1) mark(cx + x, cy + y);
      }
    }
  }
  for (let i = 0; i < 8; i += 1) {
    mark(i, 8);
    mark(8, i);
    mark(size - 1 - i, 8);
    mark(8, size - 1 - i);
  }
  mark(8, 8);
  if (version >= 7) {
    for (let i = 0; i < 6; i += 1) {
      for (let j = 0; j < 3; j += 1) {
        mark(size - 11 + j, i);
        mark(i, size - 11 + j);
      }
    }
  }
  return reserved;
}

function maskBit(mask, x, y) {
  switch (mask) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
    case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    default: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
  }
}

function formatBits(mask) {
  let data = (0b00 << 3) | mask; // ECC M
  let bits = data << 10;
  const gen = 0b10100110111;
  for (let i = 14; i >= 10; i -= 1) {
    if ((bits >>> i) & 1) bits ^= gen << (i - 10);
  }
  return ((data << 10) | bits) ^ 0b101010000010010;
}

function versionBits(version) {
  let bits = version << 12;
  const gen = 0b1111100100101;
  for (let i = 17; i >= 12; i -= 1) {
    if ((bits >>> i) & 1) bits ^= gen << (i - 12);
  }
  return (version << 12) | bits;
}

function placeFormat(mod, mask) {
  const size = mod.length;
  const bits = formatBits(mask);
  const get = (i) => (bits >>> i) & 1;
  for (let i = 0; i <= 5; i += 1) mod[i][8] = get(i);
  mod[7][8] = get(6);
  mod[8][8] = get(7);
  mod[8][7] = get(8);
  for (let i = 9; i <= 14; i += 1) mod[8][14 - i] = get(i);
  for (let i = 0; i <= 7; i += 1) mod[8][size - 1 - i] = get(i);
  for (let i = 8; i <= 14; i += 1) mod[size - 15 + i][8] = get(i);
  mod[size - 8][8] = 1;
}

function placeVersion(mod, version) {
  if (version < 7) return;
  const size = mod.length;
  const bits = versionBits(version);
  for (let i = 0; i < 18; i += 1) {
    const bit = (bits >>> i) & 1;
    const a = Math.floor(i / 3);
    const b = i % 3;
    mod[a][size - 11 + b] = bit;
    mod[size - 11 + b][a] = bit;
  }
}

function placeData(mod, reserved, codewords, mask) {
  const size = mod.length;
  const bits = [];
  for (const cw of codewords) {
    for (let i = 7; i >= 0; i -= 1) bits.push((cw >>> i) & 1);
  }
  let idx = 0;
  let upward = true;
  for (let x = size - 1; x > 0; x -= 2) {
    if (x === 6) x -= 1;
    for (let i = 0; i < size; i += 1) {
      const y = upward ? size - 1 - i : i;
      for (let dx = 0; dx < 2; dx += 1) {
        const xx = x - dx;
        if (reserved[y][xx]) continue;
        let bit = idx < bits.length ? bits[idx] : 0;
        idx += 1;
        if (maskBit(mask, xx, y)) bit ^= 1;
        mod[y][xx] = bit;
      }
    }
    upward = !upward;
  }
}

function penalty(mod) {
  const size = mod.length;
  let score = 0;
  const runScore = (line) => {
    let run = 1;
    for (let i = 1; i < line.length; i += 1) {
      if (line[i] === line[i - 1]) run += 1;
      else {
        if (run >= 5) score += run - 2;
        run = 1;
      }
    }
    if (run >= 5) score += run - 2;
  };
  for (let y = 0; y < size; y += 1) runScore(mod[y]);
  for (let x = 0; x < size; x += 1) runScore(mod.map((row) => row[x]));
  for (let y = 0; y < size - 1; y += 1) {
    for (let x = 0; x < size - 1; x += 1) {
      const v = mod[y][x];
      if (v === mod[y][x + 1] && v === mod[y + 1][x] && v === mod[y + 1][x + 1]) score += 3;
    }
  }
  const pattern = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const hasPattern = (line, i) => pattern.every((p, k) => line[i + k] === p)
    || [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1].every((p, k) => line[i + k] === p);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x <= size - 11; x += 1) {
      if (hasPattern(mod[y], x)) score += 40;
    }
  }
  for (let x = 0; x < size; x += 1) {
    const col = mod.map((row) => row[x]);
    for (let y = 0; y <= size - 11; y += 1) {
      if (hasPattern(col, y)) score += 40;
    }
  }
  let dark = 0;
  for (const row of mod) for (const v of row) dark += v;
  score += Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;
  return score;
}

function buildMatrix(text) {
  const bytes = Array.from(Buffer.from(String(text), 'utf8'));
  const version = chooseVersion(bytes.length);
  const size = sizeOf(version);
  const reserved = reservedMask(version);
  const codewords = interleave(encodeData(bytes, version), version);
  let best = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask += 1) {
    const mod = Array.from({ length: size }, () => Array(size).fill(0));
    drawFinder(mod, 0, 0);
    drawFinder(mod, size - 7, 0);
    drawFinder(mod, 0, size - 7);
    for (let i = 8; i < size - 8; i += 1) {
      mod[6][i] = i % 2 === 0 ? 1 : 0;
      mod[i][6] = i % 2 === 0 ? 1 : 0;
    }
    for (const cy of ALIGN[version]) {
      for (const cx of ALIGN[version]) {
        if (!inFinder(cx, cy, size)) drawAlign(mod, cx, cy);
      }
    }
    placeData(mod, reserved, codewords, mask);
    placeFormat(mod, mask);
    placeVersion(mod, version);
    const score = penalty(mod);
    if (score < bestScore) {
      bestScore = score;
      best = mod;
    }
  }
  return best;
}

async function qrPngDataUrl(text, pixelSize = 220) {
  const matrix = buildMatrix(text);
  const n = matrix.length;
  const quiet = 4;
  const dim = n + quiet * 2;
  const scale = Math.max(1, Math.floor(pixelSize / dim));
  const out = dim * scale;
  const raw = Buffer.alloc(out * out);
  for (let y = 0; y < out; y += 1) {
    for (let x = 0; x < out; x += 1) {
      const mx = Math.floor(x / scale) - quiet;
      const my = Math.floor(y / scale) - quiet;
      const dark = mx >= 0 && my >= 0 && mx < n && my < n && matrix[my][mx] === 1;
      raw[y * out + x] = dark ? 0 : 255;
    }
  }
  const png = await sharp(raw, { raw: { width: out, height: out, channels: 1 } }).png().toBuffer();
  return `data:image/png;base64,${png.toString('base64')}`;
}

module.exports = {
  qrPngDataUrl,
  buildMatrix,
};
