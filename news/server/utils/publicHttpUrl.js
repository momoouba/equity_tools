'use strict';

const dns = require('dns');
const net = require('net');
const axios = require('axios');

const REDIRECT_LIMIT = 3;

function blockedError() {
  const error = new Error('不允许访问该地址');
  error.status = 400;
  error.code = 'PUBLIC_URL_BLOCKED';
  return error;
}

function isBlockedHostname(host) {
  const name = String(host || '').replace(/\.$/, '').toLowerCase();
  if (!name) return true;
  if (name === 'localhost' || name.endsWith('.localhost') || name.endsWith('.local')) return true;
  if (name === 'metadata' || name.endsWith('.internal')) return true;
  return false;
}

function isBlockedIp(ip) {
  let value = String(ip || '').trim().toLowerCase();
  if (value.startsWith('::ffff:')) {
    const mapped = value.slice('::ffff:'.length);
    if (net.isIPv4(mapped)) value = mapped;
  }
  if (net.isIPv4(value)) {
    const parts = value.split('.').map((part) => Number(part));
    if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (value === '::1' || value === '::' || value === '0:0:0:0:0:0:0:1') return true;
  if (value.startsWith('fc') || value.startsWith('fd')) return true;
  if (value.startsWith('fe8') || value.startsWith('fe9') || value.startsWith('fea') || value.startsWith('feb')) {
    return true;
  }
  return false;
}

function publicLookup(hostname, options, callback) {
  const host = String(hostname || '').replace(/^\[|\]$/g, '');
  if (isBlockedHostname(host)) {
    callback(blockedError());
    return;
  }
  if (net.isIP(host)) {
    if (isBlockedIp(host)) {
      callback(blockedError());
      return;
    }
    const family = net.isIP(host);
    if (options && options.all) {
      callback(null, [{ address: host, family }]);
    } else {
      callback(null, host, family);
    }
    return;
  }
  dns.lookup(host, { all: true, verbatim: true }, (err, addresses) => {
    if (err) {
      callback(err);
      return;
    }
    if (!addresses.length || addresses.some((item) => isBlockedIp(item.address))) {
      callback(blockedError());
      return;
    }
    if (options && options.all) {
      callback(null, addresses);
      return;
    }
    callback(null, addresses[0].address, addresses[0].family);
  });
}

async function assertPublicHttpUrl(raw) {
  let parsed;
  try {
    parsed = new URL(String(raw));
  } catch {
    throw blockedError();
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw blockedError();
  if (parsed.username || parsed.password) throw blockedError();
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (isBlockedHostname(host)) throw blockedError();
  if (net.isIP(host)) {
    if (isBlockedIp(host)) throw blockedError();
    return parsed;
  }
  let records;
  try {
    records = await dns.promises.lookup(host, { all: true, verbatim: true });
  } catch {
    throw blockedError();
  }
  if (!records.length || records.some((item) => isBlockedIp(item.address))) throw blockedError();
  return parsed;
}

async function axiosGetPublic(url, options = {}, hops = 0) {
  const current = await assertPublicHttpUrl(url);
  const userValidate = options.validateStatus;
  const response = await axios.get(current.href, {
    ...options,
    maxRedirects: 0,
    lookup: publicLookup,
    validateStatus: (status) => {
      if (status >= 300 && status < 400) return true;
      if (typeof userValidate === 'function') return userValidate(status);
      return status >= 200 && status < 300;
    },
  });
  if (response.status >= 300 && response.status < 400 && hops < REDIRECT_LIMIT) {
    const location = response.headers && response.headers.location;
    if (!location) return response;
    const next = new URL(location, current).href;
    return axiosGetPublic(next, options, hops + 1);
  }
  return response;
}

module.exports = {
  assertPublicHttpUrl,
  axiosGetPublic,
  isBlockedIp,
};
