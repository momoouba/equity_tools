const crypto = require('crypto');

const ALGO = 'aes-256-cbc';
const IV_LEN = 16;

function buildKey() {
  const secret =
    process.env.LISTING_SECRET_KEY ||
    process.env.APP_SECRET ||
    process.env.JWT_SECRET ||
    'listing-default-secret-change-me';
  return crypto.createHash('sha256').update(String(secret)).digest();
}

function isSealed(value) {
  const raw = String(value || '');
  const idx = raw.indexOf(':');
  if (idx !== 32) return false;
  const ivHex = raw.slice(0, idx);
  const dataHex = raw.slice(idx + 1);
  if (!/^[0-9a-f]{32}$/i.test(ivHex)) return false;
  if (!/^[0-9a-f]+$/i.test(dataHex) || dataHex.length < 32 || dataHex.length % 2 !== 0) return false;
  return true;
}

function encryptText(plainText) {
  if (plainText === undefined || plainText === null) return '';
  const text = String(plainText);
  if (!text) return '';
  const iv = crypto.randomBytes(IV_LEN);
  const key = buildKey();
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return `${iv.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptText(cipherText) {
  if (cipherText === undefined || cipherText === null) return '';
  const raw = String(cipherText);
  if (!raw || !isSealed(raw)) return raw;
  try {
    const ivHex = raw.slice(0, 32);
    const dataHex = raw.slice(33);
    const iv = Buffer.from(ivHex, 'hex');
    const data = Buffer.from(dataHex, 'hex');
    const key = buildKey();
    const decipher = crypto.createDecipheriv(ALGO, key, iv);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return decrypted.toString('utf8');
  } catch (_) {
    return raw;
  }
}

function sealSecret(value) {
  if (value === undefined || value === null) return '';
  const text = String(value);
  if (!text) return '';
  if (isSealed(text)) return text;
  return encryptText(text);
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
  sealSecret,
  openSecret,
  isSecretPlaceholder,
  maskToken,
};
