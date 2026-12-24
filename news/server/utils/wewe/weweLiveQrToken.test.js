'use strict';

const assert = require('assert');

function loadToken() {
  delete require.cache[require.resolve('./weweLiveQrToken')];
  return require('./weweLiveQrToken');
}

function withEnv(vars, fn) {
  const keys = Object.keys(vars);
  const prev = {};
  for (const key of keys) {
    prev[key] = process.env[key];
    if (vars[key] === undefined) delete process.env[key];
    else process.env[key] = vars[key];
  }
  try {
    return fn();
  } finally {
    for (const key of keys) {
      if (prev[key] === undefined) delete process.env[key];
      else process.env[key] = prev[key];
    }
    delete require.cache[require.resolve('./weweLiveQrToken')];
  }
}

withEnv({
  WEWE_LIVE_QR_SECRET: undefined,
  APP_SECRET: 'should-not-be-used-as-live-qr-secret',
  JWT_SECRET: 'should-not-be-used-as-live-qr-secret',
}, () => {
  const tokenApi = loadToken();
  assert.throws(() => tokenApi.signLiveQrToken(), /WEWE_LIVE_QR_SECRET/);
  assert.deepStrictEqual(tokenApi.verifyLiveQrToken('a.b'), { ok: false, error: 'secret_unconfigured' });
});

withEnv({ WEWE_LIVE_QR_SECRET: 'wewe-live-qr-dev-secret' }, () => {
  const tokenApi = loadToken();
  assert.throws(() => tokenApi.signLiveQrToken(), /WEWE_LIVE_QR_SECRET/);
});

withEnv({ WEWE_LIVE_QR_SECRET: 'unit-test-live-qr-secret-value-32' }, () => {
  const tokenApi = loadToken();
  const signed = tokenApi.signLiveQrToken({ ttlHours: 2 });
  const verified = tokenApi.verifyLiveQrToken(signed.token);
  assert.strictEqual(verified.ok, true);
});

console.log('weweLiveQrToken.test.js ok');
