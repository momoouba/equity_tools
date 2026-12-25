'use strict';

/** 专队企业侧不再监控的退出状态：与新榜抓取口径对齐，并覆盖完全退出。 */
const TEAM_SKIP_INVESTED_EXIT_STATUSES = Object.freeze(['完全退出', '不再观察', '已上市']);
const TEAM_SKIP_INVESTED_EXIT_STATUS_SET = new Set(TEAM_SKIP_INVESTED_EXIT_STATUSES);

function isInvestedStatusEligibleForTeam(exitStatus) {
  return !TEAM_SKIP_INVESTED_EXIT_STATUS_SET.has(String(exitStatus || '').trim());
}

function classifyStoppedInvestedTeamReason(gh, sets) {
  const id = String(gh || '').trim();
  if (!id || !sets) return null;
  if (sets.eligibleInvested && sets.eligibleInvested.has(id)) return null;
  if (sets.additionalIds && sets.additionalIds.has(id)) return null;
  if (sets.fullyExited && sets.fullyExited.has(id)) return 'fully_exited';
  if (sets.listed && sets.listed.has(id)) return 'listed';
  if (sets.stoppedObserve && sets.stoppedObserve.has(id)) return 'stopped_observe';
  return null;
}

function stoppedInvestedTeamNote(reason) {
  if (reason === 'fully_exited') return '企业已完全退出，已出队并停止监控';
  if (reason === 'listed') return '企业已上市，已出队并停止监控';
  if (reason === 'stopped_observe') return '企业不再观察，已出队并停止监控';
  return '企业已不在监控范围，已出队并停止监控';
}

module.exports = {
  TEAM_SKIP_INVESTED_EXIT_STATUSES,
  isInvestedStatusEligibleForTeam,
  classifyStoppedInvestedTeamReason,
  stoppedInvestedTeamNote
};
