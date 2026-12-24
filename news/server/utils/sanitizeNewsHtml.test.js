'use strict';

const assert = require('assert');
const { safeHttpUrl, normalizeOptionalHttpUrl } = require('./safeHttpUrl');
const { sanitizeNewsHtml, sanitizeNewsRow } = require('./sanitizeNewsHtml');

assert.strictEqual(safeHttpUrl('https://mp.weixin.qq.com/s/abc'), 'https://mp.weixin.qq.com/s/abc');
assert.strictEqual(safeHttpUrl('javascript:alert(1)'), '');
assert.strictEqual(safeHttpUrl('data:text/html,hi'), '');
assert.strictEqual(safeHttpUrl('https://user:pass@example.com/'), '');
assert.strictEqual(normalizeOptionalHttpUrl('').ok, true);
assert.strictEqual(normalizeOptionalHttpUrl('javascript:alert(1)').ok, false);

const cleaned = sanitizeNewsHtml('<p>ok</p><img src="x" onerror="alert(1)"><script>alert(1)</script><a href="javascript:alert(1)">x</a><a href="https://example.com">y</a>');
assert.ok(!/script/i.test(cleaned));
assert.ok(!/onerror/i.test(cleaned));
assert.ok(!/javascript:/i.test(cleaned));
assert.ok(cleaned.includes('https://example.com'));
assert.ok(cleaned.includes('<p>ok</p>'));

const row = sanitizeNewsRow({
  content: '<img src=x onerror=alert(1)>正文',
  source_url: 'javascript:alert(1)',
});
assert.ok(!/onerror/i.test(row.content));
assert.strictEqual(row.source_url, '');

console.log('sanitizeNewsHtml.test.js ok');
