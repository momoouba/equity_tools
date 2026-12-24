'use strict';

const Module = require('module');
const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === '../db' || request === './db' || /(^|[\\/])db$/.test(request)) {
    return { query: async () => [], execute: async () => [] };
  }
  return originalLoad.apply(this, arguments);
};

const assert = require('assert');
const { generateEmailContent } = require('./emailSender');

const html = generateEmailContent({
  被投企业: {
    '测试企业': [
      {
        title: '<img src=x onerror=alert(1)>标题',
        news_abstract: '<script>alert(1)</script>摘要',
        keywords: ['<b>标签</b>'],
        source_url: 'javascript:alert(1)',
        account_name: '<svg/onload=alert(1)>',
        public_time: '2026-12-24 10:00:00',
        sentiment: 'neutral',
        enterprise_abbreviation: '测试企业',
        enterprise_full_name: '测试企业有限公司',
      },
    ],
  },
}, '2026-12-24');

assert.ok(!html.includes('<img src=x'));
assert.ok(!html.includes('<script>'));
assert.ok(!html.includes('javascript:alert(1)'));
assert.ok(!html.includes('<svg/onload'));
assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;标题'));
assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;摘要'));
assert.ok(html.includes('&lt;b&gt;标签&lt;/b&gt;'));
assert.ok(!html.includes('原文链接'));

const linked = generateEmailContent({
  被投企业: {
    '测试企业': [
      {
        title: '正常标题',
        news_abstract: '正常摘要',
        source_url: 'https://example.com/news?a=1&b=2',
        account_name: '测试号',
        public_time: '2026-12-24 10:00:00',
        enterprise_abbreviation: '测试企业',
        enterprise_full_name: '测试企业有限公司',
      },
    ],
  },
}, '2026-12-24');

assert.ok(linked.includes('href="https://example.com/news?a=1&amp;b=2"'));
assert.ok(linked.includes('原文链接'));

console.log('emailSender.escape.test.js ok');
