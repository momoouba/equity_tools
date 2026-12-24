'use strict';

const crypto = require('crypto');
const bcrypt = require('bcrypt');
const {
  sharePasswordClient,
  sharePasswordLocked,
  recordSharePasswordFailure,
  clearSharePasswordFailures,
} = require('./sharePasswordThrottle');

const SHARE_PASSWORD_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*';

function passwordRequired(link) {
  return Number(link?.has_password) === 1 || link?.has_password === true;
}

function decodeSharePasswordHeader(raw) {
  const value = raw == null ? '' : String(raw);
  if (!value.startsWith('b64.')) return value;
  try {
    return Buffer.from(value.slice(4), 'base64').toString('utf8');
  } catch {
    return '';
  }
}

function generateSharePassword(length = 12) {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += SHARE_PASSWORD_CHARS[crypto.randomInt(SHARE_PASSWORD_CHARS.length)];
  }
  return out;
}

function resolveSharePassword(hasPassword, password) {
  if (!hasPassword) return '';
  const given = String(password == null ? '' : password).trim();
  if (given) {
    if (given.length < 6) {
      const err = new Error('分享密码至少 6 位');
      err.statusCode = 400;
      throw err;
    }
    return given;
  }
  return generateSharePassword(12);
}

function lockedResult() {
  return { ok: false, status: 429, message: '密码尝试过多，请稍后再试' };
}

async function verifySharePassword(link, req, password) {
  if (!passwordRequired(link)) return { ok: true };
  const { token, ip } = sharePasswordClient(req);
  if (sharePasswordLocked(token, ip)) return lockedResult();
  if (!password) {
    return { ok: false, status: 400, message: '请输入密码' };
  }
  if (!link.password_hash) {
    return { ok: false, status: 500, message: '密码验证失败' };
  }
  const ok = await bcrypt.compare(String(password), link.password_hash);
  if (!ok) {
    recordSharePasswordFailure(token, ip);
    if (sharePasswordLocked(token, ip)) return lockedResult();
    return { ok: false, status: 401, message: '密码错误' };
  }
  clearSharePasswordFailures(token, ip);
  return { ok: true };
}

async function assertSharePassword(link, req) {
  if (!passwordRequired(link)) return { ok: true };
  const given = decodeSharePasswordHeader(req.headers['x-share-password']);
  if (!given) {
    return { ok: false, status: 403, message: '需要访问密码' };
  }
  const result = await verifySharePassword(link, req, given);
  if (!result.ok && result.status === 401) {
    return { ok: false, status: 403, message: '密码错误' };
  }
  if (!result.ok && result.status === 400) {
    return { ok: false, status: 403, message: '需要访问密码' };
  }
  return result;
}

module.exports = {
  assertSharePassword,
  verifySharePassword,
  generateSharePassword,
  resolveSharePassword,
};
