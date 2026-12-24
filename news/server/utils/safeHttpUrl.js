'use strict';

function safeHttpUrl(raw) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text || text === '无') return '';
  try {
    const parsed = new URL(text);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    if (parsed.username || parsed.password) return '';
    return parsed.href;
  } catch {
    return '';
  }
}

function normalizeOptionalHttpUrl(raw) {
  const text = String(raw == null ? '' : raw).trim();
  if (!text) return { ok: true, value: '' };
  const safe = safeHttpUrl(text);
  if (!safe) return { ok: false, value: '' };
  return { ok: true, value: safe };
}

module.exports = {
  safeHttpUrl,
  normalizeOptionalHttpUrl,
};
