'use strict';

const assert = require('assert');
const {
  agentTokenLocked,
  recordAgentTokenFailure,
  clearAgentTokenFailures,
} = require('./tokenThrottle');

const clientId = 'ag-test';
const ip = '203.0.113.9';
assert.strictEqual(agentTokenLocked(clientId, ip), false);
for (let i = 0; i < 5; i += 1) recordAgentTokenFailure(clientId, ip);
assert.strictEqual(agentTokenLocked(clientId, ip), true);
clearAgentTokenFailures(clientId, ip);
assert.strictEqual(agentTokenLocked(clientId, ip), false);

console.log('tokenThrottle.test.js ok');
