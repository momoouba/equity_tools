'use strict';

const assert = require('assert');
const {
  isBlockedIp,
  isWechatArticleUrl,
  resolveWechatArticleUrl,
  assertPublicHttpUrl,
  assertNewsApiUrl,
  assertLlmEndpoint,
} = require('./publicHttpUrl');

async function rejects(fn) {
  let failed = false;
  try {
    await fn();
  } catch (err) {
    failed = err && err.code === 'PUBLIC_URL_BLOCKED';
  }
  assert.strictEqual(failed, true);
}

(async () => {
  assert.strictEqual(isBlockedIp('127.0.0.1'), true);
  assert.strictEqual(isBlockedIp('10.0.0.8'), true);
  assert.strictEqual(isBlockedIp('192.168.1.1'), true);
  assert.strictEqual(isBlockedIp('169.254.169.254'), true);
  assert.strictEqual(isBlockedIp('172.22.0.3'), true);
  assert.strictEqual(isBlockedIp('8.8.8.8'), false);
  assert.strictEqual(isBlockedIp('114.141.181.181'), false);

  await rejects(() => assertPublicHttpUrl('http://127.0.0.1/'));
  await rejects(() => assertPublicHttpUrl('http://169.254.169.254/latest/meta-data'));
  await rejects(() => assertPublicHttpUrl('file:///etc/passwd'));
  await assertPublicHttpUrl('https://api.qichacha.com/CompanyNews/SearchNews');
  await assertPublicHttpUrl('http://114.141.181.181:8000/dofp/v2/ipaas/query/newsAndPubnote');

  await assertNewsApiUrl('https://api.qichacha.com/CompanyNews/SearchNews', '企查查');
  await rejects(() => assertNewsApiUrl('https://example.com/CompanyNews/SearchNews', '企查查'));
  await rejects(() => assertNewsApiUrl('http://api.qichacha.com/CompanyNews/SearchNews', '企查查'));
  await assertNewsApiUrl('http://114.141.181.181:8000/dofp/v2/ipaas/query/execPers', '上海国际集团');
  await rejects(() => assertNewsApiUrl('http://8.8.8.8/dofp', '上海国际集团'));
  await assertNewsApiUrl('https://example.com/xinbang', '新榜');

  await assertLlmEndpoint('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', 'alibaba');
  await rejects(() => assertLlmEndpoint('http://dashscope.aliyuncs.com/compatible-mode/v1', 'alibaba'));
  await rejects(() => assertLlmEndpoint('https://169.254.169.254/', 'openai'));
  await rejects(() => assertLlmEndpoint('https://evil.example/v1/chat/completions', 'openai'));
  await assertLlmEndpoint('https://direct-gateway.di-matrix.ai/v1/chat/completions', 'gateway');

  assert.strictEqual(isWechatArticleUrl('https://mp.weixin.qq.com/s/abc'), true);
  assert.strictEqual(isWechatArticleUrl('http://169.254.169.254/?mp.weixin.qq.com'), false);
  assert.strictEqual(isWechatArticleUrl('https://evil.example/mp.weixin.qq.com'), false);
  assert.strictEqual(
    resolveWechatArticleUrl('https://mp.weixin.qq.com/s?wappoc_appmsgcaptcha=1&target_url=' + encodeURIComponent('https://mp.weixin.qq.com/s/abc')),
    'https://mp.weixin.qq.com/s/abc'
  );
  assert.strictEqual(
    resolveWechatArticleUrl('https://mp.weixin.qq.com/s?wappoc_appmsgcaptcha=1&target_url=' + encodeURIComponent('http://169.254.169.254/')),
    null
  );

  console.log('publicHttpUrl.test.js ok');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
