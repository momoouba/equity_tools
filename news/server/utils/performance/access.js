'use strict';

const db = require('../../db');

function isPerformanceAdminUser(user) {
  if (!user) return false;
  return String(user.role || '').toLowerCase() === 'admin'
    || String(user.account || '').toLowerCase() === 'admin';
}

async function resolvePerformanceAccess(user) {
  if (!user) {
    return { canView: false, canExport: false, levelName: null };
  }
  if (isPerformanceAdminUser(user)) {
    return { canView: true, canExport: true, levelName: '管理员' };
  }

  const appRows = await db.query(
    `SELECT F_Id AS id FROM applications WHERE BINARY app_name IN (?, ?)`,
    ['业绩看板', '业绩看板应用']
  );
  if (!appRows.length) {
    return { canView: false, canExport: false, levelName: null };
  }
  const performanceAppIds = new Set(appRows.map((row) => String(row.id)));

  let levelName = null;
  if (user.app_permissions && Array.isArray(user.app_permissions)) {
    const perfPerm = user.app_permissions.find((p) => performanceAppIds.has(String(p.app_id)));
    if (perfPerm && perfPerm.membership_level_id) {
      const rows = await db.query(
        `SELECT level_name FROM membership_levels WHERE F_Id = ? LIMIT 1`,
        [perfPerm.membership_level_id]
      );
      if (rows.length) levelName = rows[0].level_name;
    }
  }
  if (!levelName && user.membership_level_id) {
    const rows = await db.query(
      `SELECT level_name FROM membership_levels WHERE F_Id = ? LIMIT 1`,
      [user.membership_level_id]
    );
    if (rows.length) levelName = rows[0].level_name;
  }
  if (!levelName) {
    return { canView: false, canExport: false, levelName: null };
  }

  return {
    canView: true,
    canExport: levelName === 'VIP会员',
    levelName,
  };
}

module.exports = {
  isPerformanceAdminUser,
  resolvePerformanceAccess,
};
