'use strict';

const assert = require('assert');
const {
  isInvestedStatusEligibleForTeam,
  classifyStoppedInvestedTeamReason,
  TEAM_SKIP_INVESTED_EXIT_STATUSES
} = require('./wewePrivateTeamExit');

assert.deepStrictEqual(
  [...TEAM_SKIP_INVESTED_EXIT_STATUSES],
  ['完全退出', '不再观察', '已上市']
);

assert.strictEqual(isInvestedStatusEligibleForTeam('未退出'), true);
assert.strictEqual(isInvestedStatusEligibleForTeam('部分退出'), true);
assert.strictEqual(isInvestedStatusEligibleForTeam('继续观察'), true);
assert.strictEqual(isInvestedStatusEligibleForTeam(''), true);
assert.strictEqual(isInvestedStatusEligibleForTeam(null), true);
assert.strictEqual(isInvestedStatusEligibleForTeam('完全退出'), false);
assert.strictEqual(isInvestedStatusEligibleForTeam('不再观察'), false);
assert.strictEqual(isInvestedStatusEligibleForTeam('已上市'), false);

const sets = {
  eligibleInvested: new Set(['gh_keep_active']),
  additionalIds: new Set(['gh_keep_additional']),
  fullyExited: new Set(['gh_exit', 'gh_keep_active', 'gh_keep_additional']),
  listed: new Set(['gh_listed']),
  stoppedObserve: new Set(['gh_stop'])
};

assert.strictEqual(classifyStoppedInvestedTeamReason('gh_exit', sets), 'fully_exited');
assert.strictEqual(classifyStoppedInvestedTeamReason('gh_listed', sets), 'listed');
assert.strictEqual(classifyStoppedInvestedTeamReason('gh_stop', sets), 'stopped_observe');
assert.strictEqual(classifyStoppedInvestedTeamReason('gh_keep_active', sets), null);
assert.strictEqual(classifyStoppedInvestedTeamReason('gh_keep_additional', sets), null);
assert.strictEqual(classifyStoppedInvestedTeamReason('gh_unknown', sets), null);

console.log('wewePrivateTeam.exitSync.test.js ok');
