'use strict';

const WINDOW_MS = 15 * 60 * 1000;
const IP_MAX = 20;
const DELAY_AFTER = 5;
const buckets = new Map();

function accountKey(account) {
  return `a:${String(account || '').trim().toLowerCase().slice(0, 64)}`;
}

function ipKey(ip) {
  return `i:${String(ip || '').trim().slice(0, 64)}`;
}

function prune(list, now) {
  return list.filter((ts) => now - ts < WINDOW_MS);
}

function recentCount(key, now) {
  const list = prune(buckets.get(key) || [], now);
  if (list.length) buckets.set(key, list);
  else buckets.delete(key);
  return list.length;
}

function loginClientAddress(req) {
  const parts = String(req.headers['x-forwarded-for'] || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const last = parts.length ? parts[parts.length - 1] : '';
  return (last || req.ip || '').slice(0, 64);
}

function recordLoginFailure(account, ip) {
  const now = Date.now();
  for (const key of [accountKey(account), ipKey(ip)]) {
    const list = prune(buckets.get(key) || [], now);
    list.push(now);
    buckets.set(key, list);
  }
}

function clearLoginFailures(account) {
  buckets.delete(accountKey(account));
}

function ipIsHot(ip) {
  return recentCount(ipKey(ip), Date.now()) >= IP_MAX;
}

function wrongPasswordDelayMs(account) {
  const n = recentCount(accountKey(account), Date.now());
  if (n < DELAY_AFTER) return 0;
  return Math.min(8000, 1000 * (2 ** Math.min(n - DELAY_AFTER, 3)));
}

module.exports = {
  loginClientAddress,
  recordLoginFailure,
  clearLoginFailures,
  ipIsHot,
  wrongPasswordDelayMs,
};
