const { clientSafeErrorMessage } = require('../../utils/clientSafeError');
const db = require('../../db');
const { generateId } = require('../../utils/idGenerator');
const {
  getUserFromHeader,
  isAdminAccount,
  canAccessListing,
  hasListingFeature,
  LISTING_FEATURE,
} = require('../../utils/listing/listingAuth');
const { runListingExchangeCrawler } = require('../../utils/listing/listingExchangeCrawler');
const { runListingMatchBatch } = require('../../utils/listing/listingMatchRunner');
const { updateListingScheduledTasks, tryAcquireTaskLock, releaseTaskLock } = require('../../utils/listing/scheduledListingTasks');
const { encryptText, decryptText, maskToken } = require('../../utils/listing/listingSecret');
const { normalizeSourceType, buildTaskKey } = require('../../utils/listing/listingSourceType');
const { executeWithRetry } = require('../../utils/listing/listingRetry');
const { createExecutionLog, appendExecutionLogProgress, finishExecutionLog } = require('../../utils/listing/listingSyncExecutionLog');
const { syncNewShareCalendar, shortenNewShareSyncError } = require('../../utils/listing/newShareService');
const { syncGuidanceProgress } = require('../../utils/listing/guidanceProgressService');
const { syncOverseasFiling, DEFAULT_CSRC_PORTAL_URL } = require('../../utils/listing/overseasFilingService');
const { assertOverseasFilingUrl } = require('../../utils/listing/overseasFilingUrl');
const { createShanghaiDate, formatDateOnly, subtractOneBeijingCalendarDay } = require('../../utils/listing/listingBeijingDate');
const {
  parseCrawlExchanges,
  serializeCrawlExchanges,
  clampSyncWindow,
} = require('../../utils/listing/listingCrawlScope');

// #13: 手动同步互斥锁改用 DB 持久化（通过 tryAcquireTaskLock / releaseTaskLock），与定时任务共享同一锁表
const DEFAULT_MIN_SYNC_DATE = '2026-01-01';
const LISTING_CONFIG_SELECT = `
        F_Id AS id, name, interface_type, request_url,
        DATE_FORMAT(min_sync_date, '%Y-%m-%d') AS min_sync_date,
        DATE_FORMAT(max_sync_date, '%Y-%m-%d') AS max_sync_date,
        crawl_exchanges,
        cron_expression,
        DATE_FORMAT(last_sync_time, '%Y-%m-%d %H:%i:%s') AS last_sync_time,
        DATE_FORMAT(last_sync_range_end, '%Y-%m-%d') AS last_sync_range_end,
        status, is_active, news_interface_type, skip_holiday,
        ifind_enabled, ifind_username, ifind_password, ifind_token, ifind_dr_code, ifind_query_params, ifind_fields, ifind_format, ifind_fallback_to_hkex,
        DATE_FORMAT(F_CreatorTime, '%Y-%m-%d %H:%i:%s') AS created_at`;
const LISTING_DEFAULT_CONFIG_TEMPLATES = [
  { name: '交易所IPO主爬虫', interface_type: 'crawler', news_interface_type: 'exchange_ipo', request_url: null },
  { name: '打新日历', interface_type: 'crawler', news_interface_type: 'new_share', request_url: null },
  {
    name: '证监会辅导备案',
    interface_type: 'crawler',
    news_interface_type: 'guidance_progress',
    request_url: 'https://eid.csrc.gov.cn/csrcfd/index.html',
  },
  {
    name: '境外上市备案审核',
    interface_type: 'api',
    news_interface_type: 'overseas_filing',
    request_url: (process.env.CSRC_ZFXXGK_PAGE_URL || '').trim() || DEFAULT_CSRC_PORTAL_URL,
  },
];

async function refreshListingCrons() {
  try {
    await updateListingScheduledTasks();
  } catch (e) {
    console.warn('[上市进展] 刷新定时任务失败:', e.message);
  }
}

function unauthorized(res) {
  return res.status(401).json({ success: false, message: '未登录' });
}

function forbidden(res) {
  return res.status(403).json({ success: false, message: '无权限' });
}

function normalizeYmd(v) {
  if (v == null || v === '') return '';
  // mysql2 DATE → JS Date：禁止 String(date).slice(0,10) → "Sun Mar 01"
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return formatDateOnly(v);
  }
  const s = String(v).trim();
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
}

function maxYmd(a, b) {
  const aa = normalizeYmd(a);
  const bb = normalizeYmd(b);
  if (!aa) return bb;
  if (!bb) return aa;
  return aa >= bb ? aa : bb;
}

/** 对单条配置记录进行敏感字段脱敏处理 */
function maskConfigRow(row) {
  if (!row) return row;
  // 解密用户名并 mask 显示
  let maskedUsername = '';
  if (row.ifind_username) {
    try {
      const decrypted = decryptText(row.ifind_username);
      maskedUsername = maskToken(decrypted);
    } catch {
      maskedUsername = '******';
    }
  }
  row.ifind_username = maskedUsername;
  row.ifind_password = '';
  row.ifind_token = '';
  row.ifind_username_configured = !!row.ifind_username_configured || maskedUsername !== '';
  row.ifind_password_configured = !!row.ifind_password_configured || (row.ifind_password_configured === undefined && !!row.ifind_password);
  row.ifind_token_configured = !!row.ifind_token_configured || (row.ifind_token_configured === undefined && !!row.ifind_token);
  return row;
}

async function assertAdminListing(req, res) {
  const user = await getUserFromHeader(req);
  if (!user) {
    unauthorized(res);
    return null;
  }
  if (!isAdminAccount(user.account)) {
    forbidden(res);
    return null;
  }
  if (!(await canAccessListing(user.id, user.account))) {
    forbidden(res);
    return null;
  }
  return user;
}

async function listConfig(req, res) {
  try {
    const user = await getUserFromHeader(req);
    if (!user) return unauthorized(res);
    if (!(await hasListingFeature(user.id, user.account, LISTING_FEATURE.LISTING_CONFIG))) return forbidden(res);

    const rows = await db.query(`
      SELECT ${LISTING_CONFIG_SELECT}
      FROM listing_data_config
      ORDER BY F_CreatorTime DESC
    `);
    const admin = String(user.role || '').toLowerCase() === 'admin' || isAdminAccount(user.account);
    const safeRows = rows.map((r) => {
      const row = { ...r };
      // 保存原始值用于判断是否已配置
      row.ifind_username_configured = !!r.ifind_username;
      row.ifind_password_configured = !!r.ifind_password;
      row.ifind_token_configured = !!r.ifind_token;
      const masked = maskConfigRow(row);
      if (!admin) {
        delete masked.last_sync_time;
        delete masked.last_sync_range_end;
        delete masked.status;
      }
      return masked;
    });
    return res.json({ success: true, data: safeRows });
  } catch (e) {
    console.error('listConfig', e);
    return res.status(500).json({ success: false, message: clientSafeErrorMessage(e, '服务器错误') });
  }
}

async function createConfig(req, res) {
  try {
    const user = await assertAdminListing(req, res);
    if (!user) return;

    const body = req.body || {};
    const id = await generateId('listing_data_config');
    const skip_holiday =
      body.skip_holiday === true || body.skip_holiday === 1 || body.skip_holiday === '1' ? 1 : 0;
    const encryptedIfindUsername = body.ifind_username ? encryptText(String(body.ifind_username).trim()) : null;
    const encryptedIfindPassword = body.ifind_password ? encryptText(String(body.ifind_password).trim()) : null;
    const encryptedIfindToken = body.ifind_token ? encryptText(String(body.ifind_token).trim()) : null;
    const crawlExchanges =
      body.news_interface_type === 'exchange_ipo'
        ? serializeCrawlExchanges(body.crawl_exchanges)
        : null;
    const maxSyncDate = normalizeYmd(body.max_sync_date) || null;
    let requestUrl = body.request_url || null;
    if (String(body.news_interface_type || '') === 'overseas_filing' && String(requestUrl || '').trim()) {
      requestUrl = await assertOverseasFilingUrl(requestUrl);
    }
    await db.execute(
      `INSERT INTO listing_data_config (
        F_Id, name, interface_type, request_url, min_sync_date, max_sync_date, crawl_exchanges, cron_expression, last_sync_time, status, is_active, news_interface_type, skip_holiday,
        ifind_enabled, ifind_username, ifind_password, ifind_token, ifind_dr_code, ifind_query_params, ifind_fields, ifind_format, ifind_fallback_to_hkex
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        body.name,
        body.interface_type || 'crawler',
        requestUrl,
        normalizeYmd(body.min_sync_date) || DEFAULT_MIN_SYNC_DATE,
        maxSyncDate,
        crawlExchanges,
        body.cron_expression || null,
        body.status || 'draft',
        body.is_active !== undefined ? body.is_active : 1,
        body.news_interface_type || null,
        skip_holiday,
        body.ifind_enabled === true || body.ifind_enabled === 1 || body.ifind_enabled === '1' ? 1 : 0,
        encryptedIfindUsername,
        encryptedIfindPassword,
        encryptedIfindToken,
        (body.ifind_dr_code || 'p04920').trim(),
        (body.ifind_query_params || 'iv_sfss=0;iv_sqlx=0;iv_sqzt=0').trim(),
        (
          body.ifind_fields ||
          'p04920_f001:Y,p04920_f002:Y,p04920_f003:Y,p04920_f004:Y,p04920_f005:Y,p04920_f006:Y,p04920_f037:Y,p04920_f007:Y,p04920_f008:Y,p04920_f021:Y,p04920_f022:Y'
        ).trim(),
        (body.ifind_format || 'json').trim(),
        body.ifind_fallback_to_hkex === true || body.ifind_fallback_to_hkex === 1 || body.ifind_fallback_to_hkex === '1'
          ? 1
          : 0,
      ]
    );
    const row = await db.query(
      `SELECT ${LISTING_CONFIG_SELECT}
       FROM listing_data_config
       WHERE F_Id = ?`,
      [id]
    );
    if (row[0]) {
      row[0].ifind_username_configured = !!row[0].ifind_username;
      row[0].ifind_password_configured = !!row[0].ifind_password;
      row[0].ifind_token_configured = !!row[0].ifind_token;
      maskConfigRow(row[0]);
    }
    await refreshListingCrons();
    return res.json({ success: true, data: row[0] });
  } catch (e) {
    console.error('createConfig', e);
    const status = e.statusCode || 500;
    return res.status(status).json({
      success: false,
      message: status === 400 ? (e.message || '请求无效') : clientSafeErrorMessage(e, '服务器错误'),
    });
  }
}

/** POST /listing-config/init-defaults */
async function initDefaultConfigs(req, res) {
  try {
    const user = await assertAdminListing(req, res);
    if (!user) return;

    // 兼容历史配置：初始化默认接口前，先清理已废弃的“新股五日表现”配置
    await db.execute(
      `DELETE FROM listing_data_config
       WHERE IFNULL(news_interface_type, '') = 'listed_performance'
          OR name = '新股五日表现'`
    );

    const existing = await db.query(
      `SELECT F_Id AS id, name, interface_type, news_interface_type, request_url FROM listing_data_config WHERE is_active = 1`
    );
    const existsSet = new Set(
      existing.map((r) => `${String(r.name || '').trim()}|${String(r.interface_type || '').trim()}|${String(r.news_interface_type || '').trim()}`)
    );

    const created = [];
    for (const tpl of LISTING_DEFAULT_CONFIG_TEMPLATES) {
      const key = `${tpl.name}|${tpl.interface_type}|${tpl.news_interface_type}`;
      if (existsSet.has(key)) {
        const hit = existing.find(
          (r) =>
            `${String(r.name || '').trim()}|${String(r.interface_type || '').trim()}|${String(r.news_interface_type || '').trim()}` ===
            key
        );
        const reqUrl = String(hit?.request_url || '').trim();
        const targetUrl = String(tpl.request_url || '').trim();
        if (hit?.id && !reqUrl && targetUrl) {
          await db.execute(`UPDATE listing_data_config SET request_url = ? WHERE F_Id = ?`, [targetUrl, hit.id]);
        }
        continue;
      }
      const id = await generateId('listing_data_config');
      await db.execute(
        `INSERT INTO listing_data_config (
          F_Id, name, interface_type, request_url, min_sync_date, max_sync_date, crawl_exchanges, cron_expression, last_sync_time, status, is_active, news_interface_type, skip_holiday,
          ifind_enabled, ifind_username, ifind_password, ifind_token, ifind_dr_code, ifind_query_params, ifind_fields, ifind_format, ifind_fallback_to_hkex
        ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          tpl.name,
          tpl.interface_type,
          tpl.request_url || null,
          DEFAULT_MIN_SYNC_DATE,
          tpl.news_interface_type === 'exchange_ipo'
            ? serializeCrawlExchanges(null)
            : null,
          '0 0 8 * * ? *',
          'active',
          1,
          tpl.news_interface_type,
          0,
          0,
          null,
          null,
          null,
          'p04920',
          'iv_sfss=0;iv_sqlx=0;iv_sqzt=0',
          'p04920_f001:Y,p04920_f002:Y,p04920_f003:Y,p04920_f004:Y,p04920_f005:Y,p04920_f006:Y,p04920_f037:Y,p04920_f007:Y,p04920_f008:Y,p04920_f021:Y,p04920_f022:Y',
          'json',
          0,
        ]
      );
      created.push({ id, ...tpl });
    }

    await refreshListingCrons();
    return res.json({ success: true, data: { createdCount: created.length, created } });
  } catch (e) {
    console.error('initDefaultConfigs', e);
    return res.status(500).json({ success: false, message: clientSafeErrorMessage(e, '服务器错误') });
  }
}

async function updateConfig(req, res) {
  try {
    const user = await assertAdminListing(req, res);
    if (!user) return;

    const id = req.params.id;
    const body = req.body || {};
    const skip_holiday =
      body.skip_holiday === true || body.skip_holiday === 1 || body.skip_holiday === '1' ? 1 : 0;
    const updateIfindUsername = Object.prototype.hasOwnProperty.call(body, 'ifind_username');
    const updateIfindPassword = Object.prototype.hasOwnProperty.call(body, 'ifind_password');
    const updateIfindToken = Object.prototype.hasOwnProperty.call(body, 'ifind_token');
    const ifindUsernameSql = updateIfindUsername ? 'ifind_username = ?,' : '';
    const ifindPasswordSql = updateIfindPassword ? 'ifind_password = ?,' : '';
    const ifindTokenSql = updateIfindToken ? 'ifind_token = ?,' : '';
    const ifindUsernameVal = updateIfindUsername
      ? body.ifind_username
        ? encryptText(String(body.ifind_username).trim())
        : null
      : undefined;
    const ifindPasswordVal = updateIfindPassword
      ? body.ifind_password
        ? encryptText(String(body.ifind_password).trim())
        : null
      : undefined;
    const ifindTokenVal = updateIfindToken
      ? body.ifind_token
        ? encryptText(String(body.ifind_token).trim())
        : null
      : undefined;
    const ifindEnabled = body.ifind_enabled === true || body.ifind_enabled === 1 || body.ifind_enabled === '1' ? 1 : 0;
    const crawlExchanges =
      body.news_interface_type === 'exchange_ipo'
        ? serializeCrawlExchanges(body.crawl_exchanges)
        : null;
    const maxSyncDate = normalizeYmd(body.max_sync_date) || null;
    let requestUrl = body.request_url;
    let sourceType = String(body.news_interface_type || '').trim();
    if (!sourceType) {
      const existing = await db.query(
        'SELECT news_interface_type FROM listing_data_config WHERE F_Id = ? LIMIT 1',
        [id]
      );
      sourceType = String(existing[0]?.news_interface_type || '').trim();
    }
    if (sourceType === 'overseas_filing' && String(requestUrl || '').trim()) {
      requestUrl = await assertOverseasFilingUrl(requestUrl);
    }
    await db.execute(
      `UPDATE listing_data_config SET
        name = ?, interface_type = ?, request_url = ?, min_sync_date = ?, max_sync_date = ?, crawl_exchanges = ?, cron_expression = ?, status = ?, is_active = ?, news_interface_type = ?, skip_holiday = ?,
        ifind_enabled = ?, ${ifindUsernameSql} ${ifindPasswordSql} ${ifindTokenSql}
        ifind_dr_code = ?, ifind_query_params = ?, ifind_fields = ?, ifind_format = ?, ifind_fallback_to_hkex = ?
       WHERE F_Id = ?`,
      [
        body.name,
        body.interface_type,
        requestUrl,
        normalizeYmd(body.min_sync_date) || DEFAULT_MIN_SYNC_DATE,
        maxSyncDate,
        crawlExchanges,
        body.cron_expression,
        body.status,
        body.is_active,
        body.news_interface_type,
        skip_holiday,
        ifindEnabled,
        ...(updateIfindUsername ? [ifindUsernameVal] : []),
        ...(updateIfindPassword ? [ifindPasswordVal] : []),
        ...(updateIfindToken ? [ifindTokenVal] : []),
        (body.ifind_dr_code || 'p04920').trim(),
        (body.ifind_query_params || 'iv_sfss=0;iv_sqlx=0;iv_sqzt=0').trim(),
        (
          body.ifind_fields ||
          'p04920_f001:Y,p04920_f002:Y,p04920_f003:Y,p04920_f004:Y,p04920_f005:Y,p04920_f006:Y,p04920_f037:Y,p04920_f007:Y,p04920_f008:Y,p04920_f021:Y,p04920_f022:Y'
        ).trim(),
        (body.ifind_format || 'json').trim(),
        body.ifind_fallback_to_hkex === true || body.ifind_fallback_to_hkex === 1 || body.ifind_fallback_to_hkex === '1'
          ? 1
          : 0,
        id,
      ]
    );
    const row = await db.query(
      `SELECT ${LISTING_CONFIG_SELECT}
       FROM listing_data_config
       WHERE F_Id = ?`,
      [id]
    );
    if (row[0]) {
      row[0].ifind_username_configured = !!row[0].ifind_username;
      row[0].ifind_password_configured = !!row[0].ifind_password;
      row[0].ifind_token_configured = !!row[0].ifind_token;
      maskConfigRow(row[0]);
    }
    await refreshListingCrons();
    return res.json({ success: true, data: row[0] });
  } catch (e) {
    console.error('updateConfig', e);
    const status = e.statusCode || 500;
    return res.status(status).json({
      success: false,
      message: status === 400 ? (e.message || '请求无效') : clientSafeErrorMessage(e, '服务器错误'),
    });
  }
}

async function deleteConfig(req, res) {
  try {
    const user = await assertAdminListing(req, res);
    if (!user) return;

    await db.execute(`DELETE FROM listing_data_config WHERE F_Id = ?`, [req.params.id]);
    await refreshListingCrons();
    return res.json({ success: true });
  } catch (e) {
    console.error('deleteConfig', e);
    return res.status(500).json({ success: false, message: clientSafeErrorMessage(e, '服务器错误') });
  }
}

/** POST /listing-config/:id/copy */
async function copyListingConfig(req, res) {
  try {
    const user = await assertAdminListing(req, res);
    if (!user) return;

    const rows = await db.query(`SELECT *, F_Id AS id FROM listing_data_config WHERE F_Id = ? LIMIT 1`, [req.params.id]);
    if (!rows.length) {
      return res.status(404).json({ success: false, message: '配置不存在' });
    }
    const src = rows[0];
    const newId = await generateId('listing_data_config');
    const skip_holiday = src.skip_holiday === 1 || src.skip_holiday === true ? 1 : 0;
    await db.execute(
      `INSERT INTO listing_data_config (
        F_Id, name, interface_type, request_url, min_sync_date, max_sync_date, crawl_exchanges, cron_expression, last_sync_time, last_sync_range_end, status, is_active, news_interface_type, skip_holiday,
        ifind_enabled, ifind_username, ifind_password, ifind_token, ifind_dr_code, ifind_query_params, ifind_fields, ifind_format, ifind_fallback_to_hkex
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        newId,
        `${src.name}（副本）`,
        src.interface_type,
        src.request_url,
        normalizeYmd(src.min_sync_date) || DEFAULT_MIN_SYNC_DATE,
        normalizeYmd(src.max_sync_date) || null,
        src.news_interface_type === 'exchange_ipo'
          ? serializeCrawlExchanges(src.crawl_exchanges)
          : null,
        src.cron_expression,
        src.status || 'draft',
        src.is_active,
        src.news_interface_type,
        skip_holiday,
        src.ifind_enabled || 0,
        src.ifind_username || null,
        src.ifind_password || null,
        src.ifind_token || null,
        src.ifind_dr_code || 'p04920',
        src.ifind_query_params || 'iv_sfss=0;iv_sqlx=0;iv_sqzt=0',
        src.ifind_fields ||
          'p04920_f001:Y,p04920_f002:Y,p04920_f003:Y,p04920_f004:Y,p04920_f005:Y,p04920_f006:Y,p04920_f037:Y,p04920_f007:Y,p04920_f008:Y,p04920_f021:Y,p04920_f022:Y',
        src.ifind_format || 'json',
        src.ifind_fallback_to_hkex || 0,
      ]
    );
    const row = await db.query(
      `SELECT ${LISTING_CONFIG_SELECT}
       FROM listing_data_config
       WHERE F_Id = ?`,
      [newId]
    );
    if (row[0]) {
      row[0].ifind_username_configured = !!row[0].ifind_username;
      row[0].ifind_password_configured = !!row[0].ifind_password;
      row[0].ifind_token_configured = !!row[0].ifind_token;
      maskConfigRow(row[0]);
    }
    await refreshListingCrons();
    return res.json({ success: true, data: row[0] });
  } catch (e) {
    console.error('copyListingConfig', e);
    return res.status(500).json({ success: false, message: clientSafeErrorMessage(e, '服务器错误') });
  }
}

/**
 * POST /listing-config/:id/sync
 * body: { startDate, endDate?, exchanges? } — 打新日历仅需 startDate；交易所IPO可传 exchanges 覆盖配置中的爬取所
 */
async function syncListingConfig(req, res) {
  try {
    const user = await assertAdminListing(req, res);
    if (!user) return;

    const { startDate, endDate, exchanges } = req.body || {};
    if (!startDate) {
      return res.status(400).json({ success: false, message: '请提供 startDate（YYYY-MM-DD）' });
    }

    const rows = await db.query(`SELECT *, F_Id AS id FROM listing_data_config WHERE F_Id = ? LIMIT 1`, [req.params.id]);
    if (!rows.length) {
      return res.status(404).json({ success: false, message: '配置不存在' });
    }
    const cfg = rows[0];
    const sourceType = normalizeSourceType(cfg);
    const endDateFinal =
      sourceType === 'new_share'
        ? String(endDate || '').trim().slice(0, 10) || '2099-12-31'
        : String(endDate || '').trim().slice(0, 10);
    if (sourceType !== 'new_share' && !endDateFinal) {
      return res.status(400).json({ success: false, message: '请提供 startDate、endDate（YYYY-MM-DD）' });
    }
    const clamped = clampSyncWindow({
      startDate,
      endDate: endDateFinal,
      minSyncDate: cfg.min_sync_date,
      maxSyncDate: sourceType === 'new_share' ? null : cfg.max_sync_date,
    });
    if (clamped.error) {
      return res.status(400).json({ success: false, message: clamped.error });
    }
    const effectiveStart = clamped.start;
    const effectiveEnd = clamped.end;
    const minSyncDate = normalizeYmd(cfg.min_sync_date);
    const hasExchangeOverride =
      exchanges != null &&
      (Array.isArray(exchanges) ? exchanges.length > 0 : String(exchanges).trim() !== '');
    const crawlExchanges = parseCrawlExchanges(
      hasExchangeOverride ? exchanges : cfg.crawl_exchanges
    );
    const taskKey = buildTaskKey(cfg, effectiveStart, effectiveEnd);
    // #13: 使用 DB 持久化锁替代内存 Set
    const manualLockAcquired = await tryAcquireTaskLock(taskKey);
    if (!manualLockAcquired) {
      return res.status(409).json({
        success: false,
        message:
          '同源同窗口任务正在执行，请稍后重试。若刚杀进程/重启仍看到此提示：再重启一次服务即可自动清锁',
      });
    }

    let logId = null;
    try {
      console.log(
        `[上市进展手动同步] 收到触发请求 cfg=${cfg.id} name=${cfg.name || '-'} sourceType=${sourceType} start=${startDate} effectiveStart=${effectiveStart} end=${effectiveEnd} exchanges=${crawlExchanges.join(',')} operator=${user.account || user.id}`
      );
      logId = await createExecutionLog({
        configId: cfg.id,
        configName: cfg.name,
        sourceType,
        triggerType: 'manual',
        windowStart: effectiveStart,
        windowEnd: effectiveEnd,
        taskKey,
      });
      console.log(`[上市进展手动同步] 已创建执行日志 logId=${logId} taskKey=${taskKey}`);
      await appendExecutionLogProgress(
        logId,
        `收到手动触发，配置=${cfg.name || cfg.id}，区间=${effectiveStart}~${effectiveEnd}，交易所=${crawlExchanges.join('、')}，操作者=${user.account || user.id}`
      );

      const wrapped = await executeWithRetry(
        async (attempt) => {
          console.log(
            `[上市进展手动同步] attempt=${attempt} sourceType=${sourceType} cfg=${cfg.id} range=${effectiveStart}~${effectiveEnd} minSyncDate=${minSyncDate || '-'} operator=${user.account || user.id}`
          );
          if (sourceType === 'new_share') {
            const exclusiveCutoff = subtractOneBeijingCalendarDay(effectiveStart);
            return syncNewShareCalendar({
              from: effectiveStart,
              to: effectiveEnd,
              issueDateAfterExclusive: exclusiveCutoff || effectiveStart,
              updateDateAfterExclusive: exclusiveCutoff || effectiveStart,
              minSyncDate: minSyncDate || null,
              triggerType: 'manual',
              operatorUserId: user.id,
              logTag: `[上市进展手动同步][${cfg.name || cfg.id}][打新日历]`,
              progressReporter: async (msg) => {
                await appendExecutionLogProgress(logId, msg);
              },
            });
          }
          if (sourceType === 'guidance_progress') {
            const guidanceResult = await syncGuidanceProgress({
              from: effectiveStart,
              to: effectiveEnd,
              source: 'html',
              sourceUrl: String(cfg.request_url || '').trim(),
              triggerType: 'manual',
              operatorUserId: user.id,
              logTag: `[上市进展手动同步][${cfg.name || cfg.id}][辅导备案]`,
            });
            const matchResult = await runListingMatchBatch({
              startDate: effectiveStart,
              endDate: effectiveEnd,
              restrictProjectUserId: null,
            });
            return { ...guidanceResult, matchResult };
          }
          if (sourceType === 'overseas_filing') {
            const overseasResult = await syncOverseasFiling({
              from: effectiveStart,
              to: effectiveEnd,
              source: 'url',
              sourceUrl: String(cfg.request_url || '').trim(),
              triggerType: 'manual',
              operatorUserId: user.id,
              logTag: `[上市进展手动同步][${cfg.name || cfg.id}][境外备案审核]`,
            });
            const matchResult = await runListingMatchBatch({
              startDate: effectiveStart,
              endDate: effectiveEnd,
              restrictProjectUserId: null,
            });
            return { ...overseasResult, matchResult };
          }
          if (sourceType === 'exchange_crawler') {
            const crawlLogTag = `[上市进展手动同步][${cfg.name || cfg.id}][交易所爬虫]`;
            await appendExecutionLogProgress(
              logId,
              '交易所爬虫：阶段日志写入本执行记录；Python 子进程打印的「待写/逐条」全量仅在启动 Node API 的终端可见（单独开的 CMD 不会显示）。'
            );
            const crawlerResult = await runListingExchangeCrawler({
              startDate: effectiveStart,
              endDate: effectiveEnd,
              logTag: crawlLogTag,
              config: cfg,
              exchanges: crawlExchanges,
              progressReporter: async (msg) => {
                await appendExecutionLogProgress(logId, msg);
              },
            });
            await appendExecutionLogProgress(logId, '[listing-match] 开始底层项目匹配…');
            const matchResult = await runListingMatchBatch({
              startDate: effectiveStart,
              endDate: effectiveEnd,
              restrictProjectUserId: null,
            });
            await appendExecutionLogProgress(
              logId,
              `[listing-match] 完成 ipo_progress关联=${matchResult.insertedFromIpoProgress ?? '-'} 打新关联=${matchResult.insertedFromNewShare ?? '-'} 合计写入=${matchResult.inserted ?? '-'}`
            );
            return { ...crawlerResult, matchResult };
          }
          throw new Error(`未识别来源类型: ${sourceType}`);
        },
        {
          maxAttempts: 5,
          baseDelayMs: 1000,
          factor: 2,
          onRetry: ({ attempt, delay, error }) => {
            console.warn(
              `[上市进展手动同步] retry=${attempt + 1} delay=${delay}ms cfg=${cfg.id} err=${error.message}`
            );
            appendExecutionLogProgress(
              logId,
              `执行重试 attempt=${attempt + 1} delay=${delay}ms err=${String(error.message || error)}`
            ).catch(() => {});
          },
        }
      );

      const result = wrapped.result || {};
      const hkexMeta = result.hkexSourceMeta || null;
      const hasExchangeErrors =
        sourceType === 'exchange_crawler' &&
        Array.isArray(result.exchangeErrors) &&
        result.exchangeErrors.length > 0;
      const rangeEndStored =
        sourceType === 'new_share' ? formatDateOnly(createShanghaiDate()) : effectiveEnd;
      if (!hasExchangeErrors) {
        await db.execute(
          `UPDATE listing_data_config SET last_sync_time = NOW(), last_sync_range_end = ? WHERE F_Id = ?`,
          [rangeEndStored, cfg.id]
        );
      } else {
        await db.execute(`UPDATE listing_data_config SET last_sync_time = NOW() WHERE F_Id = ?`, [cfg.id]);
        await appendExecutionLogProgress(
          logId,
          `部分交易所失败，未推进水位：${result.exchangeErrors.map((e) => `${e.exchange}(${e.message})`).join('；')}`
        );
      }
      await finishExecutionLog(logId, {
        status: hasExchangeErrors ? 'partial_success' : 'success',
        retryCount: Number(wrapped.attemptCount || 1) - 1,
        insertedCount: Number(result.inserted || 0),
        updatedCount: Number(result.updated || result.updatedEarlier || 0),
        skippedCount: Number(result.skipped || 0),
        dedupHits: Number(result.skipped || 0),
      });
      if (hkexMeta && sourceType === 'exchange_crawler') {
        await appendExecutionLogProgress(
          logId,
          `港交所来源：ifindEnabled=${hkexMeta.ifindEnabled} ifindOk=${hkexMeta.ifindOk} ifindRows=${hkexMeta.ifindRows} fallbackTriggered=${hkexMeta.fallbackTriggered} fallbackOk=${hkexMeta.fallbackOk} fallbackSource=${hkexMeta.fallbackSource || '-'} fallbackBuiltRows=${hkexMeta.fallbackBuiltRows} fallbackSourceRows=${hkexMeta.fallbackSourceRows} fallbackExitCode=${hkexMeta.fallbackExitCode ?? '-'}`
        );
        if (hkexMeta.ifindError) {
          await appendExecutionLogProgress(logId, `港交所 iFinD 错误：${hkexMeta.ifindError}`);
        }
        if (hkexMeta.fallbackError) {
          await appendExecutionLogProgress(logId, `港交所回退错误：${hkexMeta.fallbackError}`);
        }
      }
      return res.json({
        success: true,
        message: `同步完成（source=${sourceType}）：新增 ${result.inserted || 0}，更新 ${result.updated || result.updatedEarlier || 0}，跳过 ${result.skipped || 0}`,
        data: result,
      });
    } catch (syncErr) {
      const shortMessage =
        sourceType === 'new_share' ? shortenNewShareSyncError(syncErr) : String(syncErr.message || syncErr);
      if (logId) {
        await appendExecutionLogProgress(logId, `执行失败：${shortMessage}`);
      }
      if (logId) {
        await finishExecutionLog(logId, {
          status: 'failed',
          retryCount: Number(syncErr.attemptCount || 5),
          errorMessage: shortMessage,
        });
      }
      throw Object.assign(new Error(shortMessage), { attemptCount: syncErr.attemptCount });
    } finally {
      // #13: 释放 DB 持久化锁
      await releaseTaskLock(taskKey);
    }
  } catch (e) {
    console.error('syncListingConfig', e);
    return res.status(500).json({
      success: false,
      message: String(e.message || e).includes('Traceback')
        ? shortenNewShareSyncError(e)
        : '服务器错误',
    });
  }
}

function registerListingConfigRoutes(router) {
  router.get('/listing-config', listConfig);
  router.post('/listing-config', createConfig);
  router.post('/listing-config/init-defaults', initDefaultConfigs);
  router.put('/listing-config/:id', updateConfig);
  router.delete('/listing-config/:id', deleteConfig);
  router.post('/listing-config/:id/copy', copyListingConfig);
  router.post('/listing-config/:id/sync', syncListingConfig);
}

module.exports = { registerListingConfigRoutes };
