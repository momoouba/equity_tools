'use strict';

const assert = require('assert');
const { assertMpRssCredentials } = require('./mpRssClient');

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
  }
}

withEnv({
  MP_RSS_USERNAME: undefined,
  MP_RSS_PASSWORD: undefined,
  MP_RSS_ACCESS_KEY: undefined,
  MP_RSS_TOKEN: undefined,
}, () => {
  assert.throws(() => assertMpRssCredentials(), /未配置 we-mp-rss 登录凭据/);
});

withEnv({
  MP_RSS_USERNAME: 'admin',
  MP_RSS_PASSWORD: undefined,
  MP_RSS_ACCESS_KEY: undefined,
  MP_RSS_TOKEN: undefined,
}, () => {
  assert.throws(() => assertMpRssCredentials(), /未配置 we-mp-rss 登录凭据/);
});

withEnv({
  MP_RSS_USERNAME: 'collector',
  MP_RSS_PASSWORD: 'not-the-public-default',
  MP_RSS_ACCESS_KEY: undefined,
  MP_RSS_TOKEN: undefined,
}, () => {
  const cfg = assertMpRssCredentials();
  assert.strictEqual(cfg.username, 'collector');
});

withEnv({
  MP_RSS_USERNAME: undefined,
  MP_RSS_PASSWORD: undefined,
  MP_RSS_ACCESS_KEY: 'ak-test',
  MP_RSS_TOKEN: undefined,
}, () => {
  const cfg = assertMpRssCredentials();
  assert.strictEqual(cfg.accessKey, 'ak-test');
});

console.log('mpRssClient.credentials.test.js ok');
