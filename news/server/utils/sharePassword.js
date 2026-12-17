'use strict';

const bcrypt = require('bcrypt');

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

async function assertSharePassword(link, req) {
  if (!passwordRequired(link)) return { ok: true };
  const given = decodeSharePasswordHeader(req.headers['x-share-password']);
  if (!given) {
    return { ok: false, status: 403, message: '需要访问密码' };
  }
  if (!link.password_hash) {
    return { ok: false, status: 403, message: '分享链接密码配置异常，请联系管理员' };
  }
  const ok = await bcrypt.compare(given, link.password_hash);
  if (!ok) return { ok: false, status: 403, message: '密码错误' };
  return { ok: true };
}

module.exports = { assertSharePassword };
