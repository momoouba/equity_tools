'use strict';

const db = require('../../db');

async function buildClientUser(userId) {
  const users = await db.query(
    `SELECT u.F_Id AS id, u.account, u.phone, u.email, u.company_name,
            u.role, u.membership_level_id, u.app_permissions, u.account_status,
            u.must_change_password,
            u.F_CreatorTime AS created_at, u.F_LastModifyTime AS updated_at,
            ml.level_name, ml.validity_days, ml.app_id, a.app_name, a.F_Id AS application_id
     FROM users u
     LEFT JOIN membership_levels ml ON u.membership_level_id = ml.F_Id
     LEFT JOIN applications a ON ml.app_id = a.F_Id
     WHERE u.F_Id = ?`,
    [userId]
  );
  if (!users.length) return null;
  const user = users[0];

  const appPermissions = [];
  if (user.app_id && user.app_name) {
    appPermissions.push({
      app_id: user.app_id,
      app_name: user.app_name,
      membership_level_id: user.membership_level_id || null,
    });
  }

  if (user.app_permissions) {
    try {
      const parsedPermissions = JSON.parse(user.app_permissions);
      if (Array.isArray(parsedPermissions)) {
        const missingName = parsedPermissions.filter((p) => p.membership_level_id && !p.app_name);
        let levelRows = [];
        if (missingName.length > 0) {
          const levelIds = missingName.map((p) => p.membership_level_id);
          levelRows = await db.query(
            `SELECT ml.F_Id AS membership_level_id, a.F_Id AS app_id, a.app_name
             FROM membership_levels ml
             JOIN applications a ON ml.app_id = a.F_Id
             WHERE ml.F_Id IN (${levelIds.map(() => '?').join(',')})`,
            levelIds
          );
        }
        parsedPermissions.forEach((perm) => {
          const enriched = { ...perm };
          if (perm.membership_level_id && !perm.app_name && levelRows.length) {
            const match = levelRows.find((r) => r.membership_level_id === perm.membership_level_id);
            if (match) {
              enriched.app_name = match.app_name;
              enriched.app_id = match.app_id;
            }
          }
          if (enriched.app_id && !appPermissions.find((p) => p.app_id === enriched.app_id)) {
            appPermissions.push(enriched);
          }
        });
      }
    } catch (e) {
      console.warn('解析app_permissions失败:', e);
    }
  }

  const { app_id, app_name, application_id, ...userInfo } = user;
  let enabledApps = null;
  try {
    const { getEnabledAppFlags } = require('../appEnabled');
    enabledApps = await getEnabledAppFlags();
  } catch (e) {
    enabledApps = null;
  }
  return {
    ...userInfo,
    app_permissions: appPermissions,
    enabled_apps: enabledApps,
  };
}

module.exports = { buildClientUser };
