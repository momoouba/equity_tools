'use strict';

const assert = require('assert');
const {
  sanitizeLogText,
  clientSafeErrorMessage,
} = require('./clientSafeError');

assert.strictEqual(sanitizeLogText('a\nb\tc'), 'a b c');
assert.ok(!sanitizeLogText('https://example.com/\nHost: evil').includes('\n'));

const sqlErr = new Error('ER_PARSE_ERROR: You have an error in your SQL syntax');
sqlErr.statusCode = 400;
assert.strictEqual(clientSafeErrorMessage(sqlErr, '查询失败'), '查询失败');

const bizErr = new Error('只允许访问公开的 HTTPS 地址');
bizErr.statusCode = 400;
assert.strictEqual(clientSafeErrorMessage(bizErr, '保存失败'), '只允许访问公开的 HTTPS 地址');

const serverErr = new Error('connect ECONNREFUSED 127.0.0.1:3306');
assert.strictEqual(clientSafeErrorMessage(serverErr, '服务器错误'), '服务器错误');
assert.strictEqual(clientSafeErrorMessage(bizErr, '保存失败', 500), '保存失败');
assert.strictEqual(clientSafeErrorMessage(new Error('普通失败'), '保存失败'), '保存失败');

console.log('clientSafeError.test.js ok');
