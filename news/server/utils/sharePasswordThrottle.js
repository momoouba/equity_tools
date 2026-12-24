'use strict';

const { loginClientAddress } = require('./auth/loginThrottle');

const WINDOW_MS = 15 * 60 * 1000;
const TOKEN_IP_MAX = 5;
const IP_MAX = 20;
const buckets = new Map();

function prune(list, now) {
  return list.filter((ts) => now - ts < WINDOW_MS);
}

function recentCount(key, now) {
  const list = prune(buckets.get(key) || [], now);
  if (list.length) buckets.set(key, list);
  else buckets.delete(key);
  return list.length;
}

function tokenIpKey(token, ip) {
  return `t:${String(token || '').slice(0, 80)}|${String(ip || '').slice(0, 64)}`;
}

function ipKey(ip) {
  return `i:${String(ip || '').slice(0, 64)}`;
}

function sharePasswordClient(req) {
  return {
    token: String(req.params?.token || req.query?.token || '').trim(),
    ip: loginClientAddress(req),
  };
}

function sharePasswordLocked(token, ip) {
  const now = Date.now();
  return recentCount(tokenIpKey(token, ip), now) >= TOKEN_IP_MAX
    || recentCount(ipKey(ip), now) >= IP_MAX;
}

function recordSharePasswordFailure(token, ip) {
  const now = Date.now();
  for (const key of [tokenIpKey(token, ip), ipKey(ip)]) {
    const list = prune(buckets.get(key) || [], now);
    list.push(now);
    buckets.set(key, list);
  }
}

function clearSharePasswordFailures(token, ip) {
  buckets.delete(tokenIpKey(token, ip));
}

module.exports = {
  sharePasswordClient,
  sharePasswordLocked,
  recordSharePasswordFailure,
  clearSharePasswordFailures,
};
