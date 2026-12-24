'use strict';

const { assertPublicHttpUrl } = require('../publicHttpUrl');

function preferHttpsCsrcUrl(url) {
  const u = String(url || '').trim();
  if (u.startsWith('http://') && u.includes('csrc.gov.cn')) return `https://${u.slice('http://'.length)}`;
  return u;
}

function isCsrcHost(host) {
  const name = String(host || '').replace(/\.$/, '').toLowerCase();
  return name === 'csrc.gov.cn' || name.endsWith('.csrc.gov.cn');
}

function overseasUrlError(message) {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
}

async function assertOverseasFilingUrl(raw) {
  const text = preferHttpsCsrcUrl(raw);
  if (!text) throw overseasUrlError('境外备案地址无效');
  let parsed;
  try {
    parsed = await assertPublicHttpUrl(text);
  } catch {
    throw overseasUrlError('不允许访问该地址');
  }
  if (!isCsrcHost(parsed.hostname)) {
    throw overseasUrlError('境外备案只允许证监会站点地址');
  }
  return parsed.href;
}

module.exports = {
  preferHttpsCsrcUrl,
  isCsrcHost,
  assertOverseasFilingUrl,
};
