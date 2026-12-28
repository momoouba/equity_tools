'use strict';

const db = require('../db');

const APP_DEFS = [
  { key: 'news', names: ['新闻舆情'], title: '新闻舆情' },
  { key: 'listing', names: ['上市进展'], title: '上市进展' },
  { key: 'performance', names: ['业绩看板', '业绩看板应用'], title: '业绩看板' },
  { key: 'projectSourcing', names: ['项目挖掘'], title: '项目挖掘' },
  { key: 'competitor', names: ['竞品分析'], title: '竞品分析' },
  { key: 'valuation', names: ['项目估值'], title: '项目估值' },
];

const NAME_TO_KEY = new Map();
for (const def of APP_DEFS) {
  for (const name of def.names) NAME_TO_KEY.set(name, def.key);
}

let cache = { at: 0, flags: null };
const CACHE_MS = 3000;

function defaultFlags() {
  const flags = {};
  for (const def of APP_DEFS) flags[def.key] = true;
  return flags;
}

function invalidateAppEnabledCache() {
  cache = { at: 0, flags: null };
}

async function loadFlags() {
  const now = Date.now();
  if (cache.flags && now - cache.at < CACHE_MS) return cache.flags;
  const flags = defaultFlags();
  try {
    const rows = await db.query(
      'SELECT app_name, COALESCE(is_enabled, 1) AS is_enabled FROM applications'
    );
    for (const row of rows) {
      const key = NAME_TO_KEY.get(String(row.app_name || '').trim());
      if (!key) continue;
      flags[key] = Number(row.is_enabled) !== 0;
    }
  } catch (err) {
    if (!String(err.message || '').includes('is_enabled')) {
      console.warn('[appEnabled] 读取应用开关失败，按全部开启处理:', err.message);
    }
  }
  cache = { at: now, flags };
  return flags;
}

function appKeyFromName(name) {
  return NAME_TO_KEY.get(String(name || '').trim()) || null;
}

async function isAppEnabled(keyOrName) {
  const key = APP_DEFS.some((d) => d.key === keyOrName)
    ? keyOrName
    : appKeyFromName(keyOrName);
  if (!key) return true;
  const flags = await loadFlags();
  return flags[key] !== false;
}

async function getEnabledAppFlags() {
  return { ...(await loadFlags()) };
}

async function listAppSwitchRows() {
  const flags = await loadFlags();
  const rows = await db.query(
    'SELECT F_Id AS id, app_name, COALESCE(is_enabled, 1) AS is_enabled FROM applications'
  );
  return APP_DEFS.map((def) => {
    const hit = rows.find((r) => def.names.includes(String(r.app_name || '').trim()));
    return {
      key: def.key,
      id: hit ? hit.id : null,
      app_name: def.title,
      enabled: flags[def.key] !== false,
    };
  });
}

async function saveAppSwitches(items) {
  if (!Array.isArray(items)) {
    const err = new Error('开关列表无效');
    err.statusCode = 400;
    throw err;
  }
  for (const item of items) {
    const def = APP_DEFS.find((d) => d.key === item.key);
    if (!def) continue;
    const enabled = item.enabled === true || item.enabled === 1 || item.enabled === '1' ? 1 : 0;
    await db.execute(
      `UPDATE applications SET is_enabled = ? WHERE BINARY app_name IN (${def.names.map(() => '?').join(',')})`,
      [enabled, ...def.names]
    );
  }
  invalidateAppEnabledCache();
  return listAppSwitchRows();
}

async function skipIfAppDisabled(key, label) {
  if (await isAppEnabled(key)) return false;
  console.log(`[${label || key}] 应用已关闭，跳过本次执行`);
  return true;
}

module.exports = {
  APP_DEFS,
  appKeyFromName,
  isAppEnabled,
  getEnabledAppFlags,
  listAppSwitchRows,
  saveAppSwitches,
  invalidateAppEnabledCache,
  skipIfAppDisabled,
};
