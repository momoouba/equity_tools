'use strict';

const UNSAFE_CLIENT_MESSAGE = /sql|syntax|econn|enotfound|enoent|er_[a-z0-9_]+|password|secret|token|stack|mysql|postgres|\/opt\/|\\\\|[A-Za-z]:\\/i;

function sanitizeLogText(value, maxLen = 300) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function isPublicSafeMessage(message) {
  const text = String(message || '').trim();
  if (!text || text.length > 180) return false;
  if (UNSAFE_CLIENT_MESSAGE.test(text)) return false;
  return true;
}

function clientSafeErrorMessage(error, fallback, httpStatus) {
  const status = Number(httpStatus || (error && (error.statusCode || error.status)));
  const message = error && typeof error.message === 'string' ? error.message.trim() : '';
  if (!(status >= 400 && status < 500)) return fallback;
  if (isPublicSafeMessage(message)) return message;
  return fallback;
}

module.exports = {
  sanitizeLogText,
  isPublicSafeMessage,
  clientSafeErrorMessage,
};
