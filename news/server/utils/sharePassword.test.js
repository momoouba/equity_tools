'use strict';

const assert = require('assert');
const { generateSharePassword } = require('./sharePassword');
const {
  sharePasswordLocked,
  recordSharePasswordFailure,
  clearSharePasswordFailures,
} = require('./sharePasswordThrottle');
const { resolveInitialAdminPassword } = require('./initialAdmin');

const generated = generateSharePassword(12);
assert.strictEqual(generated.length, 12);
assert.notStrictEqual(generateSharePassword(12), generated);

const token = 'tok-test';
const ip = '203.0.113.8';
assert.strictEqual(sharePasswordLocked(token, ip), false);
for (let i = 0; i < 5; i += 1) recordSharePasswordFailure(token, ip);
assert.strictEqual(sharePasswordLocked(token, ip), true);
clearSharePasswordFailures(token, ip);
assert.strictEqual(sharePasswordLocked(token, ip), false);

const prev = process.env.ADMIN_INITIAL_PASSWORD;
process.env.ADMIN_INITIAL_PASSWORD = 'short';
let threw = false;
try {
  resolveInitialAdminPassword();
} catch (err) {
  threw = /至少 8 位/.test(err.message);
}
assert.strictEqual(threw, true);
process.env.ADMIN_INITIAL_PASSWORD = 'long-enough';
assert.deepStrictEqual(resolveInitialAdminPassword(), { password: 'long-enough', generated: false });
if (prev == null) delete process.env.ADMIN_INITIAL_PASSWORD;
else process.env.ADMIN_INITIAL_PASSWORD = prev;
const randomAdmin = resolveInitialAdminPassword();
assert.strictEqual(randomAdmin.generated, true);
assert.ok(randomAdmin.password.length >= 12);

console.log('sharePassword.test.js ok');
