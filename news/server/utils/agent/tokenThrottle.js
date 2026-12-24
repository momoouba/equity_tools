'use strict';

const WINDOW_MS = 15 * 60 * 1000;
const CLIENT_IP_MAX = 5;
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

function clientIpKey(clientId, ip) {
  return `c:${String(clientId || '').slice(0, 64)}|${String(ip || '').slice(0, 64)}`;
}

function ipKey(ip) {
  return `i:${String(ip || '').slice(0, 64)}`;
}

function agentTokenLocked(clientId, ip) {
  const now = Date.now();
  return recentCount(clientIpKey(clientId, ip), now) >= CLIENT_IP_MAX
    || recentCount(ipKey(ip), now) >= IP_MAX;
}

function recordAgentTokenFailure(clientId, ip) {
  const now = Date.now();
  for (const key of [clientIpKey(clientId, ip), ipKey(ip)]) {
    const list = prune(buckets.get(key) || [], now);
    list.push(now);
    buckets.set(key, list);
  }
}

function clearAgentTokenFailures(clientId, ip) {
  buckets.delete(clientIpKey(clientId, ip));
}

function requireAgentAllowlist() {
  return String(process.env.NODE_ENV || '').trim() === 'production';
}

module.exports = {
  agentTokenLocked,
  recordAgentTokenFailure,
  clearAgentTokenFailures,
  requireAgentAllowlist,
};
