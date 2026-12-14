const db = require('../db');

/** 同表 generateId 串行化，避免并发读到相同 maxId 撞主键 */
const tableIdLocks = new Map();
/** 本进程已发出、但可能尚未 INSERT 的最大号；防止查库 MAX 落后于发号 */
const lastIssuedByTable = new Map();

async function withTableIdLock(tableName, fn) {
  const prev = tableIdLocks.get(tableName) || Promise.resolve();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  tableIdLocks.set(
    tableName,
    prev.then(() => gate).catch(() => gate)
  );
  await prev.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
  }
}

/**
 * 生成年月日时分秒+5位自增序列的ID
 * 格式：YYYYMMDDHHmmss + 5位自增序列（例如：2025112015304500001）
 * @param {string} tableName - 表名
 * @param {object} [connection] - 可选，mysql2 连接/连接池/事务连接。在 db.js 初始化阶段必须传入，否则内部 db.query 会 await init 完成而造成死锁
 * @returns {Promise<string>} 生成的ID
 */
async function generateId(tableName, connection) {
  return withTableIdLock(tableName, () => generateIdUnlocked(tableName, connection));
}

async function generateIdUnlocked(tableName, connection) {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');
  
  const prefix = `${year}${month}${day}${hours}${minutes}${seconds}`;
  
  // 查询当天该表的最大ID（使用字符串比较，因为ID是VARCHAR类型）
  const todayStart = `${year}${month}${day}00000000000`;
  const todayEnd = `${year}${month}${day}23595999999`;
  
  try {
    // 使用参数化查询防止SQL注入，但表名不能参数化，所以需要验证表名
    const validTableNames = [
      'applications', 'membership_levels', 'users', 'invested_enterprises',
      'company', 'system_config', 'data_change_log', 'news_interface_config', 'news_detail',
      'email_config', 'additional_wechat_accounts', 'ai_model_config', 'qichacha_config',
      'shanghai_international_group_config', 'qichacha_news_categories', 'recipient_management', 'email_logs', 'system_file_storage',
      'holiday_calendar', 'external_db_config', 'news_sync_execution_log', 'news_sync_detail_log', 'news_fetch_day_log',
      'ai_prompt_config', 'ai_prompt_change_log', 'news_share_links', 'app_publish_links', 'interface_news_type_enabled',
      'agent_client', 'agent_access_token', 'agent_audit', 'security_audit',
      // 业绩看板相关表
      'b_version', 'b_version_run_log', 'b_indicator_describe', 'b_sql', 'b_sql_change_log',
      'b_manage_indicator', 'b_manage', 'b_transaction_indicator', 'b_investment_indicator',
      'b_all_indicator', 'b_investment', 'b_investment_spv', 'b_investment_sum', 'b_investment_sf', 'b_investor_list',
      'b_transaction', 'b_project', 'b_project_a', 'b_project_all',
      'b_ipo', 'b_ipo_a', 'b_ipo_spv', 'b_ipo_p', 'b_region', 'b_region_a',
      'perf_fund', 'perf_relation', 'perf_company', 'perf_ipo',
      'perf_ipo_progress', 'perf_fof_to_company_ratio',
      'perf_stock_price', 'perf_exchange_rate', 'perf_mapping_config',
      'performance_scheduled',
      'listing_data_config',
      'ipo_project_sql_sync_setting',
      'base_dictionary',
      'competitor_match_supplement',
      'pre_investment_project',
      'pre_investment_bp_version',
      'valuation_pre_project',
      'valuation_case',
      'valuation_case_comparable',
      'valuation_case_recommend_run',
      'valuation_target_financials',
      'valuation_target_pl_line',
      'valuation_target_bs',
      'valuation_target_cf',
      'valuation_target_cf_line',
      'valuation_draft',
      'valuation_version',
      'valuation_method',
      'valuation_assumption',
      'valuation_scenario',
      'valuation_calc_meta',
      'valuation_warning',
      'valuation_relative_row',
      'valuation_ratio_summary',
      'valuation_gross_margin_row',
      'valuation_gross_margin_period',
      'valuation_ratio_metric_row',
      'valuation_ratio_metric_period',
      'valuation_market_result',
      'valuation_comparison',
      'valuation_dcf_run',
      'valuation_dcf_year',
      'valuation_dcf_sens_cell',
      'valuation_forecast_pl_line',
      'valuation_industry_result',
      'valuation_fetch_log',
      'valuation_change_log',
      'valuation_job',
      'listed_company_financials',
      'listed_company_market_multiples',
      'industry_market_multiples',
      'valuation_sw_constituent',
      'valuation_sw_industry',
      'sourcing_competitor_run',
      'sourcing_competitor_relation',
      'sms_notify_config',
      'sms_notify_log',
      'user_sessions',
      'login_sms_challenges',
      'sourcing_competitor_run_step_log',
      'sourcing_competitor_comparable_pref',
      'sourcing_pre_investment_competitor_run',
      'sourcing_competition_lens_version',
      'sourcing_competitor_schedule_task',
      'sourcing_competitor_schedule_run',
      'wewe_private_config',
      'wewe_private_accounts',
      'wewe_private_session',
      'wewe_private_article_stage',
    ];
    
    if (!validTableNames.includes(tableName)) {
      throw new Error(`无效的表名: ${tableName}`);
    }

    // 所有表的主键已统一为 F_Id
    const idColumn = 'F_Id';

    // 简化逻辑：直接查询表的最大ID；传入 connection 时用其查询，可看到本事务未提交行，避免重复
    let result = [];
    try {
      if (connection && typeof connection.query === 'function') {
        const [rows] = await connection.query(
          `SELECT \`${idColumn}\` as id
           FROM \`${tableName}\`
           WHERE \`${idColumn}\` >= ? AND \`${idColumn}\` <= ?
           ORDER BY \`${idColumn}\` DESC
           LIMIT 1`,
          [todayStart, todayEnd]
        );
        result = Array.isArray(rows) ? rows : [];
      } else {
        result = await db.query(
          `SELECT \`${idColumn}\` as id
           FROM \`${tableName}\`
           WHERE \`${idColumn}\` >= ? AND \`${idColumn}\` <= ?
           ORDER BY \`${idColumn}\` DESC
           LIMIT 1`,
          [todayStart, todayEnd]
        );
        result = Array.isArray(result) ? result : [];
      }
    } catch (err) {
      // 如果查询失败（表不存在、查询超时等），使用初始序列号
      if (err.message === '查询超时' || err.code === 'ER_NO_SUCH_TABLE' || err.message.includes("doesn't exist")) {
        console.log(`  表 ${tableName} 查询失败或不存在，使用初始序列号`);
        result = [];
      } else {
        // 其他错误也使用初始序列号，但记录警告
        console.warn(`  查询表 ${tableName} 时出错，使用初始序列号:`, err.message);
        result = [];
      }
    }
    
    let sequence = 1;
    if (result.length > 0 && result[0].id) {
      const maxId = result[0].id.toString();
      // 检查是否是同一天同一秒的ID
      if (maxId.startsWith(prefix)) {
        // 提取最后5位序列号
        const lastSequence = parseInt(maxId.slice(-5), 10);
        if (lastSequence < 99999) {
          sequence = lastSequence + 1;
        } else {
          // 如果序列号已满，等待下一秒
          await new Promise(resolve => setTimeout(resolve, 1000));
          return generateIdUnlocked(tableName, connection);
        }
      }
    }

    const issued = lastIssuedByTable.get(tableName);
    if (issued && String(issued).startsWith(prefix)) {
      const issuedSeq = parseInt(String(issued).slice(-5), 10);
      if (Number.isFinite(issuedSeq) && issuedSeq >= sequence) {
        if (issuedSeq >= 99999) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
          return generateIdUnlocked(tableName, connection);
        }
        sequence = issuedSeq + 1;
      }
    }
    
    // 生成5位序列号
    const sequenceStr = String(sequence).padStart(5, '0');
    const id = `${prefix}${sequenceStr}`;
    lastIssuedByTable.set(tableName, id);
    return id;
  } catch (error) {
    console.error(`生成ID失败（表：${tableName}）：`, error);
    // 如果查询失败，使用时间戳+随机数作为后备方案
    const random = Math.floor(Math.random() * 10000);
    const fallback = `${prefix}${String(random).padStart(5, '0')}`;
    lastIssuedByTable.set(tableName, fallback);
    return fallback;
  }
}

/**
 * 一次分配 count 个连续 ID（同一秒内本地递增序列，避免循环 generateId 重复）。
 * @param {string} tableName
 * @param {number} count
 * @param {object} [connection]
 * @returns {Promise<string[]>}
 */
async function generateSequentialIds(tableName, count, connection) {
  const n = Math.max(0, parseInt(count, 10) || 0);
  if (n === 0) return [];
  // 整批在同表锁内分配，避免与并发 generateId 交错撞号
  return withTableIdLock(tableName, async () => {
    const ids = [];
    let current = await generateIdUnlocked(tableName, connection);
    ids.push(current);
    for (let i = 1; i < n; i++) {
      const prefix = current.slice(0, -5);
      let seq = parseInt(current.slice(-5), 10);
      seq += 1;
      if (seq > 99999) {
        current = await generateIdUnlocked(tableName, connection);
        ids.push(current);
        continue;
      }
      current = `${prefix}${String(seq).padStart(5, '0')}`;
      ids.push(current);
    }
    if (current) lastIssuedByTable.set(tableName, current);
    return ids;
  });
}

module.exports = {
  generateId,
  generateSequentialIds,
};

