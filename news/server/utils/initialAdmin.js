'use strict';

const crypto = require('crypto');

const LEGACY_DEFAULT_PASSWORD = 'wenchao';

function resolveInitialAdminPassword() {
  const fromEnv = String(process.env.ADMIN_INITIAL_PASSWORD || '').trim();
  if (fromEnv) {
    if (fromEnv.length < 8) {
      throw new Error('ADMIN_INITIAL_PASSWORD 至少 8 位');
    }
    return { password: fromEnv, generated: false };
  }
  return {
    password: crypto.randomBytes(12).toString('base64url'),
    generated: true,
  };
}

module.exports = {
  LEGACY_DEFAULT_PASSWORD,
  resolveInitialAdminPassword,
};
