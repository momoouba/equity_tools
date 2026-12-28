const cron = require('node-cron');
const db = require('../db');
const { openSecret } = require('./secretBox');
const {
  sendNewsEmailToRecipient,
  getYesterdayNewsByEnterprise,
  truncateContentForEmailLog,
  getEmailConfigForRecipient,
  polishJudicialEmailAbstract,
  resolveEmailSentiment,
} = require('./emailSender');
const XLSX = require('xlsx');
const { logWithTimestamp, errorWithTimestamp, warnWithTimestamp } = require('./logUtils');
const { convertQuartzCronToNodeCron } = require('./cronQuartzToNode');
const { IE_NEWS_APP_FILTER_SQL, IE_NEWS_APP_FILTER_SQL_IE } = require('./investedEnterpriseNewsAppSql');
const { isChineseStatutoryHolidayNews } = require('./chineseStatutoryHoliday');

/**
 * 拆分逗号分隔的公众号ID字符串，返回去重后的ID数组
 * @param {string} accountIdsStr - 逗号分隔的公众号ID字符串
 * @returns {string[]} - 拆分后的公众号ID数组
 */
function splitAccountIds(accountIdsStr) {
  if (!accountIdsStr || typeof accountIdsStr !== 'string') {
    return [];
  }
  return accountIdsStr
    .split(',')
    .map(id => id.trim())
    .filter(id => id && id !== '');
}

/** 无行业标签的第三方公众号在收件筛选中的占位值 */
const ADDITIONAL_ACCOUNT_TAG_NONE = '__NONE__';

/** 第三方公众号新闻是否已挂到被投企业（此类按企业新闻发送，不受行业标签空选排除） */
function isAdditionalAccountNewsLinkedToEnterprise(news) {
  if (!news) return false;
  const name = news.enterprise_full_name && String(news.enterprise_full_name).trim();
  if (name) return true;
  const et = news.entity_type && String(news.entity_type).trim();
  const enterpriseEntityTypes = ['被投企业', '基金', '基金相关主体', '子基金', '子基金管理人', '子基金GP'];
  return !!(et && enterpriseEntityTypes.includes(et));
}

/** 解析收件配置中的第三方标签；null/undefined/非法 → []（表示不发送第三方） */
function parseAdditionalAccountTagCodes(raw) {
  if (raw === null || raw === undefined || raw === '') return [];
  let selected = raw;
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(selected)) {
    try {
      selected = JSON.parse(selected.toString('utf8'));
    } catch (e) {
      return [];
    }
  }
  if (typeof selected === 'string') {
    try {
      selected = JSON.parse(selected);
    } catch (e) {
      return [];
    }
  }
  if (!Array.isArray(selected)) return [];
  return selected.map((x) => String(x));
}

/** 收件是否选择了企业类型。空 / null / [] 表示不发送企业端新闻。 */
function hasRecipientEntityTypeSelection(recipientConfig) {
  if (!recipientConfig) return false;
  let raw = recipientConfig.entity_type;
  if (raw === null || raw === undefined || raw === '') return false;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch (e) {
      raw = raw.trim() ? [raw] : [];
    }
  }
  if (!Array.isArray(raw)) raw = raw ? [raw] : [];
  return raw.map((x) => String(x || '').trim()).filter(Boolean).length > 0;
}

/**
 * 按收件管理配置的 industry 标签筛选第三方公众号来源新闻。
 * - additional_account_tag_codes 为 NULL 或 []（前端「不发送」）：排除所有「未挂企业」的额外公众号新闻
 *   （按全库 active 额外号匹配 wechat_account / account_name，避免 admin 全库捞数后漏网）
 * - 非空：仅保留标签命中（含 __NONE__）或已挂企业的额外号新闻；非额外号来源照常保留
 * @param {Array} newsList
 * @param {{ user_id?: string, additional_account_tag_codes?: any }} recipientConfig
 * @returns {Promise<Array>}
 */
async function applyRecipientAdditionalAccountTagFilter(newsList, recipientConfig) {
  if (!recipientConfig || !Array.isArray(newsList)) {
    return newsList;
  }
  const selected = parseAdditionalAccountTagCodes(recipientConfig.additional_account_tag_codes);

  let accountRows;
  try {
    // 全库 active：管理员发信会捞全库额外号，空标签排除必须覆盖全部，不能仅限当前 user
    // 邮件侧只认「是否发送邮件」；新榜获取状态(status)不影响已入库新闻是否入信
    accountRows = await db.query(
      `SELECT wechat_account_id, account_name, industry_tag_code
       FROM additional_wechat_accounts
       WHERE send_email = 1 AND F_DeleteMark = 0
         AND (
           (wechat_account_id IS NOT NULL AND wechat_account_id != '')
           OR (account_name IS NOT NULL AND TRIM(account_name) != '')
         )`
    );
  } catch (err) {
    console.warn(`[邮件发送] 加载第三方公众号失败: ${err.message}`);
    return newsList;
  }

  const idSet = new Set();
  const nameSet = new Set();
  const tagById = new Map();
  const tagByName = new Map();
  for (const r of accountRows) {
    const id = r.wechat_account_id != null ? String(r.wechat_account_id).trim() : '';
    const name = r.account_name != null ? String(r.account_name).trim() : '';
    const c = r.industry_tag_code;
    const tag = c != null && String(c).trim() !== '' ? String(c).trim() : null;
    if (id) {
      idSet.add(id);
      tagById.set(id, tag);
    }
    if (name) {
      nameSet.add(name);
      if (!tagByName.has(name)) tagByName.set(name, tag);
    }
  }

  const resolveAdditionalMeta = (n) => {
    const wid = n.wechat_account != null ? String(n.wechat_account).trim() : '';
    const an = n.account_name != null ? String(n.account_name).trim() : '';
    const byId = wid && idSet.has(wid);
    const byName = an && nameSet.has(an);
    if (!byId && !byName) return null;
    const tag = (wid && tagById.has(wid) ? tagById.get(wid) : null) ?? (an ? tagByName.get(an) : null) ?? null;
    return { tag };
  };

  if (selected.length === 0) {
    const filtered = newsList.filter((n) => {
      const meta = resolveAdditionalMeta(n);
      if (!meta) return true;
      // 已挂企业：按企业新闻保留，不进「第三方公众号」纯展示
      if (isAdditionalAccountNewsLinkedToEnterprise(n)) return true;
      return false;
    });
    console.log(
      `[邮件发送] 第三方公众号标签：未选/不发送，排除纯第三方来源（全库额外号+已挂企业保留） ${newsList.length} -> ${filtered.length}`
    );
    return filtered;
  }

  const allowNone = selected.includes(ADDITIONAL_ACCOUNT_TAG_NONE);
  const codes = new Set(selected.filter((x) => x !== ADDITIONAL_ACCOUNT_TAG_NONE).map(String));

  const filtered = newsList.filter((n) => {
    const meta = resolveAdditionalMeta(n);
    if (!meta) return true;
    if (isAdditionalAccountNewsLinkedToEnterprise(n)) return true;
    const tc = meta.tag;
    if (allowNone && !tc) return true;
    if (tc && codes.has(tc)) return true;
    return false;
  });
  console.log(
    `[邮件发送] 第三方公众号标签筛选（已选 ${selected.length} 项，全库额外号+已挂企业放行）：${newsList.length} -> ${filtered.length} 条`
  );
  return filtered;
}

/**
 * 解析新闻关键词，兼容 JSON 数组、逗号/顿号分隔字符串、单个字符串。
 * @param {any} rawKeywords
 * @returns {string[]}
 */
function parseNewsKeywords(rawKeywords) {
  if (!rawKeywords) return [];
  if (Array.isArray(rawKeywords)) {
    return rawKeywords.map(k => String(k || '').trim()).filter(Boolean);
  }
  if (typeof rawKeywords === 'string') {
    const s = rawKeywords.trim();
    if (!s) return [];
    // 优先按 JSON 解析
    try {
      const parsed = JSON.parse(s);
      if (Array.isArray(parsed)) {
        return parsed.map(k => String(k || '').trim()).filter(Boolean);
      }
      if (typeof parsed === 'string' && parsed.trim()) {
        return [parsed.trim()];
      }
    } catch (e) {
      // 非 JSON，走分隔字符串兜底
    }
    // 兼容 "A,B"、"A，B"、"A、B"、"A;B"
    return s
      .split(/[,\uFF0C\u3001;；|]/)
      .map(k => k.trim())
      .filter(Boolean);
  }
  return [];
}

/**
 * 判断是否为节假日类官方营销文案（兜底规则）
 * 仅在 AI 标签缺失/异常时辅助过滤，避免节假日祝福/放假通知进入邮件。
 * @param {object} news
 * @returns {boolean}
 */
function isHolidayMarketingNews(news) {
  const title = String(news?.title || '');
  const content = String(news?.content || '');
  const summary = String(news?.news_abstract || news?.summary || '');
  const text = `${title} ${summary} ${content}`.toLowerCase();

  const holidayKeywords = [
    '春节', '元旦', '中秋', '国庆', '端午', '清明', '劳动节', '节日', '节假日', '假期',
    // 国际/公历及常见商业节日（与中国传统节日一并按「节日营销」兜底过滤）
    '母亲节', '父亲节', '情人节', '七夕', '妇女节', '三八', '女神节', '女王节',
    '圣诞', '感恩节', '万圣节', '愚人节', '护士节', '教师节', '儿童节', '六一'
  ];
  const marketingKeywords = [
    '放假', '放假安排', '节日祝福', '祝大家', '温馨提示', '值班安排', '放假通知', 'happy new year',
    '母亲节快乐', '父亲节快乐', '情人节快乐', '七夕快乐', '妇女节快乐', '女神节快乐', '圣诞快乐',
    'merry christmas', '感恩节快乐', '万圣节快乐', '护士节快乐', '教师节快乐', '儿童节快乐', '六一快乐',
    '节日快乐', '感恩母亲', "happy mother's day", 'happy fathers day', 'happy valentine'
  ];

  const hasHoliday = holidayKeywords.some(k => text.includes(k.toLowerCase()));
  const hasMarketing = marketingKeywords.some(k => text.includes(k.toLowerCase()));
  return hasHoliday && hasMarketing;
}

/**
 * 新闻 keywords 中含「节假日」主题标签（与 newsAnalysis 中节假日类内容一致）时，不进入舆情邮件。
 * 此类内容常为企业节日推文，非投资舆情；与仅拦截「放假通知」类文案的 isHolidayMarketingNews 互补。
 * @param {object} news
 * @returns {boolean}
 */
function isHolidayContentTaggedNews(news) {
  return parseNewsKeywords(news?.keywords).includes('节假日');
}

// 存储所有定时任务的Map
const scheduledTasks = new Map();

const { enqueueEmailJob, queueSnapshot: emailSendQueueSnapshot } = require('./emailSendQueue');

/**
 * 入队执行收件配置邮件（舆情 / 上市进展共用串行队列）。
 * @param {string} recipientId
 * @param {{ source?: string, wait?: boolean }} [options]
 */
function enqueueEmailTask(recipientId, options = {}) {
  const id = String(recipientId);
  return enqueueEmailJob({
    key: `recipient:${id}`,
    label: `收件配置 ${id}`,
    source: options.source || 'unknown',
    wait: options.wait === true,
    run: () => executeEmailTask(id),
  });
}

/**
 * 格式化日期为 YYYY-MM-DD，使用北京时区
 * @param {Date} date - 日期对象
 * @returns {string} YYYY-MM-DD 格式的日期字符串（北京时区）
 */
function formatDateOnly(date) {
  // 使用北京时区格式化日期，确保日期计算基于北京时间
  const beijingDateStr = date.toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  // 解析格式：2024/12/8 或 2024-12-8
  const datePart = beijingDateStr.split(' ')[0];
  const [year, month, day] = datePart.split(/[\/\-]/).map(Number);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * 将日期转为北京时区 YYYY-MM-DD
 * @param {Date|string|number} input
 * @returns {string|null}
 */
function toBeijingYmd(input) {
  if (input == null || input === '') return null;
  if (typeof input === 'string') {
    const s = input.trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  }
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return null;
  return formatDateOnly(d);
}

/**
 * YYYY-MM-DD 加减天数（按日历日，避免本地时区偏移）
 * @param {string} ymd
 * @param {number} days
 * @returns {string}
 */
function addDaysToYmd(ymd, days) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + days));
  return `${utc.getUTCFullYear()}-${String(utc.getUTCMonth() + 1).padStart(2, '0')}-${String(utc.getUTCDate()).padStart(2, '0')}`;
}

/**
 * 上海国际非「新闻舆情」诉讼类（account_name），邮件按 public_time ≥ 今天-30天（含未来）
 * 与 emailSender.NO_LINK_ACCOUNT_NAMES 对齐，并兼容「破产重组」旧命名
 */
const SHANGHAI_INTL_LITIGATION_ACCOUNT_NAMES = [
  '裁判文书',
  '法院公告',
  '送达公告',
  '开庭公告',
  '立案信息',
  '破产重整',
  '破产重组',
  '被执行人',
  '失信被执行人',
  '限制高消费',
  '行政处罚',
  '终本案件'
];

const SHANGHAI_INTL_LITIGATION_ACCOUNT_SQL_IN = SHANGHAI_INTL_LITIGATION_ACCOUNT_NAMES
  .map((n) => `'${n.replace(/'/g, "''")}'`)
  .join(', ');

/** 诉讼类邮件：public_time 下限 = 北京今天往前 30 天（含当天） */
function getLitigationEmailMinPublicYmd() {
  return addDaysToYmd(formatDateOnly(new Date()), -30);
}

function isShanghaiIntlLitigationAccount(accountName) {
  return SHANGHAI_INTL_LITIGATION_ACCOUNT_NAMES.includes(String(accountName || '').trim());
}

function isShanghaiIntlApiType(apiType) {
  const t = String(apiType || '').trim();
  return t === '上海国际' || t === '上海国际集团';
}

/**
 * 按被投企业全称/简称匹配新闻。
 * 司法诉讼入库时 wechat_account 存的是案号，不能靠公众号 ID 命中，必须走企业名匹配。
 * @param {{ userId?: string|null, entityTypeSubqueryFilter?: string, tableAlias?: string }} opts
 * @returns {{ sql: string, params: any[] }}
 */
function buildInvestedEnterpriseNameMatchSql({
  userId = null,
  entityTypeSubqueryFilter = '',
  tableAlias = 'nd'
} = {}) {
  const userFilter = userId ? 'AND F_CreatorUserId = ?' : '';
  const ieBase = `
    FROM invested_enterprises
    WHERE ${IE_NEWS_APP_FILTER_SQL}
    AND exit_status NOT IN ('完全退出', '已上市', '不再观察')
    AND F_DeleteMark = 0
    ${userFilter}
    ${entityTypeSubqueryFilter || ''}
  `;
  // 6 个 IN 子查询各绑一份 userId
  const params = userId ? Array(6).fill(userId) : [];

  const sql = `(
    ${tableAlias}.enterprise_full_name IS NOT NULL
    AND ${tableAlias}.enterprise_full_name != ''
    AND (
      ${tableAlias}.enterprise_full_name IN (
        SELECT enterprise_full_name ${ieBase}
      )
      OR (CASE
        WHEN ${tableAlias}.enterprise_full_name LIKE '%(%' THEN
          TRIM(SUBSTRING_INDEX(${tableAlias}.enterprise_full_name, '(', 1))
        ELSE ${tableAlias}.enterprise_full_name
      END) IN (
        SELECT enterprise_full_name ${ieBase}
      )
      OR ${tableAlias}.enterprise_full_name IN (
        SELECT CASE
          WHEN enterprise_full_name LIKE '%(%' THEN
            TRIM(SUBSTRING_INDEX(enterprise_full_name, '(', 1))
          ELSE enterprise_full_name
        END
        ${ieBase}
      )
      OR ${tableAlias}.enterprise_abbreviation IN (
        SELECT project_abbreviation ${ieBase}
        AND project_abbreviation IS NOT NULL
        AND project_abbreviation != ''
      )
      OR (CASE
        WHEN ${tableAlias}.enterprise_full_name LIKE '%【%】%' THEN
          TRIM(SUBSTRING_INDEX(SUBSTRING_INDEX(${tableAlias}.enterprise_full_name, '【', -1), '】', 1))
        ELSE NULL
      END) IN (
        SELECT enterprise_full_name ${ieBase}
      )
      OR ${tableAlias}.enterprise_full_name IN (
        SELECT CASE
          WHEN enterprise_full_name LIKE '%【%】%' THEN
            TRIM(SUBSTRING_INDEX(SUBSTRING_INDEX(enterprise_full_name, '【', -1), '】', 1))
          ELSE enterprise_full_name
        END
        ${ieBase}
      )
    )
  )`;

  return { sql, params };
}

/**
 * 专项拉取今日司法诉讼（上海国际）。
 * 诉讼入库时已按监控企业写入 enterprise_full_name / abbreviation / entity_type，
 * 邮件侧不再因 exit_status、data_app 二次 EXISTS 把已入库诉讼挡掉。
 */
async function fetchShanghaiLitigationNewsForEmail({
  from,
  to,
  userId = null,
  entityTypeSubqueryFilter = '',
  entityTypeCondition = ''
} = {}) {
  void entityTypeSubqueryFilter;
  void entityTypeCondition;

  const userFilterSql = userId
    ? `AND (
         EXISTS (
           SELECT 1 FROM invested_enterprises ie
           WHERE ie.F_DeleteMark = 0
             AND ie.F_CreatorUserId = ?
             AND (
               TRIM(ie.enterprise_full_name) = TRIM(nd.enterprise_full_name)
               OR (
                 nd.enterprise_abbreviation IS NOT NULL
                 AND TRIM(nd.enterprise_abbreviation) != ''
                 AND ie.project_abbreviation IS NOT NULL
                 AND TRIM(ie.project_abbreviation) = TRIM(nd.enterprise_abbreviation)
               )
             )
         )
       )`
    : '';

  // ? 顺序：from, to, [userId]；public_time 窗口在 JS 用 passShanghaiInternationalTimeWindow 校验
  // （避免 DATE(CAST(public_time AS CHAR)) 在部分库/驱动下对合法日期返回 NULL，导致专项恒为 0）
  const bindParams = [from, to];
  if (userId) bindParams.push(userId);

  const rows = await db.query(
    `SELECT
        nd.F_Id AS id,
        nd.enterprise_full_name,
        nd.enterprise_abbreviation,
        nd.title,
        nd.news_abstract,
        nd.news_sentiment,
        nd.entity_type,
        nd.fund,
        nd.sub_fund,
        nd.keywords,
        nd.summary,
        nd.content,
        nd.public_time,
        nd.account_name,
        nd.wechat_account,
        nd.source_url,
        nd.F_CreatorTime,
        nd.APItype,
        nd.news_category
     FROM news_detail nd
     WHERE nd.APItype IN ('上海国际', '上海国际集团')
       AND nd.account_name IN (${SHANGHAI_INTL_LITIGATION_ACCOUNT_SQL_IN})
       AND nd.F_CreatorTime >= ?
       AND nd.F_CreatorTime < ?
       AND nd.F_DeleteMark = 0
       AND nd.enterprise_full_name IS NOT NULL
       AND TRIM(nd.enterprise_full_name) != ''
       AND nd.public_time IS NOT NULL
       ${userFilterSql}
     ORDER BY nd.enterprise_full_name, nd.public_time DESC`,
    bindParams
  );

  const filtered = (rows || []).filter((n) => passShanghaiInternationalTimeWindow(n));
  if ((rows || []).length > 0 && filtered.length < rows.length) {
    console.log(
      `[邮件发送] 司法诉讼专项：SQL命中 ${(rows || []).length} 条，public_time窗口过滤后 ${filtered.length} 条`
    );
  }

  console.log(
    `[邮件发送] 司法诉讼专项查询: ${filtered.length} 条` +
      (userId ? `（已按用户 ${userId} 企业归属过滤）` : '（管理员：已入库且有企业全称即纳入）')
  );
  if (filtered.length > 0) {
    console.log(
      `[邮件发送] 司法诉讼专项示例:`,
      filtered.slice(0, 5).map((n) => ({
        id: n.id,
        account_name: n.account_name,
        enterprise: n.enterprise_full_name,
        abbr: n.enterprise_abbreviation,
        public_time: n.public_time,
        entity_type: n.entity_type
      }))
    );
  } else if ((rows || []).length === 0) {
    // 便于确认是「时间窗内无入库」还是「SQL条件过严」
    try {
      const rawToday = await db.query(
        `SELECT nd.F_Id AS id, nd.public_time, nd.account_name,
                DATE(nd.public_time) AS date_direct,
                DATE(NULLIF(CAST(nd.public_time AS CHAR), '')) AS date_via_cast
         FROM news_detail nd
         WHERE nd.APItype IN ('上海国际', '上海国际集团')
           AND nd.account_name IN (${SHANGHAI_INTL_LITIGATION_ACCOUNT_SQL_IN})
           AND nd.F_CreatorTime >= ? AND nd.F_CreatorTime < ?
           AND nd.F_DeleteMark = 0
         LIMIT 5`,
        [from, to]
      );
      if (rawToday.length > 0) {
        console.log(
          `[邮件发送] 司法诉讼专项诊断：今日有入库但专项条件未命中，样例:`,
          rawToday.map((r) => ({
            id: r.id,
            account_name: r.account_name,
            public_time: r.public_time,
            date_direct: r.date_direct,
            date_via_cast: r.date_via_cast
          }))
        );
      }
    } catch (e) {
      console.warn(`[邮件发送] 司法诉讼专项诊断失败:`, e.message);
    }
  }

  return filtered;
}

/** 统一新闻主键：查询结果可能是 id 或 F_Id */
function normalizeNewsRowId(news) {
  if (!news || typeof news !== 'object') return news;
  const id = news.id || news.F_Id;
  if (id) {
    news.id = id;
    news.F_Id = news.F_Id || id;
  }
  return news;
}

function normalizeNewsListIds(newsList) {
  if (!Array.isArray(newsList)) return [];
  newsList.forEach(normalizeNewsRowId);
  return newsList;
}

/**
 * 将今日司法诉讼专项结果并入邮件候选列表（按 id 去重）
 * @param {Array} newsList
 * @param {{ userId?: string|null }} opts - 管理员传 userId=null；普通用户传其 userId
 */
async function mergeShanghaiLitigationIntoNewsList(newsList, { userId = null } = {}) {
  const list = Array.isArray(newsList) ? newsList : [];
  normalizeNewsListIds(list);
  try {
    const { from, to } = await getEmailTimeRange();
    const litigationExtra = await fetchShanghaiLitigationNewsForEmail({
      from,
      to,
      userId
    });
    if (!litigationExtra.length) {
      return list;
    }
    const existingIds = new Set(list.map((n) => n.id || n.F_Id).filter(Boolean));
    const toAdd = litigationExtra.filter((n) => {
      normalizeNewsRowId(n);
      return n.id && !existingIds.has(n.id);
    });
    if (toAdd.length > 0) {
      console.log(
        `[邮件发送] 专项并入司法诉讼 ${toAdd.length} 条` +
          (userId ? `（用户 ${userId}）` : '（管理员）')
      );
      return [...list, ...toAdd];
    }
  } catch (e) {
    console.warn(`[邮件发送] 专项并入司法诉讼失败:`, e.message);
  }
  return list;
}

/**
 * 上海国际 public_time 邮件窗口 SQL（需额外绑定 litigationMinYmd）
 * - 诉讼类（开庭/裁判文书/被执行人等）：public_time >= 今天-30天（含未来）
 * - 新闻舆情等其他上海国际：仍按 F_CreatorTime 与 public_time 日期差 0~30 天
 * 注意：勿用 DATE(CAST(public_time AS CHAR))，部分环境下会对合法 datetime 算出 NULL
 */
const SHANGHAI_INTL_PUBLIC_TIME_EMAIL_SQL = `(
  nd.APItype NOT IN ('上海国际', '上海国际集团')
  OR (
    -- 诉讼类（两种 APItype）：public_time >= 今天-30天（含未来）
    nd.account_name IN (${SHANGHAI_INTL_LITIGATION_ACCOUNT_SQL_IN})
    AND nd.public_time IS NOT NULL
    AND TRIM(CAST(nd.public_time AS CHAR)) NOT IN ('', '0000-00-00', '0000-00-00 00:00:00')
    AND DATE(nd.public_time) > '1970-01-01'
    AND DATE(nd.public_time) >= ?
  )
  OR (
    -- 上海国际集团非诉讼：保持原行为（不额外卡 public_time 窗口）
    nd.APItype = '上海国际集团'
    AND IFNULL(nd.account_name, '') NOT IN (${SHANGHAI_INTL_LITIGATION_ACCOUNT_SQL_IN})
  )
  OR (
    -- 上海国际非诉讼：入库日与 public_time 差 0~30 天
    nd.APItype = '上海国际'
    AND IFNULL(nd.account_name, '') NOT IN (${SHANGHAI_INTL_LITIGATION_ACCOUNT_SQL_IN})
    AND nd.public_time IS NOT NULL
    AND TRIM(CAST(nd.public_time AS CHAR)) NOT IN ('', '0000-00-00', '0000-00-00 00:00:00')
    AND DATE(nd.public_time) > '1970-01-01'
    AND DATEDIFF(DATE(nd.F_CreatorTime), DATE(nd.public_time)) BETWEEN 0 AND 30
  )
)`;

/**
 * 上海国际邮件发送时间窗口校验：
 * - 诉讼类（上海国际 / 上海国际集团）：public_time ≥ 今天-30天（含未来）
 * - 上海国际非诉讼：public_time 与 F_CreatorTime 日期差 0~30 天
 * - 上海国际集团非诉讼：不额外限制（与历史行为一致）
 */
function passShanghaiInternationalTimeWindow(news) {
  if (!news || !isShanghaiIntlApiType(news.APItype)) return true;

  if (isShanghaiIntlLitigationAccount(news.account_name)) {
    const publicYmd = toBeijingYmd(news.public_time);
    if (!publicYmd || publicYmd <= '1970-01-01') return false;
    return publicYmd >= getLitigationEmailMinPublicYmd();
  }

  if (String(news.APItype || '').trim() === '上海国际集团') return true;

  const publicYmd = toBeijingYmd(news.public_time);
  if (!publicYmd || publicYmd <= '1970-01-01') return false;
  if (!news.F_CreatorTime) return false;
  const createdYmd = toBeijingYmd(news.F_CreatorTime);
  if (!createdYmd) return false;

  const [cy, cm, cd] = createdYmd.split('-').map(Number);
  const [py, pm, pd] = publicYmd.split('-').map(Number);
  const dayDiff = Math.round((Date.UTC(cy, cm - 1, cd) - Date.UTC(py, pm - 1, pd)) / 86400000);
  return dayDiff >= 0 && dayDiff <= 30;
}

/**
 * 检查指定日期是否为工作日，使用北京时区
 * @param {Date} date - 日期对象
 * @returns {Promise<boolean>} 是否为工作日
 */
async function isWorkdayDate(date) {
  // 使用北京时区格式化日期，确保与节假日表中的日期（北京时区）一致
  const dateStr = formatDateOnly(date);
  try {
    const db = require('../db');
    const rows = await db.query(
      'SELECT is_workday FROM holiday_calendar WHERE holiday_date = ? AND F_DeleteMark = 0 LIMIT 1',
      [dateStr]
    );
    if (rows.length > 0) {
      return rows[0].is_workday === 1;
    }
  } catch (error) {
    console.warn('查询节假日数据失败：', error.message);
  }
  // 如果没有节假日记录，使用北京时区判断星期几
  // 使用北京时区的日期来判断星期几
  const beijingDay = new Date(date.toLocaleString('en-US', { timeZone: 'Asia/Shanghai' })).getDay();
  return beijingDay !== 0 && beijingDay !== 6; // 0=周日, 6=周六
}

/**
 * 查找指定日期之前的最后一个工作日
 */
async function findPreviousWorkday(date) {
  let checkDate = new Date(date);
  checkDate.setDate(checkDate.getDate() - 1); // 从前一天开始查找
  
  // 最多向前查找30天，避免无限循环
  let maxDays = 30;
  let daysChecked = 0;
  
  while (daysChecked < maxDays) {
    const isWorkday = await isWorkdayDate(checkDate);
    if (isWorkday) {
      // 找到工作日，返回该日期的00:00:00
      const workday = new Date(checkDate);
      workday.setHours(0, 0, 0, 0);
      return workday;
    }
    
    // 继续向前查找
    checkDate.setDate(checkDate.getDate() - 1);
    daysChecked++;
  }
  
  // 如果30天内都没找到工作日，返回30天前的日期（兜底）
  const fallbackDate = new Date(date);
  fallbackDate.setDate(fallbackDate.getDate() - 30);
  fallbackDate.setHours(0, 0, 0, 0);
  return fallbackDate;
}

/** 语义相似度阈值：标题或摘要相似度 >= 此值视为“讲同一件事”，只保留排序后第一条 */
const SEMANTIC_SIMILARITY_THRESHOLD = 50;

/** APItype 为上海国际/企查查且 account_name 为以下类型时：邮件不显示原文链接，且不参与标题/摘要语义相似度去重 */
const NO_LINK_NO_SEMANTIC_DEDUP_ACCOUNT_NAMES = ['裁判文书', '法院公告', '送达公告', '开庭公告', '立案信息', '破产重整', '被执行人', '失信被执行人', '限制高消费', '行政处罚', '终本案件'];

/**
 * 判断是否为“不显示原文链接、不参与语义去重”的类型：APItype 为上海国际/上海国际集团/企查查，且 account_name 在指定列表中。
 */
function isNoLinkNoSemanticDedupType(news) {
  if (!news) return false;
  const apiType = (news.APItype && String(news.APItype).trim()) || '';
  const isApi = apiType === '上海国际' || apiType === '上海国际集团' || apiType === '企查查' || apiType === 'qichacha';
  if (!isApi) return false;
  const name = (news.account_name && String(news.account_name).trim()) || '';
  return NO_LINK_NO_SEMANTIC_DEDUP_ACCOUNT_NAMES.includes(name);
}

/**
 * 按企业分组，对同一企业内新闻做标题/摘要语义相似度分析，相似度>=50%则只保留按 title 倒序、account_name 倒序、wechat_account 倒序的第一条。
 * @param {Array<Object>} newsList - 待发送的新闻列表（含 title、news_abstract/summary、enterprise_full_name、account_name、wechat_account）
 * @param {string} logTag - 日志前缀，如 '[邮件发送]' 或 '[手动发送邮件]'
 * @returns {Promise<Array<Object>>} 去重后的新闻列表
 */
async function deduplicateNewsBySemanticSimilarity(newsList, logTag = '[邮件发送]') {
  if (!Array.isArray(newsList) || newsList.length <= 1) {
    return newsList || [];
  }

  const newsAnalysis = require('./newsAnalysis');

  // 按企业分组（无企业名称的用空字符串作为 key，单独一组）
  const byEnterprise = new Map();
  for (const n of newsList) {
    const key = (n.enterprise_full_name && String(n.enterprise_full_name).trim()) || '';
    if (!byEnterprise.has(key)) byEnterprise.set(key, []);
    byEnterprise.get(key).push(n);
  }

  const sortKey = (n) => [
    (n.title && String(n.title).trim()) || '',
    (n.account_name && String(n.account_name).trim()) || '',
    (n.wechat_account && String(n.wechat_account).trim()) || ''
  ];
  const cmp = (a, b) => {
    const [t1, ac1, w1] = sortKey(a);
    const [t2, ac2, w2] = sortKey(b);
    if (t1 !== t2) return t2.localeCompare(t1, 'zh-CN');
    if (ac1 !== ac2) return ac2.localeCompare(ac1, 'zh-CN');
    return w2.localeCompare(w1, 'zh-CN');
  };

  const result = [];
  let totalDropped = 0;

  for (const [entName, group] of byEnterprise.entries()) {
    if (group.length <= 1) {
      result.push(...group);
      continue;
    }

    group.sort(cmp);
    const kept = [group[0]];

    for (let i = 1; i < group.length; i++) {
      const candidate = group[i];
      // 上海国际/企查查的裁判文书、法院公告等类型：不参与语义相似度去重，直接保留
      if (isNoLinkNoSemanticDedupType(candidate)) {
        kept.push(candidate);
        continue;
      }
      let isSimilar = false;
      for (const k of kept) {
        // 已保留项若是“不参与语义去重”类型，则不与之做相似度比较（不因它而丢弃当前条）
        if (isNoLinkNoSemanticDedupType(k)) continue;
        const { titleSimilarity, summarySimilarity } = await newsAnalysis.checkNewsSemanticSimilarity(candidate, k);
        if (titleSimilarity >= SEMANTIC_SIMILARITY_THRESHOLD || summarySimilarity >= SEMANTIC_SIMILARITY_THRESHOLD) {
          isSimilar = true;
          totalDropped++;
          logWithTimestamp(`${logTag} 语义去重：企业="${(entName || '(无)').substring(0, 30)}"，跳过相似新闻 ID=${candidate.id}（与已保留 ID=${k.id} 标题相似度=${titleSimilarity}% 摘要相似度=${summarySimilarity}%）`);
          break;
        }
      }
      if (!isSimilar) kept.push(candidate);
    }

    result.push(...kept);
  }

  if (totalDropped > 0) {
    logWithTimestamp(`${logTag} 语义去重完成：共去掉 ${totalDropped} 条相似新闻，保留 ${result.length} 条`);
  }

  return result;
}

/**
 * 获取邮件发送的时间范围（基于创建时间：今天获取到的新闻）
 * 说明：节假日后第一天获取到的新闻，本身就包含了节假日期间的新闻，所以只需要筛选今天创建（获取）的新闻
 */
async function getEmailTimeRange() {
  const now = new Date();
  
  // 使用Asia/Shanghai时区计算本地日期
  // 创建Asia/Shanghai时区的今天00:00:00（使用ISO字符串方式，确保时区正确）
  const localDateTimeStr = now.toLocaleString('zh-CN', { 
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
  const [datePart] = localDateTimeStr.split(' ');
  const [localYear, localMonth, localDay] = datePart.split('/').map(Number);
  const todayStr = `${localYear}-${String(localMonth).padStart(2, '0')}-${String(localDay).padStart(2, '0')}T00:00:00+08:00`;
  const today = new Date(todayStr);
  
  // 明天的00:00:00（作为结束时间，不包含明天）
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  
  const formatDate = (date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');
    return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
  };
  
  return {
    from: formatDate(today),      // 今天00:00:00
    to: formatDate(tomorrow)       // 明天00:00:00（不包含）
  };
}

/**
 * 获取昨日时间范围（保留用于兼容性，但建议使用getEmailTimeRange）
 * @deprecated 使用 getEmailTimeRange 代替，以保持与新闻同步一致
 */
function getYesterdayTimeRange() {
  const now = new Date();
  
  // 使用Asia/Shanghai时区计算本地日期
  // 创建Asia/Shanghai时区的今天00:00:00（使用ISO字符串方式，确保时区正确）
  const localDateTimeStr = now.toLocaleString('zh-CN', { 
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
  const [datePart] = localDateTimeStr.split(' ');
  const [localYear, localMonth, localDay] = datePart.split('/').map(Number);
  const todayStr = `${localYear}-${String(localMonth).padStart(2, '0')}-${String(localDay).padStart(2, '0')}T00:00:00+08:00`;
  const today = new Date(todayStr);
  
  // 创建本地时区的昨天00:00:00
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  
  const formatDate = (date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');
    return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
  };
  
  return {
    from: formatDate(yesterday),
    to: formatDate(today)
  };
}

/**
 * 获取用户可见的舆情信息（根据用户权限过滤）
 * 时间范围：今天创建（获取）的新闻（基于 created_at）
 * @param {string} userId - 用户ID
 * @param {Object|null} recipientConfig - 收件管理配置（可选）
 * @param {boolean} skipFinalFilter - 是否跳过最终过滤（用于邮件发送前的AI重新分析）
 */
async function getUserVisibleYesterdayNews(userId, recipientConfig = null, skipFinalFilter = false) {
  logWithTimestamp(`[邮件发送] ========== 开始获取用户可见的舆情信息 ==========`);
  logWithTimestamp(`[邮件发送] 用户ID: ${userId}`);
  if (recipientConfig) {
    console.log(`[邮件发送] 收件管理配置ID: ${recipientConfig.id || '(NULL)'}`);
  }
  
  const { from, to } = await getEmailTimeRange();
  console.log(`[邮件发送] 时间范围（基于创建时间）: ${from} 到 ${to}`);

  // 先检查用户角色（管理员自动拥有所有权限）
  const users = await db.query('SELECT role FROM users WHERE F_Id = ?', [userId]);
  const userRole = users.length > 0 ? users[0].role : 'user';
  console.log(`[邮件发送] 用户角色: ${userRole}`);
  
  // 管理员自动拥有所有权限，跳过权限检查
  if (userRole !== 'admin') {
    // 非管理员用户需要检查"新闻舆情"应用权限
    const { checkNewsPermission } = require('./permissionChecker');
    const hasPermission = await checkNewsPermission(userId);
    console.log(`[邮件发送] 用户权限检查: ${hasPermission ? '有权限' : '无权限'}`);
    
    if (!hasPermission) {
      // 用户没有权限，返回空数据
      console.log(`[邮件发送] 用户没有权限，返回空数据`);
      return [];
    }
  } else {
    console.log(`[邮件发送] 管理员用户，自动拥有所有权限，跳过权限检查`);
  }
  
  let newsList = [];
  
  if (userRole === 'admin') {
    console.log(`[邮件发送] ========== 管理员查询逻辑 ==========`);
    // 管理员发送所有被投企业管理中满足条件的新闻
    // 条件：退出状态不为"完全退出"和"已上市"，且未删除
    // 通过公众号ID关联，因为新闻可能通过公众号ID匹配到企业，即使enterprise_full_name为空也能匹配
    
    // 先获取所有满足条件的被投企业的公众号ID
    // 根据收件配置的企业类型添加过滤条件（支持多选）
    let entityTypeFilter = '';
    if (recipientConfig && recipientConfig.entity_type) {
      // 解析entity_type（可能是JSON字符串、数组或单个值）
      let entityTypes = recipientConfig.entity_type;
      if (typeof entityTypes === 'string') {
        try {
          entityTypes = JSON.parse(entityTypes);
        } catch (e) {
          // 如果不是JSON，可能是单个值，转换为数组
          entityTypes = [entityTypes];
        }
      }
      if (!Array.isArray(entityTypes)) {
        entityTypes = [entityTypes];
      }
      
      if (entityTypes.length > 0) {
        // 构建多选过滤条件
        const conditions = [];
        entityTypes.forEach(type => {
          if (type === '被投企业') {
            conditions.push(`(entity_type = '被投企业' OR entity_type IS NULL)`);
          } else if (type === '基金' || type === '基金相关主体') {
            conditions.push(`(entity_type = '基金' OR entity_type = '基金相关主体')`);
          } else if (type === '子基金') {
            conditions.push(`entity_type = '子基金'`);
          } else if (type === '子基金管理人') {
            conditions.push(`entity_type = '子基金管理人'`);
          } else if (type === '子基金GP') {
            conditions.push(`entity_type = '子基金GP'`);
          }
        });
        if (conditions.length > 0) {
          entityTypeFilter = `AND (${conditions.join(' OR ')})`;
        }
        console.log(`[邮件发送] 管理员：根据企业类型过滤被投企业 - ${entityTypes.join(', ')}`);
      }
    }
    
    console.log(`[邮件发送] 步骤1：查询满足条件的被投企业...`);
    const enterprises = await db.query(
      `SELECT DISTINCT wechat_official_account_id 
       FROM invested_enterprises 
       WHERE ${IE_NEWS_APP_FILTER_SQL} AND  exit_status NOT IN ('完全退出', '已上市', '不再观察')
       AND wechat_official_account_id IS NOT NULL 
       AND wechat_official_account_id != ''
       AND F_DeleteMark = 0
       ${entityTypeFilter}`
    );

    // 司法诉讼等上海国际数据 wechat_account=案号，需靠企业全称命中；即使没有公众号 ID 也要继续查
    const enterpriseCountRows = await db.query(
      `SELECT COUNT(*) AS cnt
       FROM invested_enterprises
       WHERE ${IE_NEWS_APP_FILTER_SQL} AND exit_status NOT IN ('完全退出', '已上市', '不再观察')
       AND F_DeleteMark = 0
       ${entityTypeFilter}`
    );
    const investedEnterpriseCount = Number(enterpriseCountRows[0]?.cnt || 0);
    
    // 第三方公众号：与普通用户一致，按「是否发送邮件」并入查询，不再要求关键词含榜单/获奖
    const additionalAccountRows = await db.query(
      `SELECT DISTINCT wechat_account_id
       FROM additional_wechat_accounts
       WHERE send_email = 1
         AND F_DeleteMark = 0
         AND wechat_account_id IS NOT NULL
         AND wechat_account_id != ''`
    );
    const additionalAccountIds = [];
    additionalAccountRows.forEach((row) => {
      const id = row.wechat_account_id != null ? String(row.wechat_account_id).trim() : '';
      if (id) additionalAccountIds.push(id);
    });

    if (enterprises.length === 0 && investedEnterpriseCount === 0 && additionalAccountIds.length === 0) {
      console.log('[邮件发送] 管理员：没有满足条件的被投企业，也没有可发信的第三方公众号');
      return [];
    }
    
    // 拆分逗号分隔的公众号ID，并并入可发信第三方公众号
    const accountIds = [];
    enterprises.forEach(e => {
      const ids = splitAccountIds(e.wechat_official_account_id);
      accountIds.push(...ids);
    });
    accountIds.push(...additionalAccountIds);
    console.log(`[邮件发送] 管理员：并入可发信第三方公众号 ${additionalAccountIds.length} 个（随后按行业标签筛选）`);
    
    // 去重公众号ID（允许为空：仅靠企业全称匹配司法诉讼）
    const uniqueAccountIds = [...new Set(accountIds)];
    const placeholders = uniqueAccountIds.length > 0
      ? uniqueAccountIds.map(() => '?').join(',')
      : null;
    
    if (uniqueAccountIds.length === 0) {
      console.log('[邮件发送] 管理员：无有效公众号ID，将仅按企业全称匹配（含司法诉讼）');
    }
    
    // 查询这些公众号的新闻，或者企业全称在被投企业管理中的新闻
    console.log(`[邮件发送] 管理员：执行SQL查询`);
    console.log(`[邮件发送] - 时间范围：${from} 到 ${to}`);
    console.log(`[邮件发送] - 公众号ID列表（前10个）：${uniqueAccountIds.slice(0, 10).join(', ')}`);
    console.log(`[邮件发送] - 公众号总数：${uniqueAccountIds.length}`);
    console.log(`[邮件发送] - 被投企业数（含无公众号）：${investedEnterpriseCount}`);
    
    // 先测试一下时间范围查询（使用字符串格式，确保格式正确）
    const testTimeQuery = await db.query(
      `SELECT COUNT(*) as count 
       FROM news_detail 
       WHERE F_CreatorTime >= ? 
       AND F_CreatorTime < ?
       AND F_DeleteMark = 0`,
      [from, to]
    );
    console.log(`[邮件发送] 管理员：时间范围内总新闻数（基于创建时间）：${testTimeQuery[0]?.count || 0}`);
    
    // 测试一下公众号ID匹配查询
    if (uniqueAccountIds.length > 0) {
      const testAccountQuery = await db.query(
        `SELECT COUNT(*) as count 
         FROM news_detail 
         WHERE wechat_account IN (${placeholders})
         AND F_DeleteMark = 0`,
        uniqueAccountIds
      );
      console.log(`[邮件发送] 管理员：公众号ID匹配的新闻总数（不限时间）：${testAccountQuery[0]?.count || 0}`);
      
      // 测试公众号ID + 时间范围
      const testAccountTimeQuery = await db.query(
        `SELECT COUNT(*) as count 
         FROM news_detail 
         WHERE wechat_account IN (${placeholders})
         AND F_CreatorTime >= ? 
         AND F_CreatorTime < ?
         AND F_DeleteMark = 0`,
        [...uniqueAccountIds, from, to]
      );
      console.log(`[邮件发送] 管理员：公众号ID匹配 + 时间范围的新闻数（基于创建时间）：${testAccountTimeQuery[0]?.count || 0}`);
    }
    
    // 特别检查量子位公众号ID是否在查询列表中
    const quantumBitAccountId = 'gh_114e76fd6e5d';
    const hasQuantumBit = uniqueAccountIds.includes(quantumBitAccountId);
    if (hasQuantumBit) {
      console.log(`[邮件发送] ✓ 量子位公众号ID (${quantumBitAccountId}) 在查询列表中`);
    } else {
      console.log(`[邮件发送] ⚠️ 量子位公众号ID (${quantumBitAccountId}) 不在查询列表中`);
      console.log(`[邮件发送]   当前查询的公众号ID列表（前20个）: ${uniqueAccountIds.slice(0, 20).join(', ')}`);
    }
    
    // 根据收件配置的企业类型过滤条件（支持多选）
    let entityTypeCondition = '';
    let entityTypeSubqueryFilter = '';
    if (recipientConfig && recipientConfig.entity_type) {
      // 解析entity_type（可能是JSON字符串、数组或单个值）
      let entityTypes = recipientConfig.entity_type;
      if (typeof entityTypes === 'string') {
        try {
          entityTypes = JSON.parse(entityTypes);
        } catch (e) {
          // 如果不是JSON，可能是单个值，转换为数组
          entityTypes = [entityTypes];
        }
      }
      if (!Array.isArray(entityTypes)) {
        entityTypes = [entityTypes];
      }
      
      if (entityTypes.length > 0) {
        // 构建多选过滤条件
        // 注意：只使用 news_detail 表中的 entity_type 字段
        const conditions = [];
        const subqueryConditions = [];
        entityTypes.forEach(type => {
          if (type === '被投企业') {
            conditions.push(`(nd.entity_type = '被投企业' OR nd.entity_type IS NULL)`);
            subqueryConditions.push(`(entity_type = '被投企业' OR entity_type IS NULL)`);
          } else if (type === '基金' || type === '基金相关主体') {
            conditions.push(`(nd.entity_type = '基金' OR nd.entity_type = '基金相关主体')`);
            subqueryConditions.push(`(entity_type = '基金' OR entity_type = '基金相关主体')`);
          } else if (type === '子基金') {
            conditions.push(`nd.entity_type = '子基金'`);
            subqueryConditions.push(`entity_type = '子基金'`);
          } else if (type === '子基金管理人') {
            conditions.push(`nd.entity_type = '子基金管理人'`);
            subqueryConditions.push(`entity_type = '子基金管理人'`);
          } else if (type === '子基金GP') {
            conditions.push(`nd.entity_type = '子基金GP'`);
            subqueryConditions.push(`entity_type = '子基金GP'`);
          }
        });
        if (conditions.length > 0) {
          entityTypeCondition = `AND (${conditions.join(' OR ')})`;
          // 第三方公众号来源不受企业类型条件限制，避免只选子基金等类型时把行业稿滤掉
          if (additionalAccountIds.length > 0) {
            entityTypeCondition = `AND ((${conditions.join(' OR ')}) OR nd.wechat_account IN (SELECT wechat_account_id FROM additional_wechat_accounts WHERE send_email = 1 AND F_DeleteMark = 0 AND wechat_account_id IS NOT NULL AND wechat_account_id != ''))`;
          }
          entityTypeSubqueryFilter = `AND (${subqueryConditions.join(' OR ')})`;
          // 调试：验证entityTypeSubqueryFilter不包含nd.前缀
          if (entityTypeSubqueryFilter.includes('nd.')) {
            console.error(`[邮件发送] ⚠️ 错误：entityTypeSubqueryFilter包含nd.前缀: ${entityTypeSubqueryFilter}`);
            // 修复：移除nd.前缀
            entityTypeSubqueryFilter = entityTypeSubqueryFilter.replace(/nd\.entity_type/g, 'entity_type');
            console.log(`[邮件发送] ✓ 已修复entityTypeSubqueryFilter: ${entityTypeSubqueryFilter}`);
          }
        }
        console.log(`[邮件发送] 管理员：根据企业类型过滤 - ${entityTypes.join(', ')}`);
        console.log(`[邮件发送] entityTypeCondition: ${entityTypeCondition}`);
        console.log(`[邮件发送] entityTypeSubqueryFilter: ${entityTypeSubqueryFilter}`);
      }
    }

    // 按照用户要求：简化查询，只查询需要的字段
    // 步骤2：查询created_at为今天的且enterprise_full_name不为null的数据
    // 先简化查询，不使用LEFT JOIN，直接查询news_detail表，确保fund和sub_fund字段能正确返回
    // 司法诉讼 wechat_account=案号，必须保留企业全称 OR 分支
    const wechatMatchSql = uniqueAccountIds.length > 0
      ? `nd.wechat_account IN (${placeholders}) OR`
      : '';
    newsList = await db.query(
      `SELECT 
              nd.F_Id AS id, 
              nd.enterprise_full_name, 
              nd.enterprise_abbreviation,
              nd.title, 
              nd.news_abstract, 
              nd.news_sentiment, 
              nd.entity_type,
              nd.fund, 
              nd.sub_fund,
              nd.keywords,
              nd.summary, 
              nd.content, 
              nd.public_time, 
              nd.account_name, 
              nd.wechat_account, 
              nd.source_url, 
              nd.F_CreatorTime,
              nd.APItype, 
              nd.news_category
       FROM news_detail nd
       WHERE (
         ${wechatMatchSql}
         -- 或者通过企业全称匹配（如果企业全称不为空）
         -- 支持精确匹配和模糊匹配（去掉括号内容后匹配，处理"企业全称(简称)"格式）
         -- 企业全称匹配（不再解析"简称【全称】"格式，直接使用enterprise_full_name字段）
         (nd.enterprise_full_name IS NOT NULL 
          AND nd.enterprise_full_name != ''
          AND (
            -- 精确匹配
            nd.enterprise_full_name IN (
              SELECT enterprise_full_name 
              FROM invested_enterprises 
              WHERE ${IE_NEWS_APP_FILTER_SQL} AND  exit_status NOT IN ('完全退出', '已上市', '不再观察')
              AND F_DeleteMark = 0
              ${entityTypeSubqueryFilter}
            )
            OR
            -- 模糊匹配：新闻中的企业全称去掉括号内容后，与数据库中的企业全称匹配
            -- 例如："上海燧原科技股份有限公司(燧原科技)" 匹配 "上海燧原科技股份有限公司"
            (CASE 
              WHEN nd.enterprise_full_name LIKE '%(%' THEN 
                TRIM(SUBSTRING_INDEX(nd.enterprise_full_name, '(', 1))
              ELSE 
                nd.enterprise_full_name
            END) IN (
              SELECT enterprise_full_name 
              FROM invested_enterprises 
              WHERE ${IE_NEWS_APP_FILTER_SQL} AND  exit_status NOT IN ('完全退出', '已上市', '不再观察')
              AND F_DeleteMark = 0
              ${entityTypeSubqueryFilter}
            )
            OR
            -- 反向匹配：数据库中的企业全称去掉括号内容后，与新闻中的企业全称匹配
            nd.enterprise_full_name IN (
              SELECT CASE 
                WHEN enterprise_full_name LIKE '%(%' THEN 
                  TRIM(SUBSTRING_INDEX(enterprise_full_name, '(', 1))
                ELSE 
                  enterprise_full_name
              END
              FROM invested_enterprises 
              WHERE ${IE_NEWS_APP_FILTER_SQL} AND  exit_status NOT IN ('完全退出', '已上市', '不再观察')
              AND F_DeleteMark = 0
              ${entityTypeSubqueryFilter}
            )
            OR
            -- 支持通过enterprise_abbreviation字段匹配（匹配project_abbreviation）
            nd.enterprise_abbreviation IN (
              SELECT project_abbreviation 
              FROM invested_enterprises 
              WHERE ${IE_NEWS_APP_FILTER_SQL} AND  exit_status NOT IN ('完全退出', '已上市', '不再观察')
              AND F_DeleteMark = 0
              AND project_abbreviation IS NOT NULL
              AND project_abbreviation != ''
              ${entityTypeSubqueryFilter}
            )
            -- 兼容旧数据：如果enterprise_full_name中仍存在"简称【全称】"格式，提取全称部分进行匹配
            OR
            (CASE 
              WHEN nd.enterprise_full_name LIKE '%【%】%' THEN 
                TRIM(SUBSTRING_INDEX(SUBSTRING_INDEX(nd.enterprise_full_name, '【', -1), '】', 1))
              ELSE 
                NULL
            END) IN (
              SELECT enterprise_full_name 
              FROM invested_enterprises 
              WHERE ${IE_NEWS_APP_FILTER_SQL} AND  exit_status NOT IN ('完全退出', '已上市', '不再观察')
              AND F_DeleteMark = 0
              ${entityTypeSubqueryFilter}
            )
            -- 兼容旧数据：如果数据库中的enterprise_full_name仍存在"简称【全称】"格式，提取全称部分与新闻中的企业全称匹配
            OR
            nd.enterprise_full_name IN (
              SELECT CASE 
                WHEN enterprise_full_name LIKE '%【%】%' THEN 
                  TRIM(SUBSTRING_INDEX(SUBSTRING_INDEX(enterprise_full_name, '【', -1), '】', 1))
                ELSE 
                  enterprise_full_name
              END
              FROM invested_enterprises 
              WHERE ${IE_NEWS_APP_FILTER_SQL} AND  exit_status NOT IN ('完全退出', '已上市', '不再观察')
              AND F_DeleteMark = 0
              ${entityTypeSubqueryFilter}
            )
          ))
       )
       AND nd.F_CreatorTime >= ? 
       AND nd.F_CreatorTime < ?
       AND ${SHANGHAI_INTL_PUBLIC_TIME_EMAIL_SQL}
      AND nd.F_DeleteMark = 0
       ${entityTypeCondition}
       ORDER BY nd.enterprise_full_name, nd.public_time DESC`,
      [...uniqueAccountIds, from, to, getLitigationEmailMinPublicYmd()]
    );

    // 专项并入司法诉讼（案号存在 wechat_account，主查询易漏）
    newsList = await mergeShanghaiLitigationIntoNewsList(newsList, { userId: null });
    
    // 调试：立即检查查询结果是否包含fund和sub_fund字段
    console.log(`[邮件发送] ========== 查询结果检查 ==========`);
    {
      const litigationHitAdmin = (newsList || []).filter(
        (n) => isShanghaiIntlApiType(n.APItype) && isShanghaiIntlLitigationAccount(n.account_name)
      );
      console.log(`[邮件发送] 管理员：司法诉讼类命中 ${litigationHitAdmin.length} 条（时间窗内+企业匹配后）`);
      if (litigationHitAdmin.length > 0) {
        console.log(
          `[邮件发送] 管理员：诉讼类示例:`,
          litigationHitAdmin.slice(0, 5).map((n) => ({
            id: n.id,
            account_name: n.account_name,
            public_time: n.public_time,
            enterprise: n.enterprise_full_name,
            wechat_account: n.wechat_account
          }))
        );
      } else {
        // 诊断：今天是否有诉讼入库但未进候选，并逐条打印未命中原因
        try {
          const litRows = await db.query(
            `SELECT nd.F_Id AS id, nd.account_name, nd.APItype, nd.enterprise_full_name, nd.enterprise_abbreviation,
                    nd.entity_type, nd.public_time, nd.wechat_account, nd.title, nd.F_CreatorTime,
                    nd.summary, nd.news_abstract, nd.content
             FROM news_detail nd
             WHERE nd.APItype IN ('上海国际', '上海国际集团')
             AND nd.account_name IN (${SHANGHAI_INTL_LITIGATION_ACCOUNT_SQL_IN})
             AND nd.F_CreatorTime >= ? AND nd.F_CreatorTime < ?
             AND nd.F_DeleteMark = 0`,
            [from, to]
          );
          console.log(
            `[邮件发送] 管理员：今日入库司法诉讼总数=${litRows.length}（若>0但命中=0，见下方逐条诊断）`
          );
          for (const row of litRows) {
            const name = (row.enterprise_full_name || '').trim();
            const abbr = (row.enterprise_abbreviation || '').trim();
            const ieByName = name
              ? await db.query(
                  `SELECT F_Id, enterprise_full_name, entity_type, exit_status, data_app_id, data_app_name, F_DeleteMark
                   FROM invested_enterprises
                   WHERE F_DeleteMark = 0
                   AND (
                     enterprise_full_name = ?
                     OR TRIM(enterprise_full_name) = ?
                     OR project_abbreviation = ?
                   )
                   LIMIT 5`,
                  [name, name, abbr || name]
                )
              : [];
            const ieNewsApp = name
              ? await db.query(
                  `SELECT F_Id, enterprise_full_name, entity_type, exit_status
                   FROM invested_enterprises
                   WHERE ${IE_NEWS_APP_FILTER_SQL}
                   AND exit_status NOT IN ('完全退出', '已上市', '不再观察')
                   AND F_DeleteMark = 0
                   AND (
                     enterprise_full_name = ?
                     OR TRIM(enterprise_full_name) = ?
                     OR project_abbreviation = ?
                   )
                   ${entityTypeSubqueryFilter || ''}
                   LIMIT 5`,
                  [name, name, abbr || name]
                )
              : [];
            const publicOk = passShanghaiInternationalTimeWindow({
              ...row,
              APItype: row.APItype === '上海国际集团' ? '上海国际' : row.APItype
            });
            // 兼容：邮件窗口函数只认 APItype=上海国际；集团同义也测一遍
            const publicOkRaw = passShanghaiInternationalTimeWindow(row);
            console.log(`[邮件发送] 管理员：诉讼未进候选诊断 id=${row.id}`, {
              account_name: row.account_name,
              APItype: row.APItype,
              enterprise_full_name: row.enterprise_full_name,
              enterprise_abbreviation: row.enterprise_abbreviation,
              entity_type: row.entity_type,
              public_time: row.public_time,
              wechat_account: row.wechat_account,
              public_time_window_ok: publicOk || publicOkRaw,
              litigation_min_ymd: getLitigationEmailMinPublicYmd(),
              ie_any_match: ieByName.length,
              ie_any_sample: ieByName.slice(0, 2),
              ie_email_filter_match: ieNewsApp.length,
              ie_email_sample: ieNewsApp.slice(0, 2),
              has_summary_or_abstract: !!(
                (row.summary && String(row.summary).trim()) ||
                (row.news_abstract && String(row.news_abstract).trim())
              )
            });
          }
        } catch (e) {
          console.warn(`[邮件发送] 管理员：诉讼诊断查询失败:`, e.message);
        }
      }
    }
    if (newsList.length > 0) {
      const firstNews = newsList[0];
      console.log(`[邮件发送] 查询到的第一条新闻ID: ${firstNews.id}`);
      console.log(`[邮件发送] 查询到的第一条新闻字段:`, Object.keys(firstNews).join(', '));
      console.log(`[邮件发送] 查询到的第一条新闻包含fund字段: ${'fund' in firstNews}, 包含sub_fund字段: ${'sub_fund' in firstNews}`);
      
      // 直接查询数据库验证
      const testQuery = await db.query(
        `SELECT F_Id, fund, sub_fund FROM news_detail WHERE F_Id = ?`,
        [firstNews.id]
      );
      if (testQuery.length > 0) {
        console.log(`[邮件发送] 数据库直接查询验证，ID=${firstNews.id}, fund="${testQuery[0].fund || '(NULL)'}", sub_fund="${testQuery[0].sub_fund || '(NULL)'}"`);
      }
      
      if ('fund' in firstNews) {
        console.log(`[邮件发送] 查询结果中第一条新闻的fund值: "${firstNews.fund || '(NULL)'}"`);
      }
      if ('sub_fund' in firstNews) {
        console.log(`[邮件发送] 查询结果中第一条新闻的sub_fund值: "${firstNews.sub_fund || '(NULL)'}"`);
      }
      
      // 如果查询结果中没有fund和sub_fund字段，手动补充
      if (!('fund' in firstNews)) {
        console.log(`[邮件发送] ⚠️ 查询结果中缺少fund和sub_fund字段，手动补充...`);
        const newsIds = newsList.map(n => n.id);
        const placeholders = newsIds.map(() => '?').join(',');
        const fundData = await db.query(
          `SELECT F_Id, fund, sub_fund FROM news_detail WHERE F_Id IN (${placeholders})`,
          newsIds
        );
        
        const fundMap = {};
        fundData.forEach(item => {
          fundMap[item.F_Id ?? item.id] = {
            fund: item.fund || null,
            sub_fund: item.sub_fund || null
          };
        });
        
        newsList.forEach(news => {
          if (fundMap[news.id]) {
            news.fund = fundMap[news.id].fund;
            news.sub_fund = fundMap[news.id].sub_fund;
          } else {
            news.fund = null;
            news.sub_fund = null;
          }
        });
        
        console.log(`[邮件发送] ✓ 已手动补充fund和sub_fund字段，共 ${newsList.length} 条新闻`);
        
        // 验证补充后的结果
        const firstAfter = newsList[0];
        console.log(`[邮件发送] 补充后第一条新闻包含fund字段: ${'fund' in firstAfter}, 包含sub_fund字段: ${'sub_fund' in firstAfter}`);
        if ('fund' in firstAfter) {
          console.log(`[邮件发送] 补充后第一条新闻的fund值: "${firstAfter.fund || '(NULL)'}"`);
        }
        if ('sub_fund' in firstAfter) {
          console.log(`[邮件发送] 补充后第一条新闻的sub_fund值: "${firstAfter.sub_fund || '(NULL)'}"`);
        }
      }
    }
    console.log(`[邮件发送] ========== 查询结果检查结束 ==========`);
    
    // 特别查询量子位公众号的新闻（用于调试）
    if (quantumBitAccountId) {
      const quantumBitTestQuery = await db.query(
        `SELECT COUNT(*) as count 
         FROM news_detail 
         WHERE wechat_account = ?
         AND F_CreatorTime >= ? 
         AND F_CreatorTime < ?
         AND F_DeleteMark = 0`,
        [quantumBitAccountId, from, to]
      );
      const quantumBitCount = quantumBitTestQuery[0]?.count || 0;
      console.log(`[邮件发送] 时间范围内量子位公众号(${quantumBitAccountId})的新闻总数（基于创建时间）: ${quantumBitCount}`);
      
      if (quantumBitCount > 0) {
        const quantumBitNewsSample = await db.query(
          `SELECT F_Id, title, enterprise_full_name, account_name, wechat_account, 
                  news_abstract, summary, content, public_time, APItype
           FROM news_detail 
           WHERE wechat_account = ?
           AND F_CreatorTime >= ? 
           AND F_CreatorTime < ?
           AND F_DeleteMark = 0
           ORDER BY public_time DESC
           LIMIT 5`,
          [quantumBitAccountId, from, to]
        );
        console.log(`[邮件发送] 量子位公众号新闻示例（前5条）:`, quantumBitNewsSample.map(n => ({
          id: n.id,
          title: n.title?.substring(0, 50),
          enterprise_full_name: n.enterprise_full_name || '(NULL)',
          public_time: n.public_time,
          APItype: n.APItype || '(NULL)',
          hasAbstract: !!(n.news_abstract && n.news_abstract.trim()),
          hasSummary: !!(n.summary && n.summary.trim()),
          hasContent: !!(n.content && n.content.trim())
        })));
        
        // 特别检查目标新闻ID
        const targetNewsId = '2026010409510500005';
        const targetNewsInDB = quantumBitNewsSample.find(n => n.id === targetNewsId);
        if (targetNewsInDB) {
          console.log(`[邮件发送] ⚠️⚠️⚠️ 发现目标新闻 ${targetNewsId} 在数据库中：`);
          console.log(`[邮件发送]   企业全称: "${targetNewsInDB.enterprise_full_name || '(NULL)'}"`);
          
          // 检查企业全称是否在被投企业列表中
          if (targetNewsInDB.enterprise_full_name) {
            const enterpriseMatch = await db.query(
              `SELECT enterprise_full_name, exit_status 
               FROM invested_enterprises 
               WHERE ${IE_NEWS_APP_FILTER_SQL} AND  enterprise_full_name = ?
               AND exit_status NOT IN ('完全退出', '已上市', '不再观察')
               AND F_DeleteMark = 0
               LIMIT 1`,
              [targetNewsInDB.enterprise_full_name]
            );
            if (enterpriseMatch.length > 0) {
              console.log(`[邮件发送]   ✓ 企业全称在被投企业列表中: ${enterpriseMatch[0].enterprise_full_name}, 退出状态: ${enterpriseMatch[0].exit_status}`);
            } else {
              console.log(`[邮件发送]   ⚠️ 企业全称不在被投企业列表中，或退出状态不符合条件`);
              // 尝试模糊匹配（去掉括号内容）
              const enterpriseNameWithoutBrackets = targetNewsInDB.enterprise_full_name.replace(/\([^)]*\)/g, '').trim();
              if (enterpriseNameWithoutBrackets !== targetNewsInDB.enterprise_full_name) {
                const enterpriseMatch2 = await db.query(
                  `SELECT enterprise_full_name, exit_status 
                   FROM invested_enterprises 
                   WHERE ${IE_NEWS_APP_FILTER_SQL} AND  enterprise_full_name = ?
                   AND exit_status NOT IN ('完全退出', '已上市', '不再观察')
                   AND F_DeleteMark = 0
                   LIMIT 1`,
                  [enterpriseNameWithoutBrackets]
                );
                if (enterpriseMatch2.length > 0) {
                  console.log(`[邮件发送]   ⚠️ 去掉括号后匹配到: ${enterpriseMatch2[0].enterprise_full_name}, 退出状态: ${enterpriseMatch2[0].exit_status}`);
                  console.log(`[邮件发送]   ⚠️ 问题：新闻中的企业全称 "${targetNewsInDB.enterprise_full_name}" 与数据库中的 "${enterpriseMatch2[0].enterprise_full_name}" 不完全匹配`);
                }
              }
            }
          }
        } else {
          console.log(`[邮件发送] ⚠️ 目标新闻 ${targetNewsId} 不在量子位公众号的新闻示例中`);
        }
      }
    }
    
    console.log(`[邮件发送] 管理员：查询到 ${newsList.length} 条新闻（时间范围：${from} 到 ${to}，公众号数量：${uniqueAccountIds.length}）`);
    
    // 如果查询结果中没有fund和sub_fund字段，手动补充这些字段
    if (newsList.length > 0 && !('fund' in newsList[0])) {
      console.log(`[邮件发送] ⚠️ 查询结果中缺少fund和sub_fund字段，手动补充...`);
      const newsIds = newsList.map(n => n.id);
      const placeholders = newsIds.map(() => '?').join(',');
      const fundData = await db.query(
        `SELECT F_Id, fund, sub_fund FROM news_detail WHERE F_Id IN (${placeholders})`,
        newsIds
      );
      
      // 创建映射表
      const fundMap = {};
      fundData.forEach(item => {
        fundMap[item.F_Id ?? item.id] = {
          fund: item.fund || null,
          sub_fund: item.sub_fund || null
        };
      });
      
      // 补充字段
      newsList.forEach(news => {
        if (fundMap[news.id]) {
          news.fund = fundMap[news.id].fund;
          news.sub_fund = fundMap[news.id].sub_fund;
        } else {
          news.fund = null;
          news.sub_fund = null;
        }
      });
      
      console.log(`[邮件发送] ✓ 已手动补充fund和sub_fund字段，共 ${newsList.length} 条新闻`);
    }
    
    // 调试：检查查询结果是否包含fund和sub_fund字段
    if (newsList.length > 0) {
      const firstNews = newsList[0];
      console.log(`[邮件发送] 调试：第一条新闻的字段:`, Object.keys(firstNews).join(', '));
      console.log(`[邮件发送] 调试：第一条新闻包含fund字段: ${'fund' in firstNews}, 包含sub_fund字段: ${'sub_fund' in firstNews}`);
      
      // 直接测试查询这条新闻的fund和sub_fund
      if (firstNews.id) {
        const testQuery = await db.query(
          `SELECT F_Id, fund, sub_fund FROM news_detail WHERE F_Id = ?`,
          [firstNews.id]
        );
        if (testQuery.length > 0) {
          console.log(`[邮件发送] 调试：直接查询数据库，ID=${firstNews.id}, fund="${testQuery[0].fund || '(NULL)'}", sub_fund="${testQuery[0].sub_fund || '(NULL)'}"`);
        }
      }
      
      if ('fund' in firstNews) {
        console.log(`[邮件发送] 调试：第一条新闻的fund值: "${firstNews.fund || '(NULL)'}"`);
      }
      if ('sub_fund' in firstNews) {
        console.log(`[邮件发送] 调试：第一条新闻的sub_fund值: "${firstNews.sub_fund || '(NULL)'}"`);
      }
    }
    
    // 测试查询：直接查询数据库中的 entity_type 值（用于调试）
    if (newsList.length > 0) {
      const testNewsIds = newsList.slice(0, 5).map(n => n.id);
      const placeholders = testNewsIds.map(() => '?').join(',');
      const testQuery = await db.query(
        `SELECT F_Id, entity_type, enterprise_full_name 
         FROM news_detail 
         WHERE F_Id IN (${placeholders})`,
        testNewsIds
      );
      console.log(`[邮件发送] ========== 直接查询数据库测试 ==========`);
      testQuery.forEach(n => {
        console.log(`[邮件发送] 数据库直接查询: ID=${n.id}, entity_type="${n.entity_type || '(NULL)'}" (类型: ${typeof n.entity_type}), enterprise="${n.enterprise_full_name?.substring(0, 30)}"`);
      });
      console.log(`[邮件发送] ========== 直接查询数据库测试结束 ==========`);
    }
    
    // 检查查询结果中的 entity_type 分布（用于调试）
    if (newsList.length > 0) {
      const entityTypeStats = {};
      newsList.forEach(n => {
        const et = n.entity_type || '(NULL)';
        entityTypeStats[et] = (entityTypeStats[et] || 0) + 1;
      });
      console.log(`[邮件发送] 查询结果中的 entity_type 分布:`, JSON.stringify(entityTypeStats, null, 2));
      
      // 显示前5条新闻的 entity_type 信息
      newsList.slice(0, 5).forEach((n, index) => {
        console.log(`[邮件发送] 查询结果新闻 ${index + 1}: ID=${n.id}, entity_type="${n.entity_type || '(NULL)'}" (类型: ${typeof n.entity_type}), enterprise="${n.enterprise_full_name?.substring(0, 30)}"`);
      });
    }
    
    // 统计企查查新闻数量
    const qichachaNews = newsList.filter(n => n.APItype === '企查查' || n.APItype === 'qichacha');
    console.log(`[邮件发送] 管理员：查询到的企查查新闻数量：${qichachaNews.length}`);
    if (qichachaNews.length > 0) {
      console.log(`[邮件发送] 管理员：企查查新闻示例（前5条）：`, qichachaNews.slice(0, 5).map(n => ({
        id: n.id,
        title: n.title?.substring(0, 50),
        enterprise_full_name: n.enterprise_full_name || '(NULL)',
        entity_type: n.entity_type || '(NULL)',
        news_category: n.news_category || '(NULL)',
        APItype: n.APItype || '(NULL)',
        wechat_account: n.wechat_account || '(NULL)'
      })));
    } else {
      // 如果没有查询到企查查新闻，检查时间范围内是否有企查查新闻
      const qichachaCountQuery = await db.query(
        `SELECT COUNT(*) as count 
         FROM news_detail 
         WHERE (APItype = '企查查' OR APItype = 'qichacha')
         AND F_CreatorTime >= ? 
         AND F_CreatorTime < ?
         AND F_DeleteMark = 0`,
        [from, to]
      );
      const qichachaCount = qichachaCountQuery[0]?.count || 0;
      console.log(`[邮件发送] ⚠️ 时间范围内企查查新闻总数：${qichachaCount}，但查询结果中为0条`);
      
      if (qichachaCount > 0) {
        // 查询一些企查查新闻示例，检查企业全称和entity_type
        const qichachaSample = await db.query(
          `SELECT F_Id, title, enterprise_full_name, entity_type, news_category, APItype, wechat_account
           FROM news_detail 
           WHERE (APItype = '企查查' OR APItype = 'qichacha')
           AND F_CreatorTime >= ? 
           AND F_CreatorTime < ?
           AND F_DeleteMark = 0
           LIMIT 10`,
          [from, to]
        );
        console.log(`[邮件发送] ⚠️ 企查查新闻示例（前10条）：`, qichachaSample.map(n => ({
          id: n.id,
          title: n.title?.substring(0, 50),
          enterprise_full_name: n.enterprise_full_name || '(NULL)',
          entity_type: n.entity_type || '(NULL)',
          news_category: n.news_category || '(NULL)',
          wechat_account: n.wechat_account || '(NULL)'
        })));
      }
    }
    
    if (newsList.length > 0) {
      console.log(`[邮件发送] 管理员：查询到的新闻示例（前3条）：`, newsList.slice(0, 3).map(n => ({
        id: n.id,
        title: n.title,
        enterprise_full_name: n.enterprise_full_name,
        public_time: n.public_time,
        wechat_account: n.wechat_account,
        account_name: n.account_name,
        APItype: n.APItype,
        entity_type: n.entity_type || '(NULL)',
        hasAbstract: !!(n.news_abstract && n.news_abstract.trim()),
        hasSummary: !!(n.summary && n.summary.trim()),
        hasContent: !!(n.content && n.content.trim())
      })));
      
      // 特别检查量子位公众号的新闻
      const quantumBitNews = newsList.filter(n => 
        (n.account_name && n.account_name.includes('量子位')) || 
        (n.wechat_account && n.wechat_account.includes('gh_114e76fd6e5d'))
      );
      if (quantumBitNews.length > 0) {
        console.log(`[邮件发送] ⚠️ 发现 ${quantumBitNews.length} 条量子位公众号的新闻，详细检查：`);
        quantumBitNews.forEach(n => {
          console.log(`[邮件发送]   新闻ID: ${n.id}`);
          console.log(`[邮件发送]   标题: ${n.title?.substring(0, 50)}`);
          console.log(`[邮件发送]   企业全称: ${n.enterprise_full_name || '(NULL)'}`);
          console.log(`[邮件发送]   公众号ID: ${n.wechat_account || '(NULL)'}`);
          console.log(`[邮件发送]   公众号名称: ${n.account_name || '(NULL)'}`);
          console.log(`[邮件发送]   APItype: ${n.APItype || '(NULL)'}`);
          console.log(`[邮件发送]   发布时间: ${n.public_time || '(NULL)'}`);
          console.log(`[邮件发送]   有摘要(news_abstract): ${!!(n.news_abstract && n.news_abstract.trim())}`);
          console.log(`[邮件发送]   有摘要(summary): ${!!(n.summary && n.summary.trim())}`);
          console.log(`[邮件发送]   有正文(content): ${!!(n.content && n.content.trim())}`);
          console.log(`[邮件发送]   摘要预览(news_abstract): ${n.news_abstract ? n.news_abstract.substring(0, 100) : '(NULL)'}`);
          console.log(`[邮件发送]   摘要预览(summary): ${n.summary ? n.summary.substring(0, 100) : '(NULL)'}`);
        });
      }
    }
  } else {
    // 普通用户只能看到自己创建的被投企业相关的新闻，以及自己创建的额外公众号数据
    console.log(`[邮件发送] ========== 普通用户查询逻辑 ==========`);
    
    // 根据收件配置的企业类型添加过滤条件（支持多选）
    let entityTypeFilter = '';
    if (recipientConfig && recipientConfig.entity_type) {
      // 解析entity_type（可能是JSON字符串、数组或单个值）
      let entityTypes = recipientConfig.entity_type;
      if (typeof entityTypes === 'string') {
        try {
          entityTypes = JSON.parse(entityTypes);
        } catch (e) {
          // 如果不是JSON，可能是单个值，转换为数组
          entityTypes = [entityTypes];
        }
      }
      if (!Array.isArray(entityTypes)) {
        entityTypes = [entityTypes];
      }
      
      if (entityTypes.length > 0) {
        // 构建多选过滤条件
        const conditions = [];
        entityTypes.forEach(type => {
          if (type === '被投企业') {
            conditions.push(`(entity_type = '被投企业' OR entity_type IS NULL)`);
          } else if (type === '基金' || type === '基金相关主体') {
            conditions.push(`(entity_type = '基金' OR entity_type = '基金相关主体')`);
          } else if (type === '子基金') {
            conditions.push(`entity_type = '子基金'`);
          } else if (type === '子基金管理人') {
            conditions.push(`entity_type = '子基金管理人'`);
          } else if (type === '子基金GP') {
            conditions.push(`entity_type = '子基金GP'`);
          }
        });
        if (conditions.length > 0) {
          entityTypeFilter = `AND (${conditions.join(' OR ')})`;
        }
        console.log(`[邮件发送] 普通用户：根据企业类型过滤被投企业 - ${entityTypes.join(', ')}`);
      }
    }
    
    // 1. 查询用户创建的被投企业的微信公众号ID
    const wechatAccounts = await db.query(
      `SELECT DISTINCT wechat_official_account_id 
       FROM invested_enterprises 
       WHERE ${IE_NEWS_APP_FILTER_SQL} AND  F_CreatorUserId = ? 
       AND wechat_official_account_id IS NOT NULL 
       AND wechat_official_account_id != ''
       AND exit_status NOT IN ('完全退出', '已上市', '不再观察')
       AND F_DeleteMark = 0
       ${entityTypeFilter}`,
      [userId]
    );

    const userEnterpriseCountRows = await db.query(
      `SELECT COUNT(*) AS cnt
       FROM invested_enterprises
       WHERE ${IE_NEWS_APP_FILTER_SQL} AND F_CreatorUserId = ?
       AND exit_status NOT IN ('完全退出', '已上市', '不再观察')
       AND F_DeleteMark = 0
       ${entityTypeFilter}`,
      [userId]
    );
    const userInvestedEnterpriseCount = Number(userEnterpriseCountRows[0]?.cnt || 0);
    
    // 2. 查询用户创建的额外公众号ID
    const userAdditionalAccounts = await db.query(
      `SELECT DISTINCT wechat_account_id 
       FROM additional_wechat_accounts 
       WHERE F_CreatorUserId = ? 
       AND send_email = 1 
       AND wechat_account_id IS NOT NULL 
       AND wechat_account_id != ''
       AND F_DeleteMark = 0`,
      [userId]
    );
    
    console.log(`[邮件发送] 用户创建的被投企业公众号数: ${wechatAccounts.length}`);
    console.log(`[邮件发送] 用户创建的被投企业数（含无公众号）: ${userInvestedEnterpriseCount}`);
    console.log(`[邮件发送] 用户创建的额外公众号数: ${userAdditionalAccounts.length}`);
    
    // 拆分逗号分隔的公众号ID
    const accountIds = [];
    wechatAccounts.forEach(item => {
      const ids = splitAccountIds(item.wechat_official_account_id);
      accountIds.push(...ids);
    });
    userAdditionalAccounts.forEach(item => {
      accountIds.push(item.wechat_account_id);
    });
    
    // 去重公众号ID
    const uniqueAccountIds = [...new Set(accountIds)];
    
    // 无公众号时仍可能有司法诉讼（靠企业全称）；两者都没有才返回空
    if (uniqueAccountIds.length === 0 && userInvestedEnterpriseCount === 0) {
      console.log(`[邮件发送] 用户没有创建任何被投企业或额外公众号`);
      return [];
    }
    
    const placeholders = uniqueAccountIds.length > 0
      ? uniqueAccountIds.map(() => '?').join(',')
      : null;
    console.log(`[邮件发送] 用户查询的公众号总数: ${uniqueAccountIds.length}`);

    // 企业类型过滤：用于企业全称子查询（entityTypeFilter 已是 AND ... 形式）
    const nameMatch = buildInvestedEnterpriseNameMatchSql({
      userId,
      entityTypeSubqueryFilter: entityTypeFilter,
      tableAlias: 'nd'
    });
    const wechatMatchSql = uniqueAccountIds.length > 0
      ? `nd.wechat_account IN (${placeholders}) OR`
      : '';
    
    // 查询：
    // 1. 通过公众号ID匹配（新榜/额外公众号）
    // 2. 通过企业全称匹配（上海国际司法诉讼 wechat_account=案号，必须走这条）
    newsList = await db.query(
      `SELECT nd.F_Id AS id, nd.title, nd.enterprise_full_name, nd.enterprise_abbreviation, nd.news_sentiment, nd.keywords, 
              nd.news_abstract, nd.summary, nd.content, nd.public_time, nd.account_name, nd.wechat_account, nd.source_url, nd.F_CreatorTime,
              nd.APItype, nd.news_category, nd.entity_type, 
              nd.fund, nd.sub_fund
       FROM news_detail nd
       LEFT JOIN invested_enterprises ie ON (
         nd.enterprise_full_name = ie.enterprise_full_name 
         OR (CASE 
           WHEN nd.enterprise_full_name LIKE '%(%' THEN 
             TRIM(SUBSTRING_INDEX(nd.enterprise_full_name, '(', 1))
           ELSE 
             nd.enterprise_full_name
         END) = ie.enterprise_full_name
         OR nd.enterprise_full_name = (CASE 
           WHEN ie.enterprise_full_name LIKE '%(%' THEN 
             TRIM(SUBSTRING_INDEX(ie.enterprise_full_name, '(', 1))
           ELSE 
             ie.enterprise_full_name
         END)
       ) AND ie.F_DeleteMark = 0 AND ${IE_NEWS_APP_FILTER_SQL_IE}
       WHERE (
         ${wechatMatchSql}
         ${nameMatch.sql}
       )
       AND nd.F_CreatorTime >= ? 
       AND nd.F_CreatorTime < ?
       AND ${SHANGHAI_INTL_PUBLIC_TIME_EMAIL_SQL}
       AND nd.F_DeleteMark = 0
       ORDER BY 
         CASE WHEN nd.enterprise_full_name IS NOT NULL AND nd.enterprise_full_name != '' THEN 0 ELSE 1 END,
         COALESCE(nd.enterprise_full_name, nd.account_name, ''),
         nd.public_time DESC`,
      [...uniqueAccountIds, ...nameMatch.params, from, to, getLitigationEmailMinPublicYmd()]
    );
    
    console.log(`[邮件发送] 普通用户：查询到 ${newsList.length} 条新闻`);
    newsList = await mergeShanghaiLitigationIntoNewsList(newsList, { userId });
    const litigationHit = (newsList || []).filter(
      (n) => isShanghaiIntlApiType(n.APItype) && isShanghaiIntlLitigationAccount(n.account_name)
    );
    console.log(`[邮件发送] 普通用户：其中司法诉讼类 ${litigationHit.length} 条`);
    if (litigationHit.length > 0) {
      console.log(
        `[邮件发送] 普通用户：诉讼类示例:`,
        litigationHit.slice(0, 5).map((n) => ({
          id: n.id,
          account_name: n.account_name,
          public_time: n.public_time,
          enterprise: n.enterprise_full_name,
          wechat_account: n.wechat_account
        }))
      );
    }
    
    // 如果查询结果中没有fund和sub_fund字段，手动补充这些字段
    if (newsList.length > 0 && !('fund' in newsList[0])) {
      console.log(`[邮件发送] ⚠️ 普通用户查询结果中缺少fund和sub_fund字段，手动补充...`);
      const newsIds = newsList.map(n => n.id);
      const placeholders = newsIds.map(() => '?').join(',');
      const fundData = await db.query(
        `SELECT F_Id, fund, sub_fund FROM news_detail WHERE F_Id IN (${placeholders})`,
        newsIds
      );
      
      // 创建映射表
      const fundMap = {};
      fundData.forEach(item => {
        fundMap[item.F_Id ?? item.id] = {
          fund: item.fund || null,
          sub_fund: item.sub_fund || null
        };
      });
      
      // 补充字段
      newsList.forEach(news => {
        if (fundMap[news.id]) {
          news.fund = fundMap[news.id].fund;
          news.sub_fund = fundMap[news.id].sub_fund;
        } else {
          news.fund = null;
          news.sub_fund = null;
        }
      });
      
      console.log(`[邮件发送] ✓ 普通用户已手动补充fund和sub_fund字段，共 ${newsList.length} 条新闻`);
    }
    
    // 检查查询结果中的 entity_type 分布（用于调试）
    if (newsList.length > 0) {
      const entityTypeStats = {};
      newsList.forEach(n => {
        const et = n.entity_type || '(NULL)';
        entityTypeStats[et] = (entityTypeStats[et] || 0) + 1;
      });
      console.log(`[邮件发送] 普通用户查询结果中的 entity_type 分布:`, JSON.stringify(entityTypeStats, null, 2));
      
      // 显示前5条新闻的 entity_type 信息
      newsList.slice(0, 5).forEach((n, index) => {
        console.log(`[邮件发送] 普通用户查询结果新闻 ${index + 1}: ID=${n.id}, entity_type="${n.entity_type || '(NULL)'}", enterprise="${n.enterprise_full_name?.substring(0, 30)}"`);
      });
    }
  }
  
  console.log(`[邮件发送] ========== 开始过滤新闻 ==========`);
  console.log(`[邮件发送] 初始查询结果：${newsList.length} 条新闻`);
  
  // 预先获取所有额外公众号的ID列表（用于后续过滤判断）
  let additionalAccountIdsSet = new Set();
  try {
    const additionalAccounts = await db.query(
      `SELECT DISTINCT wechat_account_id 
       FROM additional_wechat_accounts 
       WHERE send_email = 1 
       AND wechat_account_id IS NOT NULL 
       AND wechat_account_id != ''
       AND F_DeleteMark = 0`
    );
    additionalAccounts.forEach(acc => {
      if (acc.wechat_account_id) {
        additionalAccountIdsSet.add(acc.wechat_account_id);
      }
    });
    console.log(`[邮件发送] 预先获取可发信额外公众号ID列表，共 ${additionalAccountIdsSet.size} 个`);
  } catch (err) {
    console.warn(`[邮件发送] 获取额外公众号列表失败: ${err.message}`);
  }

  if (recipientConfig && recipientConfig.user_id) {
    newsList = await applyRecipientAdditionalAccountTagFilter(newsList, recipientConfig);
  }

  // 未选择企业类型（entity_type 为 NULL / 空 / 显式 []）：不发送被投企业等「企业端」新闻，仅保留 additional_wechat_accounts 体系内来源（与收件表单说明一致）
  if (recipientConfig) {
    let entityTypesRaw = recipientConfig.entity_type;
    if (typeof entityTypesRaw === 'string') {
      try {
        entityTypesRaw = JSON.parse(entityTypesRaw);
      } catch (e) {
        entityTypesRaw = entityTypesRaw ? [entityTypesRaw] : [];
      }
    }
    if (entityTypesRaw === null || entityTypesRaw === undefined || entityTypesRaw === '') {
      entityTypesRaw = [];
    }
    if (!Array.isArray(entityTypesRaw)) {
      entityTypesRaw = entityTypesRaw ? [entityTypesRaw] : [];
    }
    const entityTypes = entityTypesRaw.map((x) => String(x || '').trim()).filter(Boolean);
    if (entityTypes.length === 0 && newsList.length > 0) {
      const beforeCount = newsList.length;
      newsList = newsList.filter((n) => n.wechat_account && additionalAccountIdsSet.has(n.wechat_account));
      console.log(`[邮件发送] 收件配置未选择企业类型，仅保留第三方公众号来源新闻：${beforeCount} -> ${newsList.length}`);
    }
  }
  
  if (newsList.length > 0) {
    console.log(`[邮件发送] 初始新闻详情（前5条）：`, newsList.slice(0, 5).map(n => ({
      id: n.id,
      title: n.title?.substring(0, 30),
      APItype: n.APItype || '(NULL)',
      news_category: n.news_category || '(NULL)',
      enterprise_full_name: n.enterprise_full_name || '(NULL)',
      account_name: n.account_name || '(NULL)',
      wechat_account: n.wechat_account || '(NULL)',
      hasAbstract: !!(n.news_abstract && n.news_abstract.trim()),
      hasSummary: !!(n.summary && n.summary.trim()),
      hasContent: !!(n.content && n.content.trim())
    })));
    
    // 特别检查量子位公众号的新闻
    const quantumBitNews = newsList.filter(n => 
      (n.account_name && n.account_name.includes('量子位')) || 
      (n.wechat_account && n.wechat_account.includes('gh_114e76fd6e5d'))
    );
    if (quantumBitNews.length > 0) {
      console.log(`[邮件发送] ⚠️ 初始查询中包含 ${quantumBitNews.length} 条量子位公众号的新闻`);
    }
  }
  
  // 根据企业类型进行二次过滤（如果配置了entity_type，支持多选）
  if (recipientConfig && recipientConfig.entity_type && newsList.length > 0) {
    // 解析entity_type（可能是JSON字符串、数组或单个值）
    let entityTypes = recipientConfig.entity_type;
    if (typeof entityTypes === 'string') {
      try {
        entityTypes = JSON.parse(entityTypes);
      } catch (e) {
        // 如果不是JSON，可能是单个值，转换为数组
        entityTypes = [entityTypes];
      }
    }
    if (!Array.isArray(entityTypes)) {
      entityTypes = [entityTypes];
    }
    
    if (entityTypes.length > 0) {
      const beforeFilterCount = newsList.length;
      
      // 需要获取每个新闻对应的企业类型，通过企业全称匹配
      const enterpriseNames = [...new Set(newsList
        .map(n => n.enterprise_full_name)
        .filter(name => name && name.trim() !== ''))];
      
      if (enterpriseNames.length > 0) {
        const placeholders = enterpriseNames.map(() => '?').join(',');
        const enterpriseTypes = await db.query(
          `SELECT DISTINCT enterprise_full_name, entity_type 
           FROM invested_enterprises 
           WHERE ${IE_NEWS_APP_FILTER_SQL} AND  enterprise_full_name IN (${placeholders}) 
           AND F_DeleteMark = 0`,
          enterpriseNames
        );
        
        // 创建企业名称到类型的映射（支持模糊匹配）
        const enterpriseTypeMap = new Map();
        enterpriseTypes.forEach(e => {
          enterpriseTypeMap.set(e.enterprise_full_name, e.entity_type);
          // 也支持去掉括号后的匹配
          if (e.enterprise_full_name.includes('(')) {
            const nameWithoutBrackets = e.enterprise_full_name.split('(')[0].trim();
            enterpriseTypeMap.set(nameWithoutBrackets, e.entity_type);
          }
        });
        
        // 根据多个entity_type过滤新闻
        newsList = newsList.filter(news => {
          // 如果没有企业全称，保留（额外公众号新闻等）
          if (!news.enterprise_full_name || news.enterprise_full_name.trim() === '') {
            return true;
          }
          
          // 获取企业类型
          let newsEntityType = enterpriseTypeMap.get(news.enterprise_full_name);
          if (!newsEntityType && news.enterprise_full_name.includes('(')) {
            const nameWithoutBrackets = news.enterprise_full_name.split('(')[0].trim();
            newsEntityType = enterpriseTypeMap.get(nameWithoutBrackets);
          }
          
          // 如果查询结果中已经有entity_type，优先使用
          if (news.entity_type) {
            newsEntityType = news.entity_type;
          }
          
          // 检查是否匹配任何一个配置的企业类型
          for (const entityType of entityTypes) {
            if (entityType === '被投企业') {
              if (newsEntityType === '被投企业' || !newsEntityType) {
                return true;
              }
            } else if (entityType === '基金' || entityType === '基金相关主体') {
              if (newsEntityType === '基金' || newsEntityType === '基金相关主体') {
                return true;
              }
            } else if (entityType === '子基金') {
              if (newsEntityType === '子基金') {
                return true;
              }
            } else if (entityType === '子基金管理人') {
              if (newsEntityType === '子基金管理人') {
                return true;
              }
            } else if (entityType === '子基金GP') {
              if (newsEntityType === '子基金GP') {
                return true;
              }
            }
          }
          
          // 不匹配任何配置的类型，过滤掉
          return false;
        });
        
        console.log(`[邮件发送] 根据企业类型(${entityTypes.join(', ')})过滤：${beforeFilterCount} -> ${newsList.length} 条新闻`);
      }
    }
  }

  // 如果skipFinalFilter为true，跳过企查查类别过滤和最终过滤，直接返回基本查询结果（用于邮件发送前的AI重新分析）
  if (skipFinalFilter) {
    console.log(`[邮件发送] 跳过企查查类别过滤和最终过滤，返回基本查询结果（用于AI重新分析）`);
    // 确保 newsList 是数组
    if (!Array.isArray(newsList)) {
      console.log(`[邮件发送] ⚠️ newsList 不是数组，类型: ${typeof newsList}, 值: ${newsList}`);
      newsList = [];
    }
    return newsList;
  }
  
  // 过滤新闻：只保留企查查数据源且类别在配置的允许列表中的新闻
  // 注意：此函数会过滤掉类别不在允许列表中的企查查新闻，但会保留所有新榜新闻
  // 如果收件管理配置了自定义类别（qichacha_category_codes），则使用自定义类别；否则使用默认类别
  let categoryCodes = null;
  if (recipientConfig && recipientConfig.qichacha_category_codes) {
    try {
      const parsed = typeof recipientConfig.qichacha_category_codes === 'string'
        ? JSON.parse(recipientConfig.qichacha_category_codes)
        : recipientConfig.qichacha_category_codes;
      if (Array.isArray(parsed) && parsed.length > 0) {
        categoryCodes = parsed;
        console.log(`[邮件发送] 使用收件管理配置的自定义企查查类别，共 ${categoryCodes.length} 个类别`);
      }
    } catch (e) {
      console.warn(`[邮件发送] 解析收件管理配置的企查查类别编码失败: ${e.message}`);
    }
  }
  
  // 确保 newsList 是数组，避免 undefined 错误
  if (!Array.isArray(newsList)) {
    console.log(`[邮件发送] ⚠️ newsList 不是数组，类型: ${typeof newsList}, 值: ${newsList}`);
    newsList = [];
  }
  
  const filteredNewsList = filterNewsByCategory(newsList, categoryCodes);
  
  // 确保 filteredNewsList 是数组
  if (!Array.isArray(filteredNewsList)) {
    console.log(`[邮件发送] ⚠️ filterNewsByCategory 返回的不是数组，类型: ${typeof filteredNewsList}, 值: ${filteredNewsList}`);
    return [];
  }
  
  console.log(`[邮件发送] 企查查类别过滤后：${filteredNewsList.length} 条新闻`);
  if (filteredNewsList.length > 0) {
    console.log(`[邮件发送] 企查查类别过滤后的新闻详情：`, filteredNewsList.slice(0, 5).map(n => ({
      id: n.id,
      title: n.title?.substring(0, 30),
      APItype: n.APItype || '(NULL)',
      news_category: n.news_category || '(NULL)',
      enterprise_full_name: n.enterprise_full_name || '(NULL)',
      account_name: n.account_name || '(NULL)',
      hasAbstract: !!(n.news_abstract && n.news_abstract.trim()),
      hasSummary: !!(n.summary && n.summary.trim()),
      hasContent: !!(n.content && n.content.trim())
    })));
    
    // 检查量子位公众号的新闻是否还在
    const quantumBitAfterCategory = filteredNewsList.filter(n => 
      (n.account_name && n.account_name.includes('量子位')) || 
      (n.wechat_account && n.wechat_account.includes('gh_114e76fd6e5d'))
    );
    if (quantumBitAfterCategory.length > 0) {
      console.log(`[邮件发送] ✓ 企查查类别过滤后，仍有 ${quantumBitAfterCategory.length} 条量子位公众号的新闻`);
    } else {
      const quantumBitBefore = newsList.filter(n => 
        (n.account_name && n.account_name.includes('量子位')) || 
        (n.wechat_account && n.wechat_account.includes('gh_114e76fd6e5d'))
      );
      if (quantumBitBefore.length > 0) {
        console.log(`[邮件发送] ⚠️ 警告：量子位公众号的 ${quantumBitBefore.length} 条新闻在企查查类别过滤中被过滤掉了！`);
        quantumBitBefore.forEach(n => {
          console.log(`[邮件发送]   被过滤的新闻: ID=${n.id}, 标题=${n.title?.substring(0, 50)}, APItype=${n.APItype || '(NULL)'}`);
        });
      }
    }
  }
  if (newsList.length > 0 && filteredNewsList.length === 0) {
    console.log(`[邮件发送] ⚠️ 警告：所有新闻都被类别过滤过滤掉了！`);
    console.log(`[邮件发送] 被过滤掉的新闻详情：`, newsList.slice(0, 5).map(n => ({
      id: n.id,
      title: n.title?.substring(0, 30),
      APItype: n.APItype || '(NULL)',
      news_category: n.news_category || '(NULL)',
      enterprise_full_name: n.enterprise_full_name || '(NULL)',
      filterReason: !n.APItype || (n.APItype !== '企查查' && n.APItype !== 'qichacha') 
        ? '非企查查数据源，应保留' 
        : (!n.news_category || n.news_category.trim() === '' 
          ? '企查查数据源但类别为空' 
          : '企查查数据源但类别不在允许列表中')
    })));
  }
  
  // 过滤新闻：根据数据源类型应用不同的过滤规则
  // 注意：企查查新闻的类别检查已经在 filterNewsByCategory 函数中完成
  // 进入此过滤的企查查新闻都是已经通过类别检查的（类别在配置的允许列表中）
  // 
  // 新榜新闻推送条件：有企业全称、有标题、有摘要（news_abstract 或 summary）
  // 企查查新闻推送条件：有企业全称、有标题、有摘要（news_abstract）或正文，且类别在配置的允许列表中（已在前面完成）
  const beforeFilterCount = filteredNewsList.length;
  console.log(`[邮件发送] 开始最终过滤，当前新闻数：${beforeFilterCount}`);
  
  // 特别检查目标新闻ID是否在过滤列表中
  const targetNewsId = '2026010409510500005';
  const targetNews = filteredNewsList.find(n => n.id === targetNewsId);
  if (targetNews) {
    console.log(`[邮件发送] ⚠️⚠️⚠️ 发现目标新闻 ${targetNewsId} 在过滤列表中，详细检查：`);
    console.log(`[邮件发送]   标题: ${targetNews.title || '(NULL)'}`);
    console.log(`[邮件发送]   企业全称: ${targetNews.enterprise_full_name || '(NULL)'}`);
    console.log(`[邮件发送]   企业全称类型: ${typeof targetNews.enterprise_full_name}`);
    console.log(`[邮件发送]   企业全称trim后: ${targetNews.enterprise_full_name ? targetNews.enterprise_full_name.trim() : '(NULL)'}`);
    console.log(`[邮件发送]   APItype: ${targetNews.APItype || '(NULL)'}`);
    console.log(`[邮件发送]   account_name: ${targetNews.account_name || '(NULL)'}`);
    console.log(`[邮件发送]   wechat_account: ${targetNews.wechat_account || '(NULL)'}`);
    console.log(`[邮件发送]   news_abstract存在: ${!!targetNews.news_abstract}`);
    console.log(`[邮件发送]   news_abstract值: ${targetNews.news_abstract ? `"${targetNews.news_abstract.substring(0, 100)}..."` : '(NULL)'}`);
    console.log(`[邮件发送]   summary存在: ${!!targetNews.summary}`);
    console.log(`[邮件发送]   summary值: ${targetNews.summary ? `"${targetNews.summary.substring(0, 100)}..."` : '(NULL)'}`);
    console.log(`[邮件发送]   content存在: ${!!targetNews.content}`);
    console.log(`[邮件发送]   content长度: ${targetNews.content ? targetNews.content.length : 0}`);
  } else {
    console.log(`[邮件发送] ⚠️ 目标新闻 ${targetNewsId} 不在过滤列表中，可能在企查查类别过滤时已被过滤`);
  }
  
  const finalNewsList = filteredNewsList.filter(news => {
    // 特别记录目标新闻的过滤过程
    const isTargetNews = news.id === targetNewsId;
    
    // 首先检查标题（标题是必需的）
    if (!news.title || news.title.trim() === '') {
      if (isTargetNews) {
        console.log(`[邮件发送] ⚠️⚠️⚠️ 目标新闻 ${targetNewsId} 被过滤：标题为空`);
      }
      console.log(`[邮件发送] 过滤掉标题为空的新闻: ${news.id} (APItype: ${news.APItype || '(NULL)'})`);
      return false;
    }
    
    // 检查企业全称
    // 注意：额外公众号的新闻可能没有企业名称，这种情况下应该保留，并在邮件中显示公众号名称
    const enterpriseName = news.enterprise_full_name;
    const hasEnterpriseName = enterpriseName && enterpriseName.trim() !== '';
    
    // 对于没有企业名称的新闻，检查是否是额外公众号的新闻
    // 如果是额外公众号的新闻，即使没有企业名称也允许通过
    if (!hasEnterpriseName) {
      // 使用预先获取的额外公众号ID列表来判断（避免在filter回调中查询数据库）
      const isAdditionalAccountNews = news.wechat_account && additionalAccountIdsSet.has(news.wechat_account);
      
      if (!isAdditionalAccountNews) {
        // 非额外公众号的新闻，企业全称是必需的
        if (isTargetNews) {
          console.log(`[邮件发送] ⚠️⚠️⚠️ 目标新闻 ${targetNewsId} 被过滤：企业名称为空（非额外公众号新闻）`);
          console.log(`[邮件发送]   企业全称原始值: ${enterpriseName === null ? '(null)' : enterpriseName === undefined ? '(undefined)' : `"${enterpriseName}"`}`);
          console.log(`[邮件发送]   企业全称trim后: ${enterpriseName ? enterpriseName.trim() : '(NULL)'}`);
        }
        console.log(`[邮件发送] 过滤掉企业名称为空的新闻: ${news.id} - ${news.title?.substring(0, 50)} (APItype: ${news.APItype || '(NULL)'})`);
        return false;
      } else {
        // 额外公众号的新闻，没有企业名称也允许通过，在邮件中显示公众号名称
        news._display_enterprise_name = news.account_name || news.wechat_account || '未知公众号';
        console.log(`[邮件发送] ✓ 额外公众号新闻（无企业名称）: ${news.id} - ${news.title?.substring(0, 50)} (将显示为: ${news._display_enterprise_name})`);
      }
    }
    
    // 检查 news_abstract 字段（AI提取的摘要）
    const hasAbstract = news.news_abstract && news.news_abstract.trim() !== '';
    // 检查 summary 字段（原始摘要，新榜数据使用此字段）
    const hasSummary = news.summary && news.summary.trim() !== '';
    // 检查 content 字段（正文）
    const hasContent = news.content && news.content.trim() !== '';
    
    // 判断数据源类型
    const isQichacha = news.APItype === '企查查' || news.APItype === 'qichacha';
    const isXinbang = news.APItype === '新榜' || !news.APItype || (!isQichacha);
    
    if (isTargetNews) {
      console.log(`[邮件发送] ⚠️⚠️⚠️ 目标新闻 ${targetNewsId} 过滤检查：`);
      console.log(`[邮件发送]   isQichacha: ${isQichacha}, isXinbang: ${isXinbang}`);
      console.log(`[邮件发送]   hasAbstract: ${hasAbstract}, hasSummary: ${hasSummary}, hasContent: ${hasContent}`);
    }
    
    if (isXinbang) {
      // 新榜新闻：只要有摘要（news_abstract 或 summary）即可推送
      if (hasAbstract || hasSummary) {
        if (!passShanghaiInternationalTimeWindow(news)) {
          console.log(`[邮件发送] 过滤掉上海国际新闻（时间窗口不满足：诉讼类要求public_time≥今天-30天；新闻舆情要求public_time与入库日差0~30天）: ${news.id} - ${news.title?.substring(0, 50)}`);
          return false;
        }
        // 特别记录量子位公众号的新闻
        const isQuantumBit = (news.account_name && news.account_name.includes('量子位')) || 
                            (news.wechat_account && news.wechat_account.includes('gh_114e76fd6e5d'));
        if (isQuantumBit) {
          console.log(`[邮件发送] ✓✓✓ 量子位新榜新闻通过过滤: ${news.id} - ${news.title?.substring(0, 50)}`);
          console.log(`[邮件发送]   企业: ${news.enterprise_full_name}, 有摘要(news_abstract): ${hasAbstract}, 有摘要(summary): ${hasSummary}`);
        } else {
          if (isTargetNews) {
            console.log(`[邮件发送] ✓✓✓ 目标新闻 ${targetNewsId} 通过过滤（新榜新闻，有摘要）`);
          }
          console.log(`[邮件发送] ✓ 新榜新闻通过过滤: ${news.id} - ${news.title?.substring(0, 50)} (企业: ${news.enterprise_full_name}, 有摘要: ${hasAbstract || hasSummary})`);
        }
        return true;
      } else {
        // 特别记录量子位公众号的新闻被过滤的原因
        const isQuantumBit = (news.account_name && news.account_name.includes('量子位')) || 
                            (news.wechat_account && news.wechat_account.includes('gh_114e76fd6e5d'));
        if (isQuantumBit || isTargetNews) {
          if (isTargetNews) {
            console.log(`[邮件发送] ⚠️⚠️⚠️ 目标新闻 ${targetNewsId} 被过滤（新榜新闻，无摘要）`);
          }
          console.log(`[邮件发送] ⚠️⚠️⚠️ ${isQuantumBit ? '量子位' : '目标'}新榜新闻被过滤（无摘要）: ${news.id} - ${news.title?.substring(0, 50)}`);
          console.log(`[邮件发送]   企业: ${news.enterprise_full_name || '(NULL)'}`);
          console.log(`[邮件发送]   hasAbstract: ${hasAbstract}, news_abstract值: ${news.news_abstract ? `"${news.news_abstract.substring(0, 50)}..."` : '(NULL)'}`);
          console.log(`[邮件发送]   hasSummary: ${hasSummary}, summary值: ${news.summary ? `"${news.summary.substring(0, 50)}..."` : '(NULL)'}`);
          console.log(`[邮件发送]   hasContent: ${hasContent}, content长度: ${news.content ? news.content.length : 0}`);
        } else {
          console.log(`[邮件发送] 过滤掉新榜新闻（无摘要）: ${news.id} - ${news.title?.substring(0, 50)} (企业: ${news.enterprise_full_name}, hasAbstract: ${hasAbstract}, hasSummary: ${hasSummary})`);
        }
        return false;
      }
    } else {
      // 企查查新闻：有摘要（news_abstract）或正文即可推送
      // 注意：企查查新闻的类别检查已经在 filterNewsByCategory 函数中完成
      // 进入此过滤的企查查新闻都是类别在配置的允许列表中的
      if (hasAbstract || hasContent) {
        if (!passShanghaiInternationalTimeWindow(news)) {
          console.log(`[邮件发送] 过滤掉上海国际新闻（时间窗口不满足：诉讼类要求public_time≥今天-30天；新闻舆情要求public_time与入库日差0~30天）: ${news.id} - ${news.title?.substring(0, 50)}`);
          return false;
        }
        if (isTargetNews) {
          console.log(`[邮件发送] ✓✓✓ 目标新闻 ${targetNewsId} 通过过滤（企查查新闻，有摘要或正文）`);
        }
        console.log(`[邮件发送] ✓ 企查查新闻通过过滤: ${news.id} - ${news.title?.substring(0, 50)} (企业: ${news.enterprise_full_name}, 类别: ${news.news_category || '(NULL)'}, 有摘要或正文: ${hasAbstract || hasContent})`);
        return true;
      } else {
        if (isTargetNews) {
          console.log(`[邮件发送] ⚠️⚠️⚠️ 目标新闻 ${targetNewsId} 被过滤（企查查新闻，无摘要和正文）`);
        }
        console.log(`[邮件发送] 过滤掉企查查新闻（无摘要和正文）: ${news.id} - ${news.title?.substring(0, 50)} (企业: ${news.enterprise_full_name}, 类别: ${news.news_category || '(NULL)'}, hasAbstract: ${hasAbstract}, hasContent: ${hasContent})`);
        return false;
      }
    }
  });
  
  const filteredCount = beforeFilterCount - finalNewsList.length;
  if (filteredCount > 0) {
    console.log(`[邮件发送] 过滤掉 ${filteredCount} 条摘要和正文都为空的数据，剩余 ${finalNewsList.length} 条`);
  }
  
  console.log(`[邮件发送] ========== 过滤完成 ==========`);
  console.log(`[邮件发送] 最终返回：${finalNewsList.length} 条新闻`);
  
  // 在返回前，确保finalNewsList中的所有新闻都有fund和sub_fund字段
  if (finalNewsList.length > 0 && !('fund' in finalNewsList[0])) {
    console.log(`[邮件发送] ⚠️ 返回前检查：最终结果中缺少fund和sub_fund字段，手动补充...`);
    const newsIds = finalNewsList.map(n => n.id);
    const placeholders = newsIds.map(() => '?').join(',');
    const fundData = await db.query(
      `SELECT F_Id, fund, sub_fund FROM news_detail WHERE F_Id IN (${placeholders})`,
      newsIds
    );
    
    // 创建映射表
    const fundMap = {};
    fundData.forEach(item => {
      fundMap[item.F_Id ?? item.id] = {
        fund: item.fund || null,
        sub_fund: item.sub_fund || null
      };
    });
    
    // 补充字段
    finalNewsList.forEach(news => {
      if (fundMap[news.id]) {
        news.fund = fundMap[news.id].fund;
        news.sub_fund = fundMap[news.id].sub_fund;
      } else {
        news.fund = null;
        news.sub_fund = null;
      }
    });
    
    console.log(`[邮件发送] ✓ 返回前已手动补充fund和sub_fund字段，共 ${finalNewsList.length} 条新闻`);
    
    // 验证补充后的结果
    if (finalNewsList.length > 0) {
      const firstAfter = finalNewsList[0];
      console.log(`[邮件发送] 返回前补充后第一条新闻包含fund字段: ${'fund' in firstAfter}, 包含sub_fund字段: ${'sub_fund' in firstAfter}`);
      if ('fund' in firstAfter) {
        console.log(`[邮件发送] 返回前补充后第一条新闻的fund值: "${firstAfter.fund || '(NULL)'}"`);
      }
      if ('sub_fund' in firstAfter) {
        console.log(`[邮件发送] 返回前补充后第一条新闻的sub_fund值: "${firstAfter.sub_fund || '(NULL)'}"`);
      }
    }
  }
  
  if (finalNewsList.length > 0) {
    console.log(`[邮件发送] 最终新闻示例（前3条）：`, finalNewsList.slice(0, 3).map(n => ({
      id: n.id,
      title: n.title,
      enterprise_full_name: n.enterprise_full_name,
      account_name: n.account_name,
      public_time: n.public_time,
      hasAbstract: !!(n.news_abstract && n.news_abstract.trim()),
      hasSummary: !!(n.summary && n.summary.trim()),
      hasContent: !!(n.content && n.content.trim()),
      hasFund: 'fund' in n,
      hasSubFund: 'sub_fund' in n,
      fund: n.fund || '(NULL)',
      sub_fund: n.sub_fund || '(NULL)'
    })));
    
    // 检查最终结果中是否包含量子位公众号的新闻
    const quantumBitFinal = finalNewsList.filter(n => 
      (n.account_name && n.account_name.includes('量子位')) || 
      (n.wechat_account && n.wechat_account.includes('gh_114e76fd6e5d'))
    );
    if (quantumBitFinal.length > 0) {
      console.log(`[邮件发送] ✓✓✓ 最终结果中包含 ${quantumBitFinal.length} 条量子位公众号的新闻，将被发送`);
    } else {
      const quantumBitInitial = newsList.filter(n => 
        (n.account_name && n.account_name.includes('量子位')) || 
        (n.wechat_account && n.wechat_account.includes('gh_114e76fd6e5d'))
      );
      if (quantumBitInitial.length > 0) {
        console.log(`[邮件发送] ⚠️⚠️⚠️ 警告：初始查询到 ${quantumBitInitial.length} 条量子位公众号的新闻，但最终结果中为 0 条！`);
        console.log(`[邮件发送]   请检查上述日志，查看量子位新闻在哪个过滤步骤被过滤掉了`);
      }
    }
  } else if (newsList.length > 0) {
    console.log(`[邮件发送] ⚠️ 警告：初始查询到 ${newsList.length} 条新闻，但经过过滤后为 0 条！`);
    
    // 检查是否有量子位公众号的新闻被过滤
    const quantumBitInitial = newsList.filter(n => 
      (n.account_name && n.account_name.includes('量子位')) || 
      (n.wechat_account && n.wechat_account.includes('gh_114e76fd6e5d'))
    );
    if (quantumBitInitial.length > 0) {
      console.log(`[邮件发送] ⚠️⚠️⚠️ 特别警告：初始查询中包含 ${quantumBitInitial.length} 条量子位公众号的新闻，但全部被过滤掉了！`);
      quantumBitInitial.forEach(n => {
        console.log(`[邮件发送]   被过滤的量子位新闻: ID=${n.id}, 标题=${n.title?.substring(0, 50)}`);
        console.log(`[邮件发送]     企业全称: ${n.enterprise_full_name || '(NULL)'}`);
        console.log(`[邮件发送]     APItype: ${n.APItype || '(NULL)'}`);
        console.log(`[邮件发送]     有摘要(news_abstract): ${!!(n.news_abstract && n.news_abstract.trim())}`);
        console.log(`[邮件发送]     有摘要(summary): ${!!(n.summary && n.summary.trim())}`);
        console.log(`[邮件发送]     有正文(content): ${!!(n.content && n.content.trim())}`);
      });
    }
  }
  
  return finalNewsList;
}

/**
 * 过滤新闻：只保留企查查数据源且类别在允许列表中的新闻
 * @param {Array} newsList - 新闻列表
 * @param {Array|null} customCategoryCodes - 自定义类别编码列表（null表示使用默认类别）
 * @returns {Array} - 过滤后的新闻列表
 */
function filterNewsByCategory(newsList, customCategoryCodes = null) {
  // 检查 newsList 是否为有效的数组
  if (!newsList || !Array.isArray(newsList)) {
    console.log(`[邮件发送] ⚠️ filterNewsByCategory: newsList 不是有效的数组，类型: ${typeof newsList}, 值: ${newsList}`);
    return [];
  }
  
  // 默认类别编码（80000和40000系列，以及荣誉奖项14004，排除80008）
  const defaultCategoryCodes = [
    '80000', '80001', '80002', '80003', '80004', '80005', '80006', '80007',
    '40000', '40001', '40002', '40003', '40004', '40005', '40006', '40007', '40008', 
    '40009', '40010', '40011', '40012', '40013', '40014', '40015', '40016', '40017', 
    '40018', '40019', '40020', '40021', '40022', '40023', '40024', '40025', '40026', 
    '40027', '40028', '40029', '40030',
    '14004'  // 荣誉奖项
  ];
  
  // 使用自定义类别编码或默认类别编码
  const allowedCategoryCodes = customCategoryCodes && Array.isArray(customCategoryCodes) && customCategoryCodes.length > 0
    ? customCategoryCodes.map(code => String(code).trim()) // 确保都是字符串格式
    : defaultCategoryCodes;
  
  // 将允许的类别编码转换为Set，提高查找效率
  const allowedCategorySet = new Set(allowedCategoryCodes);
  
  // 从映射表获取对应的中文类别名称（用于日志显示）
  const qichachaCategoryMapper = require('./qichachaCategoryMapper');
  const categoryMap = qichachaCategoryMapper.getCategoryMapSync ? qichachaCategoryMapper.getCategoryMapSync() : qichachaCategoryMapper.categoryMap || {};
  const allowedCategoryNames = allowedCategoryCodes
    .map(code => categoryMap[code])
    .filter(name => name !== undefined);
  
  console.log(`[邮件发送] 使用的企查查类别：${customCategoryCodes ? '自定义' : '默认'}，共 ${allowedCategoryCodes.length} 个类别编码`);
  console.log(`[邮件发送] 允许的企查查类别编码：${allowedCategoryCodes.join(', ')}`);
  if (allowedCategoryNames.length > 0) {
    console.log(`[邮件发送] 允许的企查查类别名称：${allowedCategoryNames.join(', ')}`);
  }
  
  const filtered = newsList.filter(news => {
    // 只处理企查查数据源的新闻
    if (!news.APItype || (news.APItype !== '企查查' && news.APItype !== 'qichacha')) {
      // 如果不是企查查数据源，保留（可能是新榜等其他数据源）
      return true;
    }
    
    // 对于企查查数据源，检查类别编码
    const categoryCode = news.news_category ? String(news.news_category).trim() : '';
    
    // 如果类别编码为空，不包含
    if (!categoryCode) {
      console.log(`[邮件发送] 企查查新闻被过滤：类别编码为空 (ID: ${news.id}, 标题: ${news.title?.substring(0, 30)})`);
      return false;
    }
    
    // 直接检查类别编码是否在允许的编码列表中
    const isAllowed = allowedCategorySet.has(categoryCode);
    if (!isAllowed) {
      const categoryName = categoryMap[categoryCode] || categoryCode;
      console.log(`[邮件发送] 企查查新闻被过滤：类别编码"${categoryCode}"(${categoryName})不在允许列表中 (ID: ${news.id}, 标题: ${news.title?.substring(0, 30)}, 允许的类别: ${Array.from(allowedCategorySet).join(', ')})`);
    } else {
      // 记录通过的新闻（仅记录前几条，避免日志过多）
      if (Math.random() < 0.1) { // 随机记录10%的通过记录
        const categoryName = categoryMap[categoryCode] || categoryCode;
        console.log(`[邮件发送] ✓ 企查查新闻通过类别过滤：类别编码"${categoryCode}"(${categoryName}) (ID: ${news.id}, 标题: ${news.title?.substring(0, 30)})`);
      }
    }
    return isAllowed;
  });
  
  return filtered;
}

/**
 * 将新闻数据导出为Excel Buffer
 */
function exportNewsToExcel(newsList) {
  // 准备Excel数据
  // 注意：对于没有企业名称的额外公众号新闻，显示公众号名称
  const excelData = newsList.map((news, index) => {
    const keywords = parseNewsKeywords(news.keywords);
    const sentimentMap = {
      'positive': '正面',
      'negative': '负面',
      'neutral': '中性',
      'attention': '关注'
    };

    // 与邮件一致：破产重整/开庭公告「申请人」「上诉人」的历史 negative 按关注导出
    let sentimentKey = resolveEmailSentiment(news);
    
    // 如果没有企业名称，使用公众号名称（或_display_enterprise_name标记）
    const displayEnterpriseName = news.enterprise_full_name || 
                                  news._display_enterprise_name || 
                                  news.account_name || 
                                  news.wechat_account || 
                                  '';
    
    return {
      '序号': index + 1,
      '被投企业全称': displayEnterpriseName,
      '新闻标题': news.title || '',
      '新闻标签': Array.isArray(keywords) ? keywords.join('、') : '',
      '新闻情绪': sentimentMap[sentimentKey] || sentimentKey || '未知',
      '新闻摘要': polishJudicialEmailAbstract(news.news_abstract || news.summary || ''),
      '发布时间': isNoLinkNoSemanticDedupType(news)
        ? (news.F_CreatorTime ? new Date(news.F_CreatorTime).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '')
        : (news.public_time ? new Date(news.public_time).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : ''),
      '事件日期': isNoLinkNoSemanticDedupType(news) && news.public_time
        ? (() => {
            const raw = news.public_time;
            const ymd = raw instanceof Date
              ? raw.toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })
              : String(raw).trim().slice(0, 10);
            const label = String(news.account_name || '').trim() === '开庭公告' ? '开庭日期' : '事件日期';
            return `${label}：${ymd}`;
          })()
        : '',
      '公众号名称': news.account_name || '',
      '原文链接': isNoLinkNoSemanticDedupType(news) ? '' : (news.source_url || '')
    };
  });
  
  // 创建工作簿
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(excelData);
  
  // 设置列宽
  const colWidths = [
    { wch: 8 },   // 序号
    { wch: 25 },  // 被投企业全称
    { wch: 40 },  // 新闻标题
    { wch: 30 },  // 新闻标签
    { wch: 12 },  // 新闻情绪
    { wch: 50 },  // 新闻摘要
    { wch: 20 },  // 发布时间
    { wch: 22 },  // 事件日期
    { wch: 20 },  // 公众号名称
    { wch: 50 }   // 原文链接
  ];
  ws['!cols'] = colWidths;
  
  // 添加工作表到工作簿
  XLSX.utils.book_append_sheet(wb, ws, '舆情信息');
  
  // 生成Excel Buffer
  const excelBuffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  
  return excelBuffer;
}

/**
 * 发送邮件给单个收件管理配置（包含Excel附件）
 */
async function sendNewsEmailWithExcel(recipientConfig, emailConfig, newsList) {
  const nodemailer = require('nodemailer');
  const { generateId } = require('./idGenerator');
  
  try {
    normalizeNewsListIds(newsList);
    // 检查传入的新闻列表的 entity_type 分布（用于调试）
    console.log(`[邮件发送] ========== sendNewsEmailWithExcel 函数开始 ==========`);
    console.log(`[邮件发送] 传入的新闻数量: ${newsList.length}`);
    if (newsList.length > 0) {
      const entityTypeStats = {};
      newsList.forEach(n => {
        const et = n.entity_type || '(NULL)';
        entityTypeStats[et] = (entityTypeStats[et] || 0) + 1;
      });
      console.log(`[邮件发送] 传入的新闻 entity_type 分布:`, JSON.stringify(entityTypeStats, null, 2));
      
      // 显示前5条新闻的详细信息
      newsList.slice(0, 5).forEach((n, index) => {
        console.log(`[邮件发送] 传入的新闻 ${index + 1}: ID=${n.id}, entity_type="${n.entity_type || '(NULL)'}" (类型: ${typeof n.entity_type}), enterprise="${n.enterprise_full_name?.substring(0, 30)}"`);
      });
    }
    console.log(`[邮件发送] ========== sendNewsEmailWithExcel 函数检查结束 ==========`);
    
    // 创建邮件传输器
    const port = parseInt(emailConfig.smtp_port, 10);
    
    const transporterConfig = {
      host: emailConfig.smtp_host,
      port: port,
      auth: {
        user: emailConfig.smtp_user,
        pass: openSecret(emailConfig.smtp_password)
      }
    };
    
    // 根据端口自动调整SSL/TLS设置
    if (port === 465) {
      transporterConfig.secure = true;
    } else if (port === 587) {
      transporterConfig.secure = false;
      transporterConfig.requireTLS = true;
    } else {
      transporterConfig.secure = emailConfig.smtp_secure === 1;
      if (emailConfig.smtp_secure === 1 && port !== 465) {
        transporterConfig.requireTLS = true;
      }
    }
    
    const transporter = nodemailer.createTransport(transporterConfig);
    
    // 生成邮件内容
    const { generateEmailContent, generateEmailTextContent } = require('./emailSender');
    
    // 检查过滤前的 entity_type 分布（用于调试）
    console.log(`[邮件发送] ========== 开始过滤广告新闻 ==========`);
    console.log(`[邮件发送] 过滤前新闻数量: ${newsList.length}`);
    if (newsList.length > 0) {
      const beforeFilterStats = {};
      newsList.forEach(n => {
        const et = n.entity_type || '(NULL)';
        beforeFilterStats[et] = (beforeFilterStats[et] || 0) + 1;
      });
      console.log(`[邮件发送] 过滤前的 entity_type 分布:`, JSON.stringify(beforeFilterStats, null, 2));
    }
    
    // 在过滤前，确保newsList中的所有新闻都有fund和sub_fund字段
    // 如果查询结果中没有fund和sub_fund字段，手动补充这些字段
    if (newsList.length > 0) {
      const firstNews = newsList[0];
      console.log(`[邮件发送] 过滤前检查：第一条新闻的字段:`, Object.keys(firstNews).join(', '));
      console.log(`[邮件发送] 过滤前检查：第一条新闻包含fund字段: ${'fund' in firstNews}, 包含sub_fund字段: ${'sub_fund' in firstNews}`);
      
      if (!('fund' in firstNews)) {
        console.log(`[邮件发送] ⚠️ 过滤前检查：查询结果中缺少fund和sub_fund字段，手动补充...`);
        const newsIds = newsList.map(n => n.id || n.F_Id).filter(Boolean);
        const placeholders = newsIds.map(() => '?').join(',');
        const fundData = await db.query(
          `SELECT F_Id, fund, sub_fund FROM news_detail WHERE F_Id IN (${placeholders})`,
          newsIds
        );
        
        console.log(`[邮件发送] 从数据库查询到 ${fundData.length} 条fund和sub_fund数据`);
        
        // 创建映射表
        const fundMap = {};
        fundData.forEach(item => {
          fundMap[item.F_Id ?? item.id] = {
            fund: item.fund || null,
            sub_fund: item.sub_fund || null
          };
        });
        
        // 补充字段
        newsList.forEach(news => {
          const nid = news.id || news.F_Id;
          if (fundMap[nid]) {
            news.fund = fundMap[nid].fund;
            news.sub_fund = fundMap[nid].sub_fund;
          } else {
            news.fund = null;
            news.sub_fund = null;
          }
        });
        
        console.log(`[邮件发送] ✓ 过滤前已手动补充fund和sub_fund字段，共 ${newsList.length} 条新闻`);
        
        // 验证补充后的结果
        if (newsList.length > 0) {
          const firstAfter = newsList[0];
          console.log(`[邮件发送] 过滤前补充后第一条新闻包含fund字段: ${'fund' in firstAfter}, 包含sub_fund字段: ${'sub_fund' in firstAfter}`);
          if ('fund' in firstAfter) {
            console.log(`[邮件发送] 过滤前补充后第一条新闻的fund值: "${firstAfter.fund || '(NULL)'}"`);
          }
          if ('sub_fund' in firstAfter) {
            console.log(`[邮件发送] 过滤前补充后第一条新闻的sub_fund值: "${firstAfter.sub_fund || '(NULL)'}"`);
          }
        }
      } else {
        console.log(`[邮件发送] ✓ 过滤前检查：第一条新闻已包含fund和sub_fund字段`);
        if ('fund' in firstNews) {
          console.log(`[邮件发送] 过滤前第一条新闻的fund值: "${firstNews.fund || '(NULL)'}"`);
        }
        if ('sub_fund' in firstNews) {
          console.log(`[邮件发送] 过滤前第一条新闻的sub_fund值: "${firstNews.sub_fund || '(NULL)'}"`);
        }
      }
    }
    
    // 查询所有额外公众号的ID列表（用于判断新闻是否来自额外公众号）
    // 注意：db已经在文件顶部导入，不需要重新导入
    let additionalAccountIds = [];
    try {
      const additionalAccounts = await db.query(
        `SELECT wechat_account_id 
         FROM additional_wechat_accounts 
         WHERE send_email = 1 
         AND F_DeleteMark = 0
         AND wechat_account_id IS NOT NULL 
         AND wechat_account_id != ''`
      );
      additionalAccountIds = additionalAccounts.map(a => a.wechat_account_id);
      console.log(`[邮件发送] 查询到 ${additionalAccountIds.length} 个可发信额外公众号ID`);
    } catch (e) {
      console.error('[邮件发送] 查询额外公众号列表失败:', e.message);
    }

    // 节日新闻一律不推送（法定节假日，以及母亲节、圣诞等），含企业公众号。
    // 非节日的营销标签：企业公众号（有企业归属且非额外公众号）仍发送。
    const advertisementKeywords = ['广告推广', '商业广告', '营销推广'];
    const filteredNewsList = newsList.filter(news => {
      if (isChineseStatutoryHolidayNews(news)) {
        console.log(`[邮件发送] 过滤节日新闻: ${news.title}`);
        return false;
      }

      const hasEnterpriseName = news.enterprise_full_name && news.enterprise_full_name.trim() !== '';
      const isFromAdditionalAccount = news.wechat_account && additionalAccountIds.includes(news.wechat_account);
      // 企业公众号：已关联被投企业等主体，且不是额外/第三方公众号
      const isFromEnterpriseAccount = hasEnterpriseName && !isFromAdditionalAccount;

      // 对于普通企业新闻：仍然要求有企业名称
      // 对于额外公众号新闻：允许企业名称为空，只要后续满足摘要等条件
      if (!hasEnterpriseName && !isFromAdditionalAccount) {
        console.log(`[邮件发送] 过滤掉企业名称为空且非额外公众号的新闻: ${news.id} - ${news.title}`);
        return false;
      }
      
      // 解析 keywords（兼容 JSON/逗号分隔/单值）
      const keywords = parseNewsKeywords(news.keywords);
      
      // 检查是否包含广告相关标签
      const hasAdvertisementTag = keywords.some(keyword => 
        advertisementKeywords.includes(keyword)
      );
      
      // 企业公众号：保留营销推广/节假日营销类内容；额外公众号等仍按原规则过滤
      if (!isFromEnterpriseAccount) {
        if (hasAdvertisementTag) {
          console.log(`[邮件发送] 过滤广告新闻: ${news.title} (标签: ${keywords.join(', ')})`);
          return false;
        }

        if (isHolidayContentTaggedNews(news)) {
          console.log(`[邮件发送] 过滤「节假日」主题标签新闻: ${news.title} (标签: ${keywords.join('、')})`);
          return false;
        }

        // 兜底：新榜新闻若命中节假日官方营销文案，也过滤掉（防止关键词字段异常导致漏拦截）
        const isXinbang = news.APItype === '新榜' || news.APItype === '新榜接口' || !news.APItype;
        if (isXinbang && isHolidayMarketingNews(news)) {
          console.log(`[邮件发送] 过滤节假日营销新闻(兜底规则): ${news.title}`);
          return false;
        }
      } else if (hasAdvertisementTag || isHolidayContentTaggedNews(news) || isHolidayMarketingNews(news)) {
        console.log(`[邮件发送] 保留企业公众号营销/节假日类新闻: ${news.title} (标签: ${keywords.join(', ') || '无'})`);
      }
      
      return true;
    });
    
    console.log(`[邮件发送] 原始新闻数: ${newsList.length}, 过滤后新闻数: ${filteredNewsList.length}, 过滤掉广告新闻: ${newsList.length - filteredNewsList.length} 条`);
    
    // 未选企业类型：整封邮件只按第三方公众号分组，不把有企业全称的稿改挂到「被投企业」。
    // 选了企业类型：有企业归属的进对应企业类型；没有企业归属的，仅在选了第三方标签时进「第三方公众号」。
    const allowThirdPartySection =
      parseAdditionalAccountTagCodes(recipientConfig?.additional_account_tag_codes).length > 0;
    const enableEnterpriseGrouping = hasRecipientEntityTypeSelection(recipientConfig);
    const newsByEntityTypeAndEnterprise = {};
    const validEntityTypesForEmail = ['被投企业', '基金', '基金相关主体', '子基金', '子基金管理人', '子基金GP', '其他'];
    filteredNewsList.forEach((news, idx) => {
      if (!news || typeof news !== 'object') {
        console.log(`[邮件发送] ⚠️ 跳过无效的新闻对象: ${news?.id || '(NULL)'}`);
        return;
      }

      let entityType = news.entity_type;
      if (entityType && typeof entityType === 'string') {
        entityType = entityType.trim();
      }
      const hasValidEntityType = entityType && validEntityTypesForEmail.includes(entityType);
      const hasEnterpriseName = news.enterprise_full_name && news.enterprise_full_name.trim() !== '';

      let categoryKey;
      let groupKey;

      if (!enableEnterpriseGrouping) {
        if (!allowThirdPartySection) {
          if (idx < 10) {
            console.log(`[邮件发送] 跳过新闻（收件未选企业类型且未选第三方标签）: ID=${news.id}`);
          }
          return;
        }
        categoryKey = '第三方公众号';
        groupKey = (news.account_name || news.wechat_account || '').trim() || '其他公众号';
      } else if (hasValidEntityType) {
        // 有明确的 entity_type → 按企业类型分组，不考虑来源公众号
        categoryKey = entityType;
        groupKey = (hasEnterpriseName && news.enterprise_full_name.trim())
          || (news.enterprise_abbreviation && String(news.enterprise_abbreviation).trim())
          || (news.account_name || news.wechat_account || '').trim()
          || '其他';
      } else if (hasEnterpriseName) {
        // 有企业全称但无有效 entity_type → 默认归为被投企业
        categoryKey = '被投企业';
        groupKey = news.enterprise_full_name.trim();
        console.log(`[邮件发送] ⚠️ 新闻ID=${news.id} 有企业全称"${groupKey}"但entity_type为空/无效("${news.entity_type || '(NULL)'}")，默认归为被投企业`);
      } else if (!allowThirdPartySection) {
        // 配置为不发送第三方：无企业归属的稿直接丢弃，避免再进第三方区块
        if (idx < 10) {
          console.log(`[邮件发送] 跳过无企业归属新闻（收件未选第三方标签）: ID=${news.id}, account=${news.account_name || news.wechat_account || '-'}`);
        }
        return;
      } else {
        // 无 entity_type 且无企业全称 → 归入第三方公众号
        categoryKey = '第三方公众号';
        const accountNameOrId = (news.account_name || news.wechat_account || '').trim();
        groupKey = accountNameOrId || '其他公众号';
      }

      if (idx < 10) {
        console.log(`[邮件发送] 分组新闻: ID=${news.id}, 分类=${categoryKey}, 小标题="${(groupKey || '').substring(0, 40)}"`);
      }

      if (!newsByEntityTypeAndEnterprise[categoryKey]) {
        newsByEntityTypeAndEnterprise[categoryKey] = {};
      }
      if (!newsByEntityTypeAndEnterprise[categoryKey][groupKey]) {
        newsByEntityTypeAndEnterprise[categoryKey][groupKey] = [];
      }
      newsByEntityTypeAndEnterprise[categoryKey][groupKey].push(news);
    });
    
    // 记录分组统计信息（用于调试）
    const groupingStats = {};
    Object.keys(newsByEntityTypeAndEnterprise).forEach(et => {
      const entityGroup = newsByEntityTypeAndEnterprise[et] || {};
      const enterpriseCount = Object.keys(entityGroup).length;
      const newsCount = Object.values(entityGroup).reduce((sum, arr) => {
        // 确保 arr 是数组，避免 undefined 错误
        return sum + (Array.isArray(arr) ? arr.length : 0);
      }, 0);
      groupingStats[et] = { enterprises: enterpriseCount, news: newsCount };
    });
    console.log(`[邮件发送] ========== 分组统计 ==========`);
    console.log(`[邮件发送] 分组统计:`, JSON.stringify(groupingStats, null, 2));
    
    // 检查每个分组的前几条新闻，确认 entity_type 是否正确
    Object.keys(newsByEntityTypeAndEnterprise).forEach(et => {
      const firstNews = Object.values(newsByEntityTypeAndEnterprise[et] || {})[0]?.[0];
      if (firstNews) {
        console.log(`[邮件发送] 分组"${et}"的第一条新闻: ID=${firstNews.id}, entity_type="${firstNews.entity_type || '(NULL)'}", enterprise="${firstNews.enterprise_full_name?.substring(0, 30)}"`);
        // 检查fund和sub_fund字段
        console.log(`[邮件发送] 分组"${et}"的第一条新闻字段:`, Object.keys(firstNews).join(', '));
        console.log(`[邮件发送] 分组"${et}"的第一条新闻包含fund字段: ${'fund' in firstNews}, 包含sub_fund字段: ${'sub_fund' in firstNews}`);
        if ('fund' in firstNews) {
          console.log(`[邮件发送] 分组"${et}"的第一条新闻fund值: "${firstNews.fund || '(NULL)'}"`);
        }
        if ('sub_fund' in firstNews) {
          console.log(`[邮件发送] 分组"${et}"的第一条新闻sub_fund值: "${firstNews.sub_fund || '(NULL)'}"`);
        }
      }
    });
    console.log(`[邮件发送] ========== 分组统计结束 ==========`);
    
    // 获取时间范围（用于邮件主题）
    const timeRange = await getEmailTimeRange();
    const configuredSubject =
      (recipientConfig.email_subject && String(recipientConfig.email_subject).trim()) || '';
    const formatPublicTime = (timeStr) => {
      if (!timeStr) return '未知时间';
      try {
        const date = new Date(timeStr);
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
      } catch (e) {
        return timeStr;
      }
    };
    const fallbackSubject = `舆情信息日报 - ${formatPublicTime(timeRange.from)}`;
    // 空列表：保留收件配置主题，仅追加未获取说明（不再写死「企业新闻」）
    const emptySubject = `${configuredSubject || '舆情信息日报'}（昨日未获取到相关信息）`;

    const htmlContent = generateEmailContent(newsByEntityTypeAndEnterprise, timeRange.from, {
      emptyTitle: emptySubject,
      emptyBody: '昨日未获取到相关信息'
    });
    const textContent = generateEmailTextContent(newsByEntityTypeAndEnterprise, timeRange.from, {
      emptyTitle: emptySubject,
      emptyBody: '昨日未获取到相关信息'
    });
    
    // 生成Excel附件（使用过滤后的列表，与邮件正文保持一致）
    let excelBuffer = null;
    let fileName = null;
    if (filteredNewsList.length > 0) {
      excelBuffer = exportNewsToExcel(filteredNewsList);
      fileName = `舆情信息日报_${new Date().toISOString().split('T')[0]}.xlsx`;
    }
    
    const subject = newsList.length === 0
      ? emptySubject
      : (configuredSubject || fallbackSubject);
    
    // 解析收件人邮箱
    const recipientEmails = recipientConfig.recipient_email
      .split(/[,;\n\r]+/)
      .map(email => email.trim())
      .filter(email => email && email.includes('@'));
    
    if (recipientEmails.length === 0) {
      throw new Error('收件人邮箱格式不正确');
    }
    
    // 准备邮件选项
    const mailOptions = {
      from: `"${emailConfig.from_name || emailConfig.from_email}" <${emailConfig.from_email}>`,
      to: recipientEmails.join(','),
      subject: subject,
      html: htmlContent,
      text: textContent
    };
    
    // 只有在有数据时才添加Excel附件
    if (excelBuffer && fileName) {
      mailOptions.attachments = [
        {
          filename: fileName,
          content: excelBuffer
        }
      ];
    }
    
    // 发送邮件
    const info = await transporter.sendMail(mailOptions);
    
    // 记录成功日志（content 截断以避免超出 email_logs.content TEXT 长度）
    const logId = await generateId('email_logs');
    await db.execute(
      `INSERT INTO email_logs 
       (F_Id, email_config_id, operation_type, from_email, to_email, 
        subject, content, status, F_CreatorUserId) 
       VALUES (?, ?, 'send', ?, ?, ?, ?, 'success', ?)`,
      [
        logId,
        emailConfig.F_Id,
        emailConfig.from_email,
        recipientEmails.join(','),
        subject,
        truncateContentForEmailLog(htmlContent),
        recipientConfig.user_id || null
      ]
    );
    
    console.log(`✓ 邮件发送成功（含Excel附件）: ${recipientEmails.join(', ')}`);
    return {
      success: true,
      logId: logId,
      messageId: info.messageId
    };
  } catch (error) {
    console.error(`✗ 邮件发送失败:`, error);
    
    // 记录失败日志
    try {
      const logId = await generateId('email_logs');
      const recipientEmails = recipientConfig.recipient_email
        .split(/[,;\n\r]+/)
        .map(email => email.trim())
        .filter(email => email && email.includes('@'))
        .join(',');
      
      await db.execute(
        `INSERT INTO email_logs 
         (F_Id, email_config_id, operation_type, from_email, to_email, 
          subject, status, error_message, F_CreatorUserId) 
         VALUES (?, ?, 'send', ?, ?, ?, 'failed', ?, ?)`,
        [
          logId,
          emailConfig.F_Id,
          emailConfig.from_email,
          recipientEmails || recipientConfig.recipient_email,
          recipientConfig.email_subject || '舆情信息日报',
          error.message,
          recipientConfig.user_id || null
        ]
      );
    } catch (logError) {
      console.error('记录邮件日志失败:', logError);
    }
    
    throw error;
  }
}

/**
 * 检查指定日期是否为工作日（不在节假日表中或is_workday=1）
 * 用于收件管理的"每日"发送：只有工作日才发送，节假日不发送
 */
/**
 * 检查指定日期是否为工作日（用于邮件发送），使用北京时区
 * @param {Date} date - 日期对象
 * @returns {Promise<boolean>} 是否为工作日
 */
async function isWorkdayForEmail(date) {
  try {
    // 使用北京时区格式化日期，确保与节假日表中的日期（北京时区）一致
    const dateStr = formatDateOnly(date);
    const holidays = await db.query(
      'SELECT is_workday, workday_type FROM holiday_calendar WHERE holiday_date = ? AND F_DeleteMark = 0 LIMIT 1',
      [dateStr]
    );
    
    if (holidays.length > 0) {
      // 如果在节假日表中，根据is_workday判断
      // is_workday = 1 表示工作日，is_workday = 0 表示非工作日（节假日）
      const isWorkday = holidays[0].is_workday === 1;
      if (!isWorkday) {
        console.log(`[邮件发送] 日期 ${dateStr}（北京时区）在节假日表中，类型：${holidays[0].workday_type || '节假日'}，跳过发送`);
      }
      return isWorkday;
    }
    
    // 如果不在节假日表中，默认是工作日（可以发送）
    return true;
  } catch (error) {
    console.warn('查询节假日数据失败：', error.message);
    // 查询失败时，默认认为是工作日，避免影响正常发送
    return true;
  }
}

/**
 * 执行单个收件管理配置的邮件发送任务
 */
async function executeEmailTask(recipientId) {
  try {
    console.log(`执行邮件发送任务: 收件管理配置 ${recipientId}`);
    
    // 获取收件管理配置，包括企查查类别编码
    const recipients = await db.query(
      `SELECT rm.*, rm.F_Id AS id, u.account as user_account, u.role as user_role
       FROM recipient_management rm
       LEFT JOIN users u ON rm.user_id = u.F_Id
       WHERE rm.F_Id = ? 
       AND rm.F_DeleteMark = 0
       AND rm.is_active = 1`,
      [recipientId]
    );
    
    if (recipients.length === 0) {
      console.log(`收件管理配置 ${recipientId} 不存在、已删除或未启用，跳过发送`);
      return;
    }
    
    const recipient = recipients[0];
    // 统一解析第三方标签：[] / null → 不发送（避免 JSON 字符串/Buffer 导致筛选被跳过）
    recipient.additional_account_tag_codes = parseAdditionalAccountTagCodes(
      recipient.additional_account_tag_codes
    );

    const listingAppRows = await db.query(
      `SELECT F_Id AS id FROM applications WHERE BINARY app_name = BINARY ? LIMIT 1`,
      ['上市进展']
    );
    const listingAppId = listingAppRows.length ? listingAppRows[0].id : null;
    if (listingAppId && recipient.app_id === listingAppId) {
      const { executeListingEmailDigest } = require('./listing/listingEmailDigest');
      await executeListingEmailDigest(recipient);
      return;
    }
    
    // 解析企查查类别编码（JSON格式）
    let categoryCodes = null;
    if (recipient.qichacha_category_codes) {
      try {
        const parsed = typeof recipient.qichacha_category_codes === 'string'
          ? JSON.parse(recipient.qichacha_category_codes)
          : recipient.qichacha_category_codes;
        if (Array.isArray(parsed) && parsed.length > 0) {
          categoryCodes = parsed;
        }
      } catch (e) {
        console.warn(`[邮件发送] 解析企查查类别编码失败: ${e.message}`);
      }
    }
    
    console.log(`[邮件发送] 收件配置 ${recipientId} 使用${categoryCodes ? '自定义' : '默认'}企查查类别`);
    
    // 当「跳过节假日」开启时：查询节假日表，仅在今日为工作日时发送；表中标记为工作日的日期照常发送
    if (recipient.skip_holiday === 1) {
      const today = new Date();
      const isTodayWorkday = await isWorkdayForEmail(today);
      if (!isTodayWorkday) {
        const dateStr = formatDateOnly(today);
        console.log(`[邮件发送] 收件管理配置 ${recipientId} 已开启跳过节假日，${dateStr}（北京时区）为节假日，跳过发送`);
        return;
      }
    }
    
    // 获取用户可见的昨日舆情信息（传入收件管理配置，用于企查查类别过滤）
    let newsList = await getUserVisibleYesterdayNews(recipient.user_id, recipient);
    
    // 如果收件人ID是14004，额外添加涉及荣誉奖项关键词的企查查新闻
    if (recipientId === '14004') {
      console.log(`[邮件发送] 收件人ID为14004，额外添加荣誉奖项关键词的企查查新闻（基于创建时间）`);
      const { from, to } = await getEmailTimeRange();
      
      // 查询包含荣誉奖项关键词的企查查新闻（仅按创建时间筛选）
      const honorAwardNews = await db.query(
        `SELECT DISTINCT nd.F_Id, nd.title, nd.enterprise_full_name, nd.news_sentiment, nd.keywords, 
                nd.news_abstract, nd.summary, nd.content, nd.public_time, nd.account_name, nd.wechat_account, nd.source_url, nd.F_CreatorTime,
                nd.APItype, nd.news_category
         FROM news_detail nd
         WHERE nd.APItype = '企查查'
         AND (
           -- 类别为荣誉奖项（14004对应的中文类别）
           nd.news_category = '荣誉奖项'
           OR
           -- 或者关键词中包含荣誉奖项相关关键词（JSON格式或普通文本）
           (
             nd.keywords LIKE '%"荣誉"%'
             OR nd.keywords LIKE '%"奖项"%'
             OR nd.keywords LIKE '%"获奖"%'
             OR nd.keywords LIKE '%"榜单"%'
             OR nd.keywords LIKE '%荣誉%'
             OR nd.keywords LIKE '%奖项%'
             OR nd.keywords LIKE '%获奖%'
             OR nd.keywords LIKE '%榜单%'
             OR nd.title LIKE '%荣誉%'
             OR nd.title LIKE '%奖项%'
             OR nd.title LIKE '%获奖%'
             OR nd.title LIKE '%榜单%'
             OR nd.summary LIKE '%荣誉%'
             OR nd.summary LIKE '%奖项%'
             OR nd.summary LIKE '%获奖%'
             OR nd.summary LIKE '%榜单%'
             OR nd.news_abstract LIKE '%荣誉%'
             OR nd.news_abstract LIKE '%奖项%'
             OR nd.news_abstract LIKE '%获奖%'
             OR nd.news_abstract LIKE '%榜单%'
           )
         )
         AND nd.F_CreatorTime >= ? 
         AND nd.F_CreatorTime < ?
         AND nd.F_DeleteMark = 0
         -- 过滤掉摘要和正文都为空的数据
         AND (
           (nd.news_abstract IS NOT NULL AND nd.news_abstract != '')
           OR (nd.summary IS NOT NULL AND nd.summary != '')
           OR (nd.content IS NOT NULL AND nd.content != '')
         )
         ORDER BY nd.public_time DESC`,
        [from, to]
      );
      
      console.log(`[邮件发送] 查询到 ${honorAwardNews.length} 条荣誉奖项相关的企查查新闻（基于创建时间）`);
      
      // 合并新闻列表，去重（根据id）
      const existingIds = new Set(newsList.map(n => n.id));
      const additionalNews = honorAwardNews.filter(n => !existingIds.has(n.id));
      
      if (additionalNews.length > 0) {
        console.log(`[邮件发送] 添加 ${additionalNews.length} 条荣誉奖项新闻到推送列表`);
        newsList = [...newsList, ...additionalNews];
      } else {
        console.log(`[邮件发送] 荣誉奖项新闻已包含在现有列表中，无需额外添加`);
      }
    }
    
    // 即使没有数据，也发送邮件通知用户
    if (newsList.length === 0) {
      console.log(`用户 ${recipient.user_id} 今天没有获取到可见的舆情信息，将发送空数据通知邮件`);
    }
    
    // ========== 邮件发送前：摘要完整性按需检查/修复（不再整包重跑情绪与企业关联） ==========
    logWithTimestamp(`[邮件发送] ========== 检查是否需要摘要完整性修复 ==========`);
    logWithTimestamp(`[邮件发送] 当前新闻数量: ${newsList.length}`);
    if (newsList.length > 0) {
      // 检查当前新闻列表的 entity_type 分布（修复前）
      const beforeReanalyzeStats = {};
      newsList.forEach(n => {
        const et = n.entity_type || '(NULL)';
        beforeReanalyzeStats[et] = (beforeReanalyzeStats[et] || 0) + 1;
      });
      logWithTimestamp(`[邮件发送] 摘要检查前的 entity_type 分布:`, JSON.stringify(beforeReanalyzeStats, null, 2));
      
      logWithTimestamp(`[邮件发送] ========== 开始摘要完整性检查/修复 ==========`);
      logWithTimestamp(`[邮件发送] 待检查新闻数量: ${newsList.length}`);
      
      const newsAnalysis = require('./newsAnalysis');
      const aiAnalysisCache = require('./aiAnalysisCache');
      
      let abstractOkCount = 0;
      let abstractFixedCount = 0;
      let abstractFailedCount = 0;
      let skippedCount = 0;

      const skipReanalyzeAccountNames = ['裁判文书', '法院公告', '送达公告', '开庭公告', '立案信息', '破产重整', '被执行人', '失信被执行人', '限制高消费', '行政处罚', '终本案件'];

      // 预加载额外公众号 ID/名称，用于识别第三方（发信时用库内 wewe 正文，禁止重爬）
      const additionalIdSet = new Set();
      const additionalNameSet = new Set();
      try {
        const addRows = await db.query(
          `SELECT wechat_account_id, account_name
           FROM additional_wechat_accounts
           WHERE F_DeleteMark = 0
             AND (
               (wechat_account_id IS NOT NULL AND wechat_account_id != '')
               OR (account_name IS NOT NULL AND TRIM(account_name) != '')
             )`
        );
        for (const r of addRows || []) {
          const id = r.wechat_account_id != null ? String(r.wechat_account_id).trim() : '';
          const name = r.account_name != null ? String(r.account_name).trim() : '';
          if (id) additionalIdSet.add(id);
          if (name) additionalNameSet.add(name);
        }
      } catch (e) {
        warnWithTimestamp(`[邮件发送] 预加载额外公众号失败: ${e.message}`);
      }

      for (const news of newsList) {
        try {
          // 2小时内刚处理过（含摘要修复）则跳过，避免多封邮件重复调模型
          if (await aiAnalysisCache.isRecentlyAnalyzed(news.id)) {
            skippedCount++;
            logWithTimestamp(`[邮件发送] ⏭️ 新闻 ${news.id} 在2小时内已处理过，跳过摘要检查`);
            continue;
          }

          // 上海国际诉讼类仅拼接入库：不调 AI
          if (skipReanalyzeAccountNames.includes(news.account_name) && (news.APItype === '上海国际' || news.APItype === '上海国际集团')) {
            skippedCount++;
            logWithTimestamp(`[邮件发送] ⏭️ 新闻 ${news.id} 为仅拼接入库数据(${news.account_name})，跳过摘要检查`);
            continue;
          }
          
          logWithTimestamp(`[邮件发送] 正在检查摘要: ${news.id} - ${news.title?.substring(0, 50)}`);
          
          const fullNewsItems = await db.query(
            'SELECT F_Id, title, content, source_url, enterprise_full_name, wechat_account, account_name, news_abstract, summary, news_sentiment, keywords, APItype FROM news_detail WHERE F_Id = ?',
            [news.id]
          );
          
          if (fullNewsItems.length === 0) {
            logWithTimestamp(`[邮件发送] ⚠️ 新闻 ${news.id} 不存在，跳过摘要检查`);
            continue;
          }
          
          const newsItem = fullNewsItems[0];
          const wid = newsItem.wechat_account != null ? String(newsItem.wechat_account).trim() : '';
          const an = newsItem.account_name != null ? String(newsItem.account_name).trim() : '';
          const isAdditionalAccount = (wid && additionalIdSet.has(wid)) || (an && additionalNameSet.has(an));
          // 第三方：额外号且未挂企业 → 用库内 wewe 全文重写，禁止 URL 重爬
          const isThirdParty =
            isAdditionalAccount &&
            !(newsItem.enterprise_full_name && String(newsItem.enterprise_full_name).trim());

          const result = await newsAnalysis.ensureAbstractCompleteForEmail(newsItem, {
            isThirdParty,
            allowRefetch: !isThirdParty
          });

          if (result.action === 'ok') {
            abstractOkCount++;
            await aiAnalysisCache.recordAnalysis(news.id);
            logWithTimestamp(`[邮件发送] ✓ 新闻 ${news.id} 摘要完整，无需修复 (${result.reason})${isThirdParty ? ' [第三方]' : ''}`);
          } else if (result.action === 'fixed') {
            abstractFixedCount++;
            await aiAnalysisCache.recordAnalysis(news.id);
            if (result.abstract) {
              news.news_abstract = result.abstract;
            }
            logWithTimestamp(`[邮件发送] ✓ 新闻 ${news.id} 摘要已修复 (${result.reason})${isThirdParty ? ' [第三方·库内全文]' : ''}`);
          } else if (result.action === 'skipped') {
            skippedCount++;
            await aiAnalysisCache.recordAnalysis(news.id);
            logWithTimestamp(`[邮件发送] ⏭️ 新闻 ${news.id} ${result.reason}`);
          } else {
            abstractFailedCount++;
            logWithTimestamp(`[邮件发送] ✗ 新闻 ${news.id} 摘要处理失败: ${result.reason}`);
          }
          
          // 轻量路径仍控制频率，避免判定+修复连打
          await new Promise(resolve => setTimeout(resolve, 300));
        } catch (error) {
          abstractFailedCount++;
          errorWithTimestamp(`[邮件发送] ✗ 新闻 ${news.id} 摘要检查出错: ${error.message}`);
        }
      }
      
      if (skippedCount > 0) {
        logWithTimestamp(`[邮件发送] ⏭️ 跳过 ${skippedCount} 条（缓存/诉讼类/反爬终态）`);
      }
      
      logWithTimestamp(`[邮件发送] 摘要检查完成: 完整 ${abstractOkCount} 条, 已修复 ${abstractFixedCount} 条, 失败 ${abstractFailedCount} 条, 跳过 ${skippedCount} 条`);
      logWithTimestamp(`[邮件发送] ========== 摘要完整性检查结束 ==========`);
      
      // 摘要修复完成后，从数据库重新获取最新的新闻数据（包含entity_type、news_abstract）
      logWithTimestamp(`[邮件发送] 从数据库重新获取最新的新闻数据...`);
      normalizeNewsListIds(newsList);
      const newsIds = newsList.map(n => n.id || n.F_Id).filter(Boolean);
      if (newsIds.length > 0) {
        // 先测试查询一条新闻，确认 entity_type 是否有值
        const testNewsId = newsIds[0];
        const testQuery = await db.query(
          `SELECT F_Id, entity_type, enterprise_full_name 
           FROM news_detail 
           WHERE F_Id = ?`,
          [testNewsId]
        );
        if (testQuery.length > 0) {
          logWithTimestamp(`[邮件发送] 测试查询新闻 ${testNewsId}: entity_type="${testQuery[0].entity_type || '(NULL)'}" (类型: ${typeof testQuery[0].entity_type})`);
        }
        
        const placeholders = newsIds.map(() => '?').join(',');
        const refreshedNewsList = await db.query(
          `SELECT DISTINCT nd.F_Id AS id, nd.F_Id, nd.title, nd.enterprise_full_name, nd.news_sentiment, nd.keywords, 
                  nd.news_abstract, nd.summary, nd.content, nd.public_time, nd.account_name, nd.wechat_account, nd.source_url, nd.F_CreatorTime,
                  nd.APItype, nd.news_category, nd.entity_type, 
                  nd.fund, nd.sub_fund
           FROM news_detail nd
           WHERE nd.F_Id IN (${placeholders})
           AND nd.F_DeleteMark = 0`,
          newsIds
        );
        normalizeNewsListIds(refreshedNewsList);
        
        logWithTimestamp(`[邮件发送] 重新获取到 ${refreshedNewsList.length} 条新闻数据`);
        
        // 检查重新获取的数据是否包含fund和sub_fund字段
        if (refreshedNewsList.length > 0) {
          const firstRefreshed = refreshedNewsList[0];
          logWithTimestamp(`[邮件发送] ========== 检查重新获取的数据 ==========`);
          logWithTimestamp(`[邮件发送] 重新获取的第一条新闻ID: ${firstRefreshed.id}`);
          logWithTimestamp(`[邮件发送] 重新获取的第一条新闻字段:`, Object.keys(firstRefreshed).join(', '));
          logWithTimestamp(`[邮件发送] 重新获取的第一条新闻包含fund字段: ${'fund' in firstRefreshed}, 包含sub_fund字段: ${'sub_fund' in firstRefreshed}`);
          
          // 直接查询数据库验证
          const testQuery = await db.query(
            `SELECT F_Id, fund, sub_fund FROM news_detail WHERE F_Id = ?`,
            [firstRefreshed.id]
          );
          if (testQuery.length > 0) {
            logWithTimestamp(`[邮件发送] 数据库直接查询，ID=${firstRefreshed.id}, fund="${testQuery[0].fund || '(NULL)'}", sub_fund="${testQuery[0].sub_fund || '(NULL)'}"`);
          }
          
          if ('fund' in firstRefreshed) {
            logWithTimestamp(`[邮件发送] 重新获取的第一条新闻fund值: "${firstRefreshed.fund || '(NULL)'}"`);
          }
          if ('sub_fund' in firstRefreshed) {
            logWithTimestamp(`[邮件发送] 重新获取的第一条新闻sub_fund值: "${firstRefreshed.sub_fund || '(NULL)'}"`);
          }
          
          // 如果缺少字段，手动补充
          if (!('fund' in firstRefreshed)) {
            logWithTimestamp(`[邮件发送] ⚠️ 重新获取的数据缺少fund和sub_fund字段，手动补充...`);
            const fundData = await db.query(
              `SELECT F_Id, fund, sub_fund FROM news_detail WHERE F_Id IN (${placeholders})`,
              newsIds
            );
            
            const fundMap = {};
            fundData.forEach(item => {
              fundMap[item.F_Id ?? item.id] = {
                fund: item.fund || null,
                sub_fund: item.sub_fund || null
              };
            });
            
            refreshedNewsList.forEach(news => {
              if (fundMap[news.id]) {
                news.fund = fundMap[news.id].fund;
                news.sub_fund = fundMap[news.id].sub_fund;
              } else {
                news.fund = null;
                news.sub_fund = null;
              }
            });
            
            logWithTimestamp(`[邮件发送] ✓ 已手动补充fund和sub_fund字段`);
          }
          logWithTimestamp(`[邮件发送] ========== 检查结束 ==========`);
        }
        
        // 记录entity_type信息（用于调试）
        if (refreshedNewsList.length > 0) {
          const entityTypeStats = {};
          refreshedNewsList.forEach(n => {
            const et = n.entity_type || '(NULL)';
            entityTypeStats[et] = (entityTypeStats[et] || 0) + 1;
          });
          logWithTimestamp(`[邮件发送] 重新获取的新闻entity_type统计:`, JSON.stringify(entityTypeStats, null, 2));
          
          // 显示前5条新闻的详细信息
          refreshedNewsList.slice(0, 5).forEach((n, index) => {
            logWithTimestamp(`[邮件发送] 重新获取的新闻 ${index + 1}: ID=${n.id}, entity_type="${n.entity_type || '(NULL)'}" (类型: ${typeof n.entity_type}), enterprise="${n.enterprise_full_name?.substring(0, 30)}"`);
            // 检查对象是否包含 entity_type 属性
            logWithTimestamp(`[邮件发送]   对象属性检查: hasOwnProperty('entity_type')=${n.hasOwnProperty('entity_type')}, 'entity_type' in n=${'entity_type' in n}`);
          });
        }
        
        // 重要：更新 newsList 引用
        logWithTimestamp(`[邮件发送] 更新 newsList 引用，从 ${newsList.length} 条更新为 ${refreshedNewsList.length} 条`);
        newsList = refreshedNewsList;
        // AI 重取后再次并入司法诉讼，避免仅拼接入库数据在重取链路中丢失
        const mergeUserId = (recipient.user_role === 'admin' || recipient.role === 'admin') ? null : recipient.user_id;
        newsList = await mergeShanghaiLitigationIntoNewsList(newsList, { userId: mergeUserId });
        newsList = await applyRecipientAdditionalAccountTagFilter(newsList, recipient);
        
        // 验证更新后的 newsList
        if (newsList.length > 0) {
          const afterUpdateStats = {};
          newsList.forEach(n => {
            const et = n.entity_type || '(NULL)';
            afterUpdateStats[et] = (afterUpdateStats[et] || 0) + 1;
          });
          logWithTimestamp(`[邮件发送] 更新后的 newsList entity_type 分布:`, JSON.stringify(afterUpdateStats, null, 2));
        }
      }
    }
    
    // 发信前补查：合并任务执行期间新入库的今日新闻，缓解「同步稍晚于发信」竞态
    try {
      const lateNews = await getUserVisibleYesterdayNews(recipient.user_id, recipient, true);
      const existingIds = new Set(newsList.map((n) => n.id || n.F_Id).filter(Boolean));
      const added = [];
      for (const n of lateNews || []) {
        const id = n.id || n.F_Id;
        if (!id || existingIds.has(id)) continue;
        n.id = id;
        added.push(n);
        existingIds.add(id);
      }
      if (added.length > 0) {
        logWithTimestamp(`[邮件发送] 发信前补查新增 ${added.length} 条今日入库新闻（防同步竞态）`);
        newsList = [...newsList, ...added];
        newsList = await applyRecipientAdditionalAccountTagFilter(newsList, recipient);
      } else {
        logWithTimestamp(`[邮件发送] 发信前补查：无新增今日入库新闻`);
      }
    } catch (lateErr) {
      warnWithTimestamp(`[邮件发送] 发信前补查失败（不影响主流程）: ${lateErr.message}`);
    }

    // 按收件所属应用加载邮件配置（与「邮件发送配置」页一致，发件人名称区分应用）
    const emailConfig = await getEmailConfigForRecipient(recipient);
    
    // 过滤新闻：根据收件配置的企查查类别编码进行过滤
    logWithTimestamp(`[邮件发送] ========== 摘要检查后，重新应用企查查类别过滤 ==========`);
    logWithTimestamp(`[邮件发送] 摘要检查后的新闻数量: ${newsList.length}`);
    
    // 检查过滤前的 entity_type 分布
    if (newsList.length > 0) {
      const beforeCategoryFilterStats = {};
      newsList.forEach(n => {
        const et = n.entity_type || '(NULL)';
        beforeCategoryFilterStats[et] = (beforeCategoryFilterStats[et] || 0) + 1;
      });
      logWithTimestamp(`[邮件发送] 类别过滤前的 entity_type 分布:`, JSON.stringify(beforeCategoryFilterStats, null, 2));
    }
    if (newsList.length > 0) {
      logWithTimestamp(`[邮件发送] 重新分析后的新闻类别详情（前5条）:`, newsList.slice(0, 5).map(n => ({
        id: n.id,
        title: n.title?.substring(0, 30),
        APItype: n.APItype || '(NULL)',
        news_category: n.news_category || '(NULL)',
        enterprise_full_name: n.enterprise_full_name || '(NULL)'
      })));
    }
    // 检查过滤前的 newsList 的 entity_type 分布
    if (newsList.length > 0) {
      const beforeFilterStats = {};
      newsList.forEach(n => {
        const et = n.entity_type || '(NULL)';
        beforeFilterStats[et] = (beforeFilterStats[et] || 0) + 1;
      });
      logWithTimestamp(`[邮件发送] filterNewsByCategory 过滤前的 entity_type 分布:`, JSON.stringify(beforeFilterStats, null, 2));
      
      // 检查第一条新闻的详细信息
      const firstNews = newsList[0];
      logWithTimestamp(`[邮件发送] filterNewsByCategory 过滤前的第一条新闻: ID=${firstNews.id}, entity_type="${firstNews.entity_type || '(NULL)'}" (类型: ${typeof firstNews.entity_type}), hasOwnProperty=${firstNews.hasOwnProperty('entity_type')}`);
    }
    
    const filteredNewsList = filterNewsByCategory(newsList, categoryCodes);
    logWithTimestamp(`[邮件发送] 企查查类别过滤后: ${filteredNewsList.length} 条新闻`);
    
    // 检查过滤后的 filteredNewsList 的 entity_type 分布
    if (filteredNewsList.length > 0) {
      const afterFilterStats = {};
      filteredNewsList.forEach(n => {
        const et = n.entity_type || '(NULL)';
        afterFilterStats[et] = (afterFilterStats[et] || 0) + 1;
      });
      logWithTimestamp(`[邮件发送] filterNewsByCategory 过滤后的 entity_type 分布:`, JSON.stringify(afterFilterStats, null, 2));
      
      // 检查第一条新闻的详细信息
      const firstNews = filteredNewsList[0];
      logWithTimestamp(`[邮件发送] filterNewsByCategory 过滤后的第一条新闻: ID=${firstNews.id}, entity_type="${firstNews.entity_type || '(NULL)'}" (类型: ${typeof firstNews.entity_type}), hasOwnProperty=${firstNews.hasOwnProperty('entity_type')}`);
    }
    if (filteredNewsList.length < newsList.length) {
      const filteredOut = newsList.filter(n => {
        const isQichacha = n.APItype === '企查查' || n.APItype === 'qichacha';
        if (!isQichacha) return false; // 非企查查新闻不会被类别过滤过滤掉
        const categoryCode = n.news_category ? String(n.news_category).trim() : '';
        const isInFiltered = filteredNewsList.some(fn => fn.id === n.id);
        return !isInFiltered;
      });
      if (filteredOut.length > 0) {
        logWithTimestamp(`[邮件发送] ⚠️ 被类别过滤过滤掉的企查查新闻（${filteredOut.length}条）:`, filteredOut.map(n => ({
          id: n.id,
          title: n.title?.substring(0, 50),
          news_category: n.news_category || '(NULL)',
          enterprise_full_name: n.enterprise_full_name || '(NULL)'
        })));
      }
    }
    
    // 预先获取所有额外公众号的ID列表（用于后续过滤判断）
    let additionalAccountIdsSet = new Set();
    try {
      const additionalAccounts = await db.query(
        `SELECT DISTINCT wechat_account_id 
         FROM additional_wechat_accounts 
         WHERE send_email = 1 
         AND wechat_account_id IS NOT NULL 
         AND wechat_account_id != ''
         AND F_DeleteMark = 0`
      );
      additionalAccounts.forEach(acc => {
        if (acc.wechat_account_id) {
          additionalAccountIdsSet.add(acc.wechat_account_id);
        }
      });
      logWithTimestamp(`[邮件发送] 预先获取可发信额外公众号ID列表，共 ${additionalAccountIdsSet.size} 个`);
    } catch (err) {
      warnWithTimestamp(`[邮件发送] 获取额外公众号列表失败: ${err.message}`);
    }
    
    // 重新应用最终过滤逻辑（过滤掉不满足发送邮件条件的数据）
    logWithTimestamp(`[邮件发送] ========== 重新应用最终过滤逻辑 ==========`);
    logWithTimestamp(`[邮件发送] 摘要检查后新闻数: ${newsList.length}, 企查查类别过滤后: ${filteredNewsList.length}`);
    
    // 使用finalNewsList的过滤逻辑再次过滤
    const beforeFinalFilterCount = filteredNewsList.length;
    const finalFilteredNewsList = filteredNewsList.filter(news => {
      // 检查标题（标题是必需的）
      if (!news.title || news.title.trim() === '') {
        return false;
      }
      
      // 检查企业全称（额外公众号的新闻可能没有企业名称）
      const enterpriseName = news.enterprise_full_name;
      const hasEnterpriseName = enterpriseName && enterpriseName.trim() !== '';
      
      // 对于没有企业名称的新闻，检查是否是额外公众号的新闻
      if (!hasEnterpriseName) {
        const isAdditionalAccountNews = news.wechat_account && additionalAccountIdsSet.has(news.wechat_account);
        if (!isAdditionalAccountNews) {
          // 非额外公众号的新闻，企业全称是必需的
          return false;
        }
      }
      
      // 检查 news_abstract 字段（AI提取的摘要）
      const hasAbstract = news.news_abstract && news.news_abstract.trim() !== '';
      // 检查 summary 字段（原始摘要，新榜数据使用此字段）
      const hasSummary = news.summary && news.summary.trim() !== '';
      // 检查 content 字段（正文）
      const hasContent = news.content && news.content.trim() !== '';
      
      // 判断数据源类型
      const isQichacha = news.APItype === '企查查' || news.APItype === 'qichacha';
      const isXinbang = news.APItype === '新榜' || !news.APItype || (!isQichacha);
      
      if (isXinbang) {
        // 新榜新闻：只要有摘要（news_abstract 或 summary）即可推送
        return (hasAbstract || hasSummary) && passShanghaiInternationalTimeWindow(news);
      } else {
        // 企查查新闻：有摘要（news_abstract）或正文即可推送
        return (hasAbstract || hasContent) && passShanghaiInternationalTimeWindow(news);
      }
    });
    
    const afterFinalFilterCount = finalFilteredNewsList.length;
    const finalFilteredCount = beforeFinalFilterCount - afterFinalFilterCount;
    if (finalFilteredCount > 0) {
      logWithTimestamp(`[邮件发送] 最终过滤掉 ${finalFilteredCount} 条不满足发送邮件条件的数据，剩余 ${afterFinalFilterCount} 条`);
    }
    logWithTimestamp(`[邮件发送] ========== 最终过滤完成 ==========`);
    
    // 检查最终过滤后的新闻列表的 entity_type 分布（用于调试）
    logWithTimestamp(`[邮件发送] ========== 最终过滤后的新闻 entity_type 分布 ==========`);
    const entityTypeDistribution = {};
    finalFilteredNewsList.forEach(news => {
      const et = news.entity_type || '(NULL)';
      entityTypeDistribution[et] = (entityTypeDistribution[et] || 0) + 1;
    });
    logWithTimestamp(`[邮件发送] entity_type 分布:`, JSON.stringify(entityTypeDistribution, null, 2));
    
    // 显示前5条新闻的 entity_type 信息
    finalFilteredNewsList.slice(0, 5).forEach((news, index) => {
      logWithTimestamp(`[邮件发送] 新闻 ${index + 1}: ID=${news.id}, entity_type="${news.entity_type || '(NULL)'}", enterprise="${news.enterprise_full_name?.substring(0, 30)}"`);
    });
    logWithTimestamp(`[邮件发送] ========== entity_type 分布检查结束 ==========`);

    // 按企业做标题/摘要语义相似度去重：同一企业内若存在相似度>=50%的新闻，只保留按 title、account_name、wechat_account 倒序的第一条
    let newsListToSend = finalFilteredNewsList;
    if (finalFilteredNewsList.length > 1) {
      logWithTimestamp(`[邮件发送] ========== 开始语义相似度去重 ==========`);
      newsListToSend = await deduplicateNewsBySemanticSimilarity(finalFilteredNewsList, '[邮件发送]');
      logWithTimestamp(`[邮件发送] ========== 语义相似度去重结束，将发送 ${newsListToSend.length} 条 ==========`);
    }

    // 发信前再套一层第三方标签过滤，防止 AI 重取/补查后漏网
    newsListToSend = await applyRecipientAdditionalAccountTagFilter(newsListToSend, recipient);
    
    // 发送邮件（包含Excel附件），使用最终过滤并去重后的新闻列表
    await sendNewsEmailWithExcel(recipient, emailConfig, newsListToSend);
    
    console.log(`✓ 邮件发送任务完成: 收件管理配置 ${recipientId}`);
  } catch (error) {
    console.error(`✗ 邮件发送任务失败: 收件管理配置 ${recipientId}`, error);
    throw error;
  }
}

/**
 * 根据发送频率和时间生成cron表达式
 */
function generateCronExpression(sendFrequency, sendTime) {
  // sendTime格式: HH:mm:ss
  const [hours, minutes] = sendTime.split(':');
  
  switch (sendFrequency) {
    case 'daily':
      // 每天在指定时间执行
      return `${minutes} ${hours} * * *`;
    case 'weekly':
      // 每周一在指定时间执行
      return `${minutes} ${hours} * * 1`;
    case 'monthly':
      // 每月1号在指定时间执行
      return `${minutes} ${hours} 1 * *`;
    default:
      // 默认每天执行
      return `${minutes} ${hours} * * *`;
  }
}

/**
 * 更新所有定时任务（根据收件管理配置）
 */
async function updateScheduledTasks() {
  try {
    console.log('更新邮件发送定时任务...');
    
    // 停止所有现有任务
    scheduledTasks.forEach((task, recipientId) => {
      if (task && task.destroy) {
        task.destroy();
      }
      scheduledTasks.delete(recipientId);
    });
    
    // 获取所有启用的收件管理配置
    const recipients = await db.query(
      `SELECT rm.*, rm.F_Id AS id, u.account as user_account
       FROM recipient_management rm
       LEFT JOIN users u ON rm.user_id = u.F_Id
       WHERE rm.is_active = 1 
       AND rm.F_DeleteMark = 0`,
      []
    );
    
    console.log(`找到 ${recipients.length} 个启用的收件管理配置`);
    
    // 为每个配置创建定时任务
    for (const recipient of recipients) {
      try {
        let cronExpression = null;
        let cronSource = '';
        
        // 优先使用 cron_expression 字段
        if (recipient.cron_expression && recipient.cron_expression.trim()) {
          // 将7字段的Quartz Cron转换为6字段的node-cron
          cronExpression = convertQuartzCronToNodeCron(recipient.cron_expression);
          cronSource = 'cron_expression';
          
          if (!cronExpression) {
            console.warn(`收件管理配置 ${recipient.id} 的 cron_expression 格式无效: ${recipient.cron_expression}`);
            // 如果转换失败，尝试使用旧的字段
            if (recipient.send_frequency && recipient.send_time) {
              cronExpression = generateCronExpression(recipient.send_frequency, recipient.send_time);
              cronSource = 'send_frequency/send_time (fallback)';
            }
          }
        } else if (recipient.send_frequency && recipient.send_time) {
          // 向后兼容：使用旧的 send_frequency 和 send_time
          cronExpression = generateCronExpression(recipient.send_frequency, recipient.send_time);
          cronSource = 'send_frequency/send_time';
        }
        
        if (!cronExpression) {
          console.error(`收件管理配置 ${recipient.id} 没有有效的定时任务配置`);
          continue;
        }
        
        console.log(
          `为收件管理配置 ${recipient.id} 创建定时任务: ${cronExpression} (来源: ${cronSource})` +
          `, recipient_email=${recipient.recipient_email || '(空)'}, email_subject=${recipient.email_subject || '(空)'}`
        );
        console.log(
          `  - 原始配置: cron_expression=${recipient.cron_expression || '(空)'}, send_frequency=${recipient.send_frequency || '(空)'}, send_time=${recipient.send_time || '(空)'}` +
          `, recipient_email=${recipient.recipient_email || '(空)'}, email_subject=${recipient.email_subject || '(空)'}, user_account=${recipient.user_account || '(空)'}`
        );
        
        // 验证cron表达式
        if (!cron.validate(cronExpression)) {
          console.error(`收件管理配置 ${recipient.id} 的 cron 表达式无效: ${cronExpression}`);
          continue;
        }
        
        const task = cron.schedule(cronExpression, async () => {
          const { skipIfAppDisabled } = require('./appEnabled');
          if (await skipIfAppDisabled('news', '邮件定时任务')) return;
          console.log(`[定时任务] 收件管理配置 ${recipient.id} 触发，入队邮件发送`);
          try {
            await enqueueEmailTask(recipient.id, { source: 'cron', wait: false });
          } catch (e) {
            console.error(`[定时任务] 收件管理配置 ${recipient.id} 入队失败:`, e.message || e);
          }
        }, {
          scheduled: true,
          timezone: 'Asia/Shanghai'
        });
        
        scheduledTasks.set(recipient.id, task);
        console.log(`✓ 收件管理配置 ${recipient.id} 的定时任务已创建并启动`);
      } catch (error) {
        console.error(`创建定时任务失败 (收件管理配置 ${recipient.id}):`, error);
      }
    }
    
    console.log(`✓ 定时任务更新完成，共 ${scheduledTasks.size} 个任务`);
  } catch (error) {
    console.error('更新定时任务失败:', error);
  }
}

/**
 * 初始化定时任务（服务器启动时调用）
 */
async function initializeScheduledTasks() {
  await updateScheduledTasks();
}


module.exports = {
  updateScheduledTasks,
  initializeScheduledTasks,
  executeEmailTask,
  enqueueEmailTask,
  emailSendQueueSnapshot,
  sendNewsEmailWithExcel,
  getUserVisibleYesterdayNews,
  exportNewsToExcel,
  getYesterdayTimeRange,
  getEmailTimeRange,
  findPreviousWorkday,
  isWorkdayDate,
  filterNewsByCategory,
  deduplicateNewsBySemanticSimilarity,
  isHolidayContentTaggedNews,
  isChineseStatutoryHolidayNews,
  mergeShanghaiLitigationIntoNewsList,
  normalizeNewsListIds
};


