'use strict';

const assert = require('assert');
const sharp = require('sharp');
const { internalQrPath, encodeableLoginUrl, decodeDataImage, toBrowserQr } = require('./liveQrImage');
const { qrPngDataUrl, buildMatrix } = require('./qrPng');

assert.strictEqual(internalQrPath('/static/qrcode.png'), '/static/qrcode.png');
assert.strictEqual(internalQrPath('/we-mp-rss/static/qrcode.png'), '/static/qrcode.png');
assert.strictEqual(internalQrPath('http://we-mp-rss:8001/static/qrcode.png'), '/static/qrcode.png');
assert.strictEqual(internalQrPath('https://evil.example/static/qrcode.png'), '');
assert.strictEqual(internalQrPath('http://we-mp-rss:8001/../etc/passwd'), '');
assert.strictEqual(internalQrPath('http://we-mp-rss:8001/api/v1/wx/mps/abc'), '');

assert.strictEqual(
  encodeableLoginUrl('https://open.weixin.qq.com/connect/confirm?uuid=abc'),
  'https://open.weixin.qq.com/connect/confirm?uuid=abc'
);
assert.strictEqual(encodeableLoginUrl('javascript:alert(1)'), '');
assert.strictEqual(encodeableLoginUrl('https://user:pass@example.com/x'), '');

const png1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);
const dataUrl = `data:image/png;base64,${png1x1.toString('base64')}`;
assert.ok(decodeDataImage(dataUrl).startsWith('data:image/png;base64,'));

(async () => {
  const qr = await qrPngDataUrl('https://open.weixin.qq.com/connect/confirm?uuid=test');
  assert.ok(qr.startsWith('data:image/png;base64,'));
  const png = Buffer.from(qr.split(',')[1], 'base64');
  assert.strictEqual(png[0], 0x89);
  assert.strictEqual(png[1], 0x50);

  const matrix = buildMatrix('HELLO');
  const helloMatrix = [
    '#######.##.#..#######',
    '#.....#..##.#.#.....#',
    '#.###.#..####.#.###.#',
    '#.###.#.#..#..#.###.#',
    '#.###.#.#...#.#.###.#',
    '#.....#.#.##..#.....#',
    '#######.#.#.#.#######',
    '........#####........',
    '#...#.######.#####..#',
    '...###..#.###..#.####',
    '#.##..#.#.##..###..#.',
    '###..#...#...##.#....',
    '..#.###..#..###...##.',
    '........###.###..#.##',
    '#######.##..##...#.#.',
    '#.....#....##..#...#.',
    '#.###.#.#..#..###.#.#',
    '#.###.#....##....#.##',
    '#.###.#..###..####...',
    '#.....#..#...##......',
    '#######.#...#####.#.#',
  ];
  assert.strictEqual(matrix.length, 21);
  assert.deepStrictEqual(
    matrix.map((row) => row.map((v) => (v ? '#' : '.')).join('')),
    helloMatrix
  );

  const { data, info } = await sharp(png).greyscale().raw().toBuffer({ resolveWithObject: true });
  assert.ok(info.width >= 21);
  assert.ok(data[0] > 200);

  const inlined = await toBrowserQr({
    uuid: 'u1',
    scanUrl: dataUrl,
    isImage: true,
  });
  assert.ok(inlined.scanUrl.startsWith('data:image/png;base64,'));
  assert.ok(!String(inlined.scanUrl).includes('/we-mp-rss/'));

  const generated = await toBrowserQr({
    uuid: 'u2',
    scanUrl: 'https://open.weixin.qq.com/connect/confirm?uuid=test',
    isImage: false,
  });
  assert.ok(generated.scanUrl.startsWith('data:image/png;base64,'));

  console.log('liveQrImage.test.js ok');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
