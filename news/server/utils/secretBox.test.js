'use strict';

const assert = require('assert');
const crypto = require('crypto');

const TEST_KEY = 'unit-test-listing-secret-key-32b';
const PREV_KEY = 'unit-test-previous-listing-key-32';
const LEGACY_DEFAULT = 'listing-default-secret-change-me';

function loadBox() {
  delete require.cache[require.resolve('./secretBox')];
  return require('./secretBox');
}

function withEnv(vars, fn) {
  const keys = Object.keys(vars);
  const prev = {};
  for (const key of keys) {
    prev[key] = process.env[key];
    if (vars[key] === undefined) delete process.env[key];
    else process.env[key] = vars[key];
  }
  try {
    return fn();
  } finally {
    for (const key of keys) {
      if (prev[key] === undefined) delete process.env[key];
      else process.env[key] = prev[key];
    }
    delete require.cache[require.resolve('./secretBox')];
  }
}

function encryptCbc(plain, secret) {
  const key = crypto.createHash('sha256').update(String(secret)).digest();
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `${iv.toString('hex')}:${encrypted.toString('hex')}`;
}

withEnv({ LISTING_SECRET_KEY: undefined, LISTING_SECRET_KEY_PREVIOUS: undefined }, () => {
  const box = loadBox();
  assert.throws(() => box.assertListingSecretKey(), /LISTING_SECRET_KEY/);
});

withEnv({ LISTING_SECRET_KEY: 'short' }, () => {
  const box = loadBox();
  assert.throws(() => box.assertListingSecretKey(), /LISTING_SECRET_KEY/);
});

withEnv({ LISTING_SECRET_KEY: LEGACY_DEFAULT }, () => {
  const box = loadBox();
  assert.throws(() => box.assertListingSecretKey(), /LISTING_SECRET_KEY/);
});

withEnv({
  LISTING_SECRET_KEY: TEST_KEY,
  LISTING_SECRET_KEY_PREVIOUS: undefined,
  APP_SECRET: undefined,
  JWT_SECRET: undefined,
}, () => {
  const box = loadBox();
  const sealed = box.encryptText('smtp-secret');
  assert.ok(sealed.startsWith('gcm1:'));
  assert.strictEqual(box.decryptText(sealed), 'smtp-secret');
  assert.strictEqual(box.isCurrentGcm(sealed), true);
  assert.strictEqual(box.sealSecret(sealed), sealed);

  const cbc = encryptCbc('old-cbc-secret', TEST_KEY);
  assert.strictEqual(box.isSealed(cbc), true);
  assert.strictEqual(box.decryptText(cbc), 'old-cbc-secret');
  const resealed = box.sealSecret(cbc);
  assert.ok(resealed.startsWith('gcm1:'));
  assert.strictEqual(box.decryptText(resealed), 'old-cbc-secret');

  const legacy = encryptCbc('from-default', LEGACY_DEFAULT);
  assert.strictEqual(box.decryptText(legacy), 'from-default');

  assert.throws(() => box.decryptText(`gcm1:${'00'.repeat(12)}:${'11'.repeat(16)}:abcd`), /密封数据校验失败/);
  assert.strictEqual(box.decryptText('plain-not-sealed'), 'plain-not-sealed');
});

withEnv({
  LISTING_SECRET_KEY: TEST_KEY,
  LISTING_SECRET_KEY_PREVIOUS: PREV_KEY,
}, () => {
  const box = loadBox();
  const oldGcm = (() => {
    process.env.LISTING_SECRET_KEY = PREV_KEY;
    const prevBox = loadBox();
    const value = prevBox.encryptText('rotated');
    process.env.LISTING_SECRET_KEY = TEST_KEY;
    return value;
  })();
  const boxAfter = loadBox();
  assert.strictEqual(boxAfter.decryptText(oldGcm), 'rotated');
  const resealed = boxAfter.sealSecret(oldGcm);
  assert.ok(boxAfter.isCurrentGcm(resealed));
  assert.strictEqual(boxAfter.decryptText(resealed), 'rotated');
});

console.log('secretBox.test.js ok');
