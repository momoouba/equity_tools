'use strict';

const { assertListingSecretKey, isCurrentGcm, isSealed, openSecret, sealSecret } = require('./secretBox');

const COLUMNS = [
  { table: 'external_db_config', column: 'password' },
  { table: 'email_config', column: 'smtp_password' },
  { table: 'email_config', column: 'pop_password' },
  { table: 'sms_notify_config', column: 'access_key_secret' },
  { table: 'qichacha_config', column: 'qichacha_secret_key' },
  { table: 'news_interface_config', column: 'api_key' },
  { table: 'shanghai_international_group_config', column: 'api_key' },
  { table: 'ai_model_config', column: 'api_key' },
  { table: 'listing_data_config', column: 'ifind_username' },
  { table: 'listing_data_config', column: 'ifind_password' },
  { table: 'listing_data_config', column: 'ifind_token' },
];

function quoteColumn(column) {
  return `\`${column}\``;
}

async function widenSecretColumn(pool, spec) {
  const [rows] = await pool.query(
    `SELECT DATA_TYPE, IS_NULLABLE
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [spec.table, spec.column]
  );
  if (!rows.length) return false;
  const type = String(rows[0].DATA_TYPE || '').toLowerCase();
  if (type === 'text' || type === 'mediumtext' || type === 'longtext') return false;
  const nullable = rows[0].IS_NULLABLE === 'YES' ? 'NULL' : 'NOT NULL';
  await pool.query(
    `ALTER TABLE \`${spec.table}\` MODIFY COLUMN ${quoteColumn(spec.column)} TEXT ${nullable} COMMENT '服务端加密存储'`
  );
  return true;
}

async function sealExistingColumn(pool, spec) {
  const col = quoteColumn(spec.column);
  const [rows] = await pool.query(
    `SELECT \`F_Id\` AS id, ${col} AS secret
     FROM \`${spec.table}\`
     WHERE ${col} IS NOT NULL AND ${col} <> ''`
  );
  let n = 0;
  let failed = 0;
  for (const row of rows) {
    if (isCurrentGcm(row.secret)) continue;
    try {
      const plain = isSealed(row.secret) ? openSecret(row.secret) : String(row.secret);
      const sealed = sealSecret(plain);
      if (!sealed || sealed === row.secret) continue;
      await pool.execute(
        `UPDATE \`${spec.table}\` SET ${col} = ? WHERE \`F_Id\` = ?`,
        [sealed, row.id]
      );
      n += 1;
    } catch (_) {
      failed += 1;
    }
  }
  if (failed) {
    console.warn(`重封 ${spec.table}.${spec.column} 失败 ${failed} 条`);
  }
  return n;
}

async function scrubSecretChangeLog(pool) {
  const [result] = await pool.query(
    `UPDATE data_change_log
     SET old_value = NULL, new_value = '已更新'
     WHERE table_name = 'shanghai_international_group_config'
       AND changed_field = 'api_key'
       AND (old_value IS NULL OR old_value <> '已更新' OR new_value IS NULL OR new_value <> '已更新')`
  );
  return result?.affectedRows || 0;
}

async function migrateStoredSecrets(pool) {
  assertListingSecretKey();
  let sealed = 0;
  for (const spec of COLUMNS) {
    try {
      await widenSecretColumn(pool, spec);
      sealed += await sealExistingColumn(pool, spec);
    } catch (err) {
      console.warn(`加密存量字段 ${spec.table}.${spec.column} 时出现警告:`, err.message);
    }
  }
  try {
    await scrubSecretChangeLog(pool);
  } catch (err) {
    console.warn('清理变更日志中的接口密钥时出现警告:', err.message);
  }
  return sealed;
}

module.exports = { migrateStoredSecrets };
