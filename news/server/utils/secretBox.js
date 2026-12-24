'use strict';

const crypto = require('crypto');

const CBC_ALGO = 'aes-256-cbc';
const GCM_ALGO = 'aes-256-gcm';
const CBC_IV_LEN = 16;
const GCM_IV_LEN = 12;
const GCM_TAG_LEN = 16;
const GCM_PREFIX = 'gcm1:';
const MIN_SECRET_LEN = 32;
const EXAMPLE_SECRETS = new Set([
  'listing-default-secret-change-me',
  'wewe-live-qr-dev-secret',
  '请换成随机长串',
  '请替换',
  'changeme',
  'change-me',
]);

function secretError(message) {
  const err = new Error(message);
  err.code = 'SECRET_BOX_UNAVAILABLE';
  return err;
}

function normalizeSecret(value) {
  return String(value || '').trim();
}

function isExampleSecret(value) {
  const text = normalizeSecret(value);
  if (!text) return true;
  if (EXAMPLE_SECRETS.has(text)) return true;
  return text.startsWith('请换') || text.startsWith('请替换');
}

function assertListingSecretKey() {
  const key = normalizeSecret(process.env.LISTING_SECRET_KEY);
  if (!key || key.length < MIN_SECRET_LEN || isExampleSecret(key)) {
    throw secretError('LISTING_SECRET_KEY 未配置或过短');
  }
  return key;
}

function deriveKey(secret) {
  return crypto.createHash('sha256').update(String(secret)).digest();
}

function currentKey() {
  return deriveKey(assertListingSecretKey());
}

function uniqueSecrets(values) {
  const out = [];
  const seen = new Set();
  for (const value of values) {
    const text = normalizeSecret(value);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

function legacyDecryptSecrets() {
  const previous = normalizeSecret(process.env.LISTING_SECRET_KEY_PREVIOUS);
  const current = normalizeSecret(process.env.LISTING_SECRET_KEY);
  // 轮换时 PRIORITY 用 PREVIOUS。未轮换时先试当前 LISTING，再试旧派生串。
  // 第一次写入 LISTING 时，旧 CBC 仍靠 APP_SECRET / JWT_SECRET / 公开回退串解开。
  if (previous) {
    return uniqueSecrets([
      previous,
      process.env.APP_SECRET,
      process.env.JWT_SECRET,
      'listing-default-secret-change-me',
      current,
    ]);
  }
  return uniqueSecrets([
    current,
    process.env.APP_SECRET,
    process.env.JWT_SECRET,
    'listing-default-secret-change-me',
  ]);
}

function gcmDecryptSecrets() {
  return uniqueSecrets([
    process.env.LISTING_SECRET_KEY,
    process.env.LISTING_SECRET_KEY_PREVIOUS,
  ]);
}

function isCbcSealed(value) {
  const raw = String(value || '');
  const idx = raw.indexOf(':');
  if (idx !== 32) return false;
  const ivHex = raw.slice(0, idx);
  const dataHex = raw.slice(idx + 1);
  if (!/^[0-9a-f]{32}$/i.test(ivHex)) return false;
  if (!/^[0-9a-f]+$/i.test(dataHex) || dataHex.length < 32 || dataHex.length % 2 !== 0) return false;
  return true;
}

function isGcmSealed(value) {
  const raw = String(value || '');
  if (!raw.startsWith(GCM_PREFIX)) return false;
  const parts = raw.slice(GCM_PREFIX.length).split(':');
  if (parts.length !== 3) return false;
  const [ivHex, tagHex, dataHex] = parts;
  if (!/^[0-9a-f]{24}$/i.test(ivHex)) return false;
  if (!/^[0-9a-f]{32}$/i.test(tagHex)) return false;
  if (!/^[0-9a-f]*$/i.test(dataHex) || dataHex.length % 2 !== 0) return false;
  return true;
}

function isSealed(value) {
  return isGcmSealed(value) || isCbcSealed(value);
}

function encryptGcm(plainText, key) {
  const iv = crypto.randomBytes(GCM_IV_LEN);
  const cipher = crypto.createCipheriv(GCM_ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${GCM_PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptGcmWithKey(raw, key) {
  const parts = raw.slice(GCM_PREFIX.length).split(':');
  const iv = Buffer.from(parts[0], 'hex');
  const tag = Buffer.from(parts[1], 'hex');
  const data = Buffer.from(parts[2], 'hex');
  if (iv.length !== GCM_IV_LEN || tag.length !== GCM_TAG_LEN) {
    throw secretError('密封数据校验失败');
  }
  const decipher = crypto.createDecipheriv(GCM_ALGO, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

function decryptCbcWithKey(raw, key) {
  const iv = Buffer.from(raw.slice(0, 32), 'hex');
  const data = Buffer.from(raw.slice(33), 'hex');
  const decipher = crypto.createDecipheriv(CBC_ALGO, key, iv);
  const plain = Buffer.concat([decipher.update(data), decipher.final()]);
  const cipher = crypto.createCipheriv(CBC_ALGO, key, iv);
  const again = Buffer.concat([cipher.update(plain), cipher.final()]);
  if (again.length !== data.length || !crypto.timingSafeEqual(again, data)) {
    throw secretError('密封数据校验失败');
  }
  return plain.toString('utf8');
}

function tryDecrypt(raw, secrets, decryptFn) {
  for (const secret of secrets) {
    try {
      return decryptFn(raw, deriveKey(secret));
    } catch (_) {
      /* try next */
    }
  }
  return null;
}

function encryptText(plainText) {
  if (plainText === undefined || plainText === null) return '';
  const text = String(plainText);
  if (!text) return '';
  return encryptGcm(text, currentKey());
}

function decryptText(cipherText) {
  if (cipherText === undefined || cipherText === null) return '';
  const raw = String(cipherText);
  if (!raw) return '';
  if (isGcmSealed(raw)) {
    const plain = tryDecrypt(raw, gcmDecryptSecrets(), decryptGcmWithKey);
    if (plain == null) throw secretError('密封数据校验失败');
    return plain;
  }
  if (isCbcSealed(raw)) {
    const plain = tryDecrypt(raw, legacyDecryptSecrets(), decryptCbcWithKey);
    if (plain == null) throw secretError('密封数据校验失败');
    return plain;
  }
  return raw;
}

function isCurrentGcm(value) {
  if (!isGcmSealed(value)) return false;
  try {
    decryptGcmWithKey(String(value), currentKey());
    return true;
  } catch (_) {
    return false;
  }
}

function sealSecret(value) {
  if (value === undefined || value === null) return '';
  const text = String(value);
  if (!text) return '';
  if (isCurrentGcm(text)) return text;
  return encryptText(decryptText(text));
}

function openSecret(value) {
  return decryptText(value);
}

function isSecretPlaceholder(value) {
  const s = String(value ?? '').trim();
  return s === '' || s === '***' || s === '****' || s === '******';
}

function maskToken(token) {
  const s = String(token || '');
  if (!s) return '';
  if (s.length <= 12) return '******';
  return `${s.slice(0, 6)}******${s.slice(-4)}`;
}

module.exports = {
  encryptText,
  decryptText,
  isSealed,
  isGcmSealed,
  isCbcSealed,
  isCurrentGcm,
  sealSecret,
  openSecret,
  isSecretPlaceholder,
  maskToken,
  assertListingSecretKey,
};
