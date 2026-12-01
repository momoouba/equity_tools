const db = require('../../db');
const { sendMailWithConfig } = require('../sendMailWithConfig');
const { createShanghaiDate, formatDateOnly, addDaysCalendar, subtractOneBeijingCalendarDay } = require('./listingBeijingDate');
const { toSimplified, containsTraditional, normalizeCompanyName } = require('./zhconvUtils');
const {
  getListingMembershipLevelName,
  normalizeListingMailTypesByLevel,
  isAdminAccount,
  LISTING_LEVEL,
} = require('./listingAuth');
const { IPP_ORDER_BY_IPP } = require('./listingProjectProgressOrder');
const { dedupeIpoProjectProgressRowsForMail } = require('./listingProjectProgressDedupe');
const { syncNewShareCalendar, refreshFirstDayMetricsForRows } = require('./newShareService');

/** 同一报告日内多收件人只触发一次打新补齐 */
const newShareMailPreflightMemo = new Map();

function isIncompleteNewShareFirstDayRow(row) {
  if (!row) return true;
  const close = Number(row.first_day_close);
  const issue = Number(row.issue_price);
  const chgRaw = row.first_day_chg_pct;
  const chgMissing = chgRaw === null || chgRaw === undefined || String(chgRaw).trim() === '';
  if (!Number.isFinite(close) || close <= 0) return true;
  if (chgMissing) return true;
  if (!Number.isFinite(issue) || issue <= 0) return true;
  return false;
}

async function queryNewShareListedYesterdayRows(todayYmd) {
  return db.query(
    `SELECT stock_code, stock_name, DATE_FORMAT(public_date, '%Y-%m-%d') AS public_date,
            exchange, issue_price, first_day_close, first_day_chg_pct
     FROM ipo_new_share
     WHERE public_date IS NOT NULL
       AND DATE(public_date) = DATE_SUB(?, INTERVAL 1 DAY)
     ORDER BY stock_code ASC
     LIMIT 300`,
    [todayYmd]
  );
}

/**
 * IPO上市（昨日）行若缺首日收盘/涨幅/发行价：发信路径只做「定向指标补抓」，
 * 不再跑整段 syncNewShareCalendar（易拖到 10 分钟+，与晨间邮件/分析抢资源）。
 * 全量打新同步由 listing_data_config 定时任务承担；失败不阻断发信。
 *
 * 紧急回退：EMAIL_LISTING_FULL_PREFLIGHT=1 时恢复旧的全量补齐。
 */
async function ensureNewShareListedYesterdayMetrics(todayYmd, reportDay, rows) {
  const incomplete = (rows || []).filter(isIncompleteNewShareFirstDayRow);
  if (!incomplete.length) return rows || [];

  const memoKey = String(reportDay || todayYmd);
  let inflight = newShareMailPreflightMemo.get(memoKey);
  if (!inflight) {
    inflight = (async () => {
      const codes = incomplete.map((r) => r.stock_code).filter(Boolean);
      const allowFull =
        String(process.env.EMAIL_LISTING_FULL_PREFLIGHT || '').trim() === '1';

      if (allowFull) {
        console.warn(
          `[上市进展邮件] IPO上市（昨日）空字段，EMAIL_LISTING_FULL_PREFLIGHT=1 触发全量打新补齐 reportDay=${reportDay} incomplete=${incomplete.length} codes=${codes.join(',')}`
        );
        const issueAfter = subtractOneBeijingCalendarDay(todayYmd) || reportDay;
        const updateAfter = issueAfter;
        const to = formatDateOnly(addDaysCalendar(createShanghaiDate(new Date(`${todayYmd}T12:00:00+08:00`)), 14));
        try {
          const syncResult = await syncNewShareCalendar({
            from: todayYmd,
            to,
            issueDateAfterExclusive: issueAfter,
            updateDateAfterExclusive: updateAfter,
            listingDateLookbackDays: 14,
            triggerType: 'email-preflight',
            skipFullNameBackfill: true,
            logTag: '[上市进展邮件][打新补齐]',
          });
          console.log('[上市进展邮件] 打新日历补齐完成', {
            reportDay,
            dailyMetricsUpdated: Number(syncResult.dailyMetricsUpdated || 0),
            dailyMetricsFailed: Number(syncResult.dailyMetricsFailed || 0),
            inserted: Number(syncResult.inserted || 0),
            updated: Number(syncResult.updated || 0),
          });
        } catch (err) {
          console.warn(
            `[上市进展邮件] 打新日历补齐失败（继续定向重试） reportDay=${reportDay} err=${String(err.message || err).slice(0, 300)}`
          );
        }
      } else {
        console.warn(
          `[上市进展邮件] IPO上市（昨日）空字段，仅定向补抓首日指标（跳过全量打新同步） reportDay=${reportDay} incomplete=${incomplete.length} codes=${codes.join(',')}`
        );
      }

      let stillIncomplete = incomplete;
      try {
        const afterSync = await queryNewShareListedYesterdayRows(todayYmd);
        stillIncomplete = afterSync.filter(isIncompleteNewShareFirstDayRow);
      } catch (qErr) {
        stillIncomplete = incomplete;
        console.warn(`[上市进展邮件] 补齐前重查失败，沿用原空字段行: ${String(qErr.message || qErr).slice(0, 200)}`);
      }
      if (stillIncomplete.length) {
        const hkCodes = stillIncomplete
          .filter((r) => String(r.exchange || '').trim() === '港交所')
          .map((r) => r.stock_code);
        console.warn(
          `[上市进展邮件] 启动定向指标补抓 count=${stillIncomplete.length} hk=${hkCodes.join(',') || '-'}`
        );
        try {
          const retryResult = await refreshFirstDayMetricsForRows(stillIncomplete, {
            forceSkipEtnet: true,
            logTag: '[上市进展邮件][首日指标定向补抓]',
          });
          console.log('[上市进展邮件] 定向指标补抓完成', retryResult);
        } catch (retryErr) {
          console.warn(
            `[上市进展邮件] 定向指标补抓失败（仍继续发信） err=${String(retryErr.message || retryErr).slice(0, 300)}`
          );
        }
      }
    })();
    newShareMailPreflightMemo.set(memoKey, inflight);
    // 避免 Map 无限增长：保留最近几天
    if (newShareMailPreflightMemo.size > 8) {
      const oldest = newShareMailPreflightMemo.keys().next().value;
      newShareMailPreflightMemo.delete(oldest);
    }
  }
  await inflight;
  const afterRetry = await queryNewShareListedYesterdayRows(todayYmd);
  const complete = (afterRetry || []).filter((r) => !isIncompleteNewShareFirstDayRow(r));
  const dropped = (afterRetry || []).filter(isIncompleteNewShareFirstDayRow);
  if (dropped.length) {
    console.warn(
      `[上市进展邮件] IPO上市（昨日）缺首日收盘/涨幅（疑似延期上市），本日邮件跳过 count=${dropped.length} codes=${dropped
        .map((r) => r.stock_code)
        .filter(Boolean)
        .join(',') || '-'}`
    );
  }
  return complete;
}

async function isWorkdayForListingEmail(date) {
  const dateStr = formatDateOnly(date);
  try {
    const rows = await db.query(
      'SELECT is_workday FROM holiday_calendar WHERE holiday_date = ? AND F_DeleteMark = 0 LIMIT 1',
      [dateStr]
    );
    if (rows.length > 0) {
      return rows[0].is_workday === 1;
    }
  } catch (e) {
    console.warn('[上市进展邮件] 节假日查询失败:', e.message);
  }
  return true;
}

const HK_IPO_MAIL_EXCHANGES = new Set(['港交所', '香港联交所']);

/** IPO 审核邮件段落：港股繁简双行仅保留一条（默认简体行），避免重复列表 */
function dedupeHkIpoRowsForListingMail(rows) {
  const byKey = new Map();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const ex = String(r.exchange || '').trim();
    if (!HK_IPO_MAIL_EXCHANGES.has(ex)) continue;
    const dateStr = String(r.F_UpdateTime || '').slice(0, 10);
    const key = `${normalizeCompanyName(String(r.company || '').trim())}|${String(r.status || '').trim()}|${String(r.board || '').trim()}|${dateStr}|${ex}`;
    const prevIdx = byKey.get(key);
    if (prevIdx === undefined) {
      byKey.set(key, i);
      continue;
    }
    const prevRow = rows[prevIdx];
    const prevTrad = containsTraditional(String(prevRow.company || ''));
    const currTrad = containsTraditional(String(r.company || ''));
    let keepIdx = prevIdx;
    if (prevTrad && !currTrad) keepIdx = i;
    else if (!prevTrad && currTrad) keepIdx = prevIdx;
    else keepIdx = Math.min(prevIdx, i);
    byKey.set(key, keepIdx);
  }
  const hkChosen = new Set(byKey.values());
  return rows.filter((r, i) => {
    const ex = String(r.exchange || '').trim();
    if (!HK_IPO_MAIL_EXCHANGES.has(ex)) return true;
    return hkChosen.has(i);
  });
}

/** IPO 审核（昨日）邮件：排除「新上市/上市」，该状态已在「IPO上市（昨日）」中展示（港股为主） */
function filterNewlyListedFromIpoAuditMailRows(rows) {
  return rows.filter((r) => {
    const st = toSimplified(String(r.status || '').trim());
    return st !== '新上市' && st !== '上市';
  });
}

function listingMailForceSimplifiedField(val) {
  return toSimplified(String(val == null ? '' : val));
}

/** 底层项目进展：底层项目企业全称为繁体时保持库内原文，否则统一转为简体展示 */
function listingMailProjectProgressField(val, enterpriseUsesTraditional) {
  const s = String(val == null ? '' : val);
  if (enterpriseUsesTraditional) return s;
  return toSimplified(s);
}

function escapeHtml(s) {
  if (s == null) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDateYmdForEmail(val) {
  if (!val) return '';
  const s = String(val).trim();
  const m = s.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) {
    const mm = String(Number(m[2])).padStart(2, '0');
    const dd = String(Number(m[3])).padStart(2, '0');
    return `${m[1]}-${mm}-${dd}`;
  }
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function formatAmountForEmail(val) {
  if (val === null || val === undefined || val === '') return '-';
  const n = Number(val);
  if (!Number.isFinite(n)) return '-';
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** 预计募资规模（库内为亿元） */
function formatExpectedRaiseYiForEmail(val) {
  if (val === null || val === undefined || val === '') return '-';
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return '-';
  return `${n.toFixed(2)}亿`;
}

function formatPercentForEmail(val) {
  if (val === null || val === undefined || val === '') return '-';
  const n = Number(val);
  if (!Number.isFinite(n)) return '-';
  return `${(n * 100).toFixed(2)}%`;
}

function formatPercentNumberForEmail(val) {
  if (val === null || val === undefined || val === '') return '-';
  const n = Number(val);
  if (!Number.isFinite(n)) return '-';
  return `${n.toFixed(2)}%`;
}

const LISTING_CONTENT_TYPES = {
  LISTING_PROJECT_PROGRESS: 'listing_project_progress',
  LISTING_PROGRESS: 'listing_progress',
  LISTING_GUIDANCE: 'listing_guidance',
  OVERSEAS_FILING: 'overseas_filing',
  /** 上市日历（未来5天上市股票） */
  NEW_SHARE_UPCOMING: 'new_share_upcoming',
  /** 打新申购（本周） */
  NEW_SHARE_APPLY: 'new_share_apply',
  /** 上市首日表现（邮件「IPO上市（昨日）」） */
  NEW_SHARE_LISTED_YESTERDAY: 'new_share_listed_yesterday',
};

const LISTING_MAIL_TYPE_VALUES = [
  LISTING_CONTENT_TYPES.LISTING_PROJECT_PROGRESS,
  LISTING_CONTENT_TYPES.LISTING_PROGRESS,
  LISTING_CONTENT_TYPES.LISTING_GUIDANCE,
  LISTING_CONTENT_TYPES.OVERSEAS_FILING,
  LISTING_CONTENT_TYPES.NEW_SHARE_UPCOMING,
  LISTING_CONTENT_TYPES.NEW_SHARE_APPLY,
  LISTING_CONTENT_TYPES.NEW_SHARE_LISTED_YESTERDAY,
];

function parseListingMailTypes(raw) {
  if (!raw) return [LISTING_CONTENT_TYPES.LISTING_PROJECT_PROGRESS, LISTING_CONTENT_TYPES.LISTING_PROGRESS];
  let arr = raw;
  if (typeof arr === 'string') {
    try {
      arr = JSON.parse(arr);
    } catch {
      arr = [arr];
    }
  }
  if (!Array.isArray(arr)) arr = [arr];
  const expanded = [];
  for (const v of arr) {
    const s = String(v || '').trim();
    if (!s) continue;
    if (s === 'new_share') {
      expanded.push(LISTING_CONTENT_TYPES.NEW_SHARE_UPCOMING, LISTING_CONTENT_TYPES.NEW_SHARE_APPLY);
    } else {
      expanded.push(s);
    }
  }
  const set = new Set(expanded.filter((v) => LISTING_MAIL_TYPE_VALUES.includes(v)));
  if (!set.size) {
    set.add(LISTING_CONTENT_TYPES.LISTING_PROJECT_PROGRESS);
    set.add(LISTING_CONTENT_TYPES.LISTING_PROGRESS);
  }
  return Array.from(set);
}

function weekdayZh(dateObj) {
  const names = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  try {
    const formatter = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', weekday: 'short' });
    const short = formatter.format(dateObj);
    const idx = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(short);
    if (idx >= 0) return names[idx];
  } catch {
    /* fallback */
  }
  return names[dateObj.getDay()] || '';
}

function weekRangeMonFri(today) {
  const dow = today.getDay();
  const mondayOffset = dow === 0 ? -6 : 1 - dow;
  const mon = addDaysCalendar(today, mondayOffset);
  const fri = addDaysCalendar(mon, 4);
  return { mon: formatDateOnly(mon), fri: formatDateOnly(fri) };
}

/**
 * 收件管理定时任务：上市进展应用日报（无详情链接，两段结构）
 */
async function executeListingEmailDigest(recipient, options = {}) {
  const skipHolidayCheck = options.skipHolidayCheck !== false;
  if (skipHolidayCheck && recipient.skip_holiday === 1) {
    const ok = await isWorkdayForListingEmail(new Date());
    if (!ok) {
      console.log(`[上市进展邮件] 跳过节假日，收件配置 ${recipient.id}`);
      return;
    }
  }

  const ec = await db.query(
    `SELECT ec.F_Id AS id FROM email_config ec
     INNER JOIN applications a ON ec.app_id = a.F_Id
     WHERE BINARY a.app_name = BINARY ? LIMIT 1`,
    ['上市进展']
  );
  if (!ec.length) {
    throw new Error('未找到上市进展应用的邮件配置');
  }
  const emailConfigId = ec[0].id;

  const y = addDaysCalendar(createShanghaiDate(), -1);
  const reportDay = formatDateOnly(y);
  const today = createShanghaiDate();
  const todayYmd = formatDateOnly(today);
  const forceAdminByOperator =
    options.currentUser &&
    (isAdminAccount(options.currentUser.account) ||
      String(options.currentUser.role || '').trim().toLowerCase() === 'admin');
  const isRecipientAdmin =
    isAdminAccount(recipient.user_account) ||
    String(recipient.user_role || '').trim().toLowerCase() === 'admin';
  const listingLevelName =
    forceAdminByOperator || isRecipientAdmin
      ? LISTING_LEVEL.VIP
      : await getListingMembershipLevelName(recipient.user_id);
  const selectedTypes = normalizeListingMailTypesByLevel(
    parseListingMailTypes(recipient.listing_mail_types),
    listingLevelName
  );
  const includeListingProjectProgress = selectedTypes.includes(LISTING_CONTENT_TYPES.LISTING_PROJECT_PROGRESS);
  const includeListingProgress = selectedTypes.includes(LISTING_CONTENT_TYPES.LISTING_PROGRESS);
  const includeListingGuidance = selectedTypes.includes(LISTING_CONTENT_TYPES.LISTING_GUIDANCE);
  const includeOverseasFiling = selectedTypes.includes(LISTING_CONTENT_TYPES.OVERSEAS_FILING);
  const includeNewShareListedYesterday = selectedTypes.includes(
    LISTING_CONTENT_TYPES.NEW_SHARE_LISTED_YESTERDAY
  );
  const includeNewShareUpcoming = selectedTypes.includes(LISTING_CONTENT_TYPES.NEW_SHARE_UPCOMING);
  const includeNewShareApply = selectedTypes.includes(LISTING_CONTENT_TYPES.NEW_SHARE_APPLY);

  let ipp = [];
  let ipoExchangeYesterday = [];
  let ipoGuidanceYesterday = [];
  let ipoOverseasFiling = [];
  if (includeListingProjectProgress) {
    /** 报告日 reportDay = 发信日的前一自然日（北京）。
     * - ipo_progress 匹配行：仍按 F_UpdateTime 对齐 reportDay。
     * - 打新「昨日上市」行：以打新 public_date 对齐 reportDay（与 listingMatchRunner 写入一致）；无 public_date 时回退 f_update_time。
     * - 兼容历史脏数据：曾把 f_update_time 写成匹配执行日、与 public_date 不一致时，不以 f_update_time 误纳入。 */
    ipp = await db.query(
      `SELECT ipp.fund, ipp.sub, ipp.project_name, ipp.company, ipp.status, ipp.exchange, ipp.board, ipp.F_UpdateTime,
              ipp.inv_amount, ipp.residual_amount, ipp.ratio, ipp.ct_amount, ipp.ct_residual
       FROM ipo_project_progress ipp
       WHERE ipp.F_CreatorUserId = ?
         AND IFNULL(ipp.F_DeleteMark, 0) = 0
         AND (
           (
             ipp.new_share_row_id IS NULL
             AND DATE(ipp.F_UpdateTime) = ?
           )
           OR (
             ipp.new_share_row_id IS NOT NULL
             AND EXISTS (
               SELECT 1 FROM ipo_new_share ns
               WHERE ns.F_Id = ipp.new_share_row_id
                 AND (
                   (ns.public_date IS NOT NULL AND TRIM(ns.public_date) <> '' AND DATE(ns.public_date) = ?)
                   OR (
                     (ns.public_date IS NULL OR TRIM(ns.public_date) = '')
                     AND DATE(ipp.F_UpdateTime) = ?
                   )
                 )
             )
           )
         )
       ORDER BY ${IPP_ORDER_BY_IPP}`,
      [recipient.user_id, reportDay, reportDay, reportDay]
    );
    ipp = dedupeIpoProjectProgressRowsForMail(ipp);
  }
  if (includeListingProgress) {
    // 独立查询 IPO 审核数据，不依赖 ipo_project_progress 匹配表。
    // 「昨日」按交易所分流：
    // - 沪/深/北：receive_date（时间轴状态业务日）；勿用 timeline_confirmed_at（抓取确认时刻）以免重抓误报。
    // - 港交所：F_UpdateTime（源数据业务日；同步按前一自然日写入，与辅导备案同类）。
    // 境外发行备案行（exchange 常为「香港联交所」）仅在「境内企业境外上市备案」板块展示，此处排除避免重复。
    ipoExchangeYesterday = await db.query(
      `SELECT F_Id, company, status, exchange, board, F_UpdateTime, project_name,
              DATE_FORMAT(receive_date, '%Y-%m-%d') AS receive_date
       FROM ipo_progress
       WHERE F_DeleteMark = 0
         AND COALESCE(timeline_confirmed, 1) = 1
         AND COALESCE(board, '') <> '境外发行备案'
         AND (
           (
             exchange IN ('北交所','深交所','上交所')
             AND receive_date IS NOT NULL
             AND DATE(receive_date) = ?
           )
           OR (
             exchange IN ('香港联交所','港交所')
             AND DATE(F_UpdateTime) = ?
           )
         )
       ORDER BY COALESCE(receive_date, F_UpdateTime) DESC, F_UpdateTime DESC
       LIMIT 300`,
      [reportDay, reportDay]
    );
    ipoExchangeYesterday = dedupeHkIpoRowsForListingMail(ipoExchangeYesterday);
    ipoExchangeYesterday = filterNewlyListedFromIpoAuditMailRows(ipoExchangeYesterday);
  }
  if (includeListingGuidance) {
    // 独立查询证监会辅导备案数据，不依赖 ipo_project_progress 匹配表
    ipoGuidanceYesterday = await db.query(
      `SELECT company, status, register_address, F_UpdateTime
       FROM ipo_progress
       WHERE F_DeleteMark = 0
         AND DATE(F_UpdateTime) = ?
         AND exchange = '证监会辅导备案'
       ORDER BY F_UpdateTime DESC
       LIMIT 200`,
      [reportDay]
    );
  }
  if (includeOverseasFiling) {
    /** 境外备案：每日发送，查询当天定时同步入库的记录（F_CreatorTime = 今天），与每日抓取最近工作日的策略对齐 */
    // 独立查询境外上市备案数据，不依赖 ipo_project_progress 匹配表
    ipoOverseasFiling = await db.query(
      `SELECT company, status, exchange, DATE_FORMAT(receive_date, '%Y-%m-%d') AS receive_date
       FROM ipo_progress
       WHERE F_DeleteMark = 0
         AND DATE(F_CreatorTime) = ?
         AND (exchange = '境外发行备案' OR board = '境外发行备案')
       ORDER BY receive_date DESC, F_UpdateTime DESC
       LIMIT 200`,
      [todayYmd]
    );
  }

  let nsApplyRows = [];
  let nsUpcomingListRows = [];
  let nsFirstDayRows = [];
  if (includeNewShareApply) {
    const dow = today.getDay();
    let applyFrom = null;
    let applyTo = null;
    if (dow === 1) {
      const { mon, fri } = weekRangeMonFri(today);
      applyFrom = mon;
      applyTo = fri;
    } else if (dow >= 2 && dow <= 4) {
      applyFrom = todayYmd;
      applyTo = todayYmd;
    }
    if (applyFrom && applyTo) {
      nsApplyRows = await db.query(
        `SELECT stock_code, stock_name, DATE_FORMAT(issue_date, '%Y-%m-%d') AS issue_date, issue_weekday, exchange,
                issue_price, limit_shares
         FROM ipo_new_share
         WHERE issue_date IS NOT NULL
           AND DATE(issue_date) BETWEEN ? AND ?
         ORDER BY issue_date ASC, stock_code ASC
         LIMIT 300`,
        [applyFrom, applyTo]
      );
    }
  }
  if (includeNewShareUpcoming) {
    nsUpcomingListRows = await db.query(
      `SELECT stock_code, stock_name,
              DATE_FORMAT(public_date, '%Y-%m-%d') AS public_date, exchange, issue_price,
              expected_raise_amount
       FROM ipo_new_share
       WHERE public_date IS NOT NULL
         AND DATE(public_date) >= ?
         AND DATE(public_date) < DATE_ADD(?, INTERVAL 5 DAY)
       ORDER BY public_date ASC, stock_code ASC
       LIMIT 500`,
      [todayYmd, todayYmd]
    );
  }
  if (includeNewShareListedYesterday) {
    nsFirstDayRows = await queryNewShareListedYesterdayRows(todayYmd);
    nsFirstDayRows = await ensureNewShareListedYesterdayMetrics(todayYmd, reportDay, nsFirstDayRows);
  }

  const tableBaseStyle =
    'width:100%;border-collapse:collapse;font-size:13px;table-layout:auto;border:1px solid #e5e6eb;background:#fff;';
  const thStyle =
    'background:#f2f3f5;color:#1d2129;text-align:left;padding:10px 8px;border:1px solid #e5e6eb;font-weight:600;';
  const tdStyle = 'padding:9px 8px;border:1px solid #e5e6eb;color:#1d2129;';
  const tdNumStyle = 'padding:9px 8px;border:1px solid #e5e6eb;color:#1d2129;text-align:right;';

  const part1Project =
    ipp.length === 0
      ? '<p style="margin:0 0 12px;color:#4e5969;">（前一日无匹配的底层项目上市进展记录）</p>'
      : `<table cellpadding="0" cellspacing="0" style="${tableBaseStyle}">
          <tr>
            <th style="${thStyle}">基金</th><th style="${thStyle}">子基金</th><th style="${thStyle}">项目简称</th><th style="${thStyle}">企业全称</th><th style="${thStyle}">审核状态</th><th style="${thStyle}">交易所</th><th style="${thStyle}">板块</th><th style="${thStyle}">投资成本</th><th style="${thStyle}">剩余成本</th><th style="${thStyle}">穿透权益占比</th><th style="${thStyle}">穿透投资成本</th><th style="${thStyle}">穿透剩余成本</th>
          </tr>
          ${ipp
            .map((r, i) => {
              const tradProj = containsTraditional(String(r.company || ''));
              return `<tr style="background:${i % 2 === 0 ? '#ffffff' : '#fafafa'};"><td style="${tdStyle}">${escapeHtml(listingMailProjectProgressField(r.fund, tradProj))}</td><td style="${tdStyle}">${escapeHtml(listingMailProjectProgressField(r.sub, tradProj))}</td><td style="${tdStyle}">${escapeHtml(listingMailProjectProgressField(r.project_name, tradProj))}</td><td style="${tdStyle}">${escapeHtml(listingMailProjectProgressField(r.company, tradProj))}</td><td style="${tdStyle}">${escapeHtml(listingMailProjectProgressField(r.status, tradProj))}</td><td style="${tdStyle}">${escapeHtml(listingMailProjectProgressField(r.exchange, tradProj))}</td><td style="${tdStyle}">${escapeHtml(listingMailProjectProgressField(r.board, tradProj))}</td><td style="${tdStyle}">${escapeHtml(formatAmountForEmail(r.inv_amount))}</td><td style="${tdStyle}">${escapeHtml(formatAmountForEmail(r.residual_amount))}</td><td style="${tdStyle}">${escapeHtml(formatPercentForEmail(r.ratio))}</td><td style="${tdStyle}">${escapeHtml(formatAmountForEmail(r.ct_amount))}</td><td style="${tdStyle}">${escapeHtml(formatAmountForEmail(r.ct_residual))}</td></tr>`;
            })
            .join('')}
        </table>`;

  const part2Exchange =
    ipoExchangeYesterday.length === 0
      ? '<p style="margin:0 0 12px;color:#4e5969;">（前一日无交易所上市进展更新记录）</p>'
      : `<table cellpadding="0" cellspacing="0" style="${tableBaseStyle}">
          <tr>
            <th style="${thStyle}">公司全称</th><th style="${thStyle}">项目简称</th><th style="${thStyle}">审核状态</th><th style="${thStyle}">交易所</th><th style="${thStyle}">板块</th>
          </tr>
          ${ipoExchangeYesterday
            .map(
              (r, i) =>
                `<tr style="background:${i % 2 === 0 ? '#ffffff' : '#fafafa'};"><td style="${tdStyle}">${escapeHtml(listingMailForceSimplifiedField(r.company))}</td><td style="${tdStyle}">${escapeHtml(listingMailForceSimplifiedField(r.project_name))}</td><td style="${tdStyle}">${escapeHtml(listingMailForceSimplifiedField(r.status))}</td><td style="${tdStyle}">${escapeHtml(listingMailForceSimplifiedField(r.exchange))}</td><td style="${tdStyle}">${escapeHtml(listingMailForceSimplifiedField(r.board))}</td></tr>`
            )
            .join('')}
        </table>`;

  const part2Guidance =
    ipoGuidanceYesterday.length === 0
      ? '<p style="margin:0 0 12px;color:#4e5969;">（前一日无证监会辅导备案更新记录）</p>'
      : `<table cellpadding="0" cellspacing="0" style="${tableBaseStyle}">
          <tr>
            <th style="${thStyle}">公司全称</th><th style="${thStyle}">审核状态</th>
          </tr>
          ${ipoGuidanceYesterday
            .map(
              (r, i) =>
                `<tr style="background:${i % 2 === 0 ? '#ffffff' : '#fafafa'};"><td style="${tdStyle}">${escapeHtml(r.company)}</td><td style="${tdStyle}">${escapeHtml(r.status)}</td></tr>`
            )
            .join('')}
        </table>`;

  const part2OverseasFiling =
    ipoOverseasFiling.length === 0
      ? '<p style="margin:0 0 12px;color:#4e5969;">（昨日无新增境外发行备案记录）</p>'
      : `<table cellpadding="0" cellspacing="0" style="${tableBaseStyle}">
          <tr>
            <th style="${thStyle}">公司全称</th><th style="${thStyle}">接收日期</th><th style="${thStyle}">审核状态</th><th style="${thStyle}">申请交易所</th>
          </tr>
          ${ipoOverseasFiling
            .map(
              (r, i) =>
                `<tr style="background:${i % 2 === 0 ? '#ffffff' : '#fafafa'};"><td style="${tdStyle}">${escapeHtml(r.company)}</td><td style="${tdStyle}">${escapeHtml(formatDateYmdForEmail(r.receive_date))}</td><td style="${tdStyle}">${escapeHtml(r.status)}</td><td style="${tdStyle}">${escapeHtml(r.exchange)}</td></tr>`
            )
            .join('')}
        </table>`;

  const newSharePart1 =
    nsApplyRows.length === 0
      ? '<p style="margin:0 0 12px;color:#4e5969;">（当前规则下无可发送的申购日历数据）</p>'
      : `<table cellpadding="0" cellspacing="0" style="${tableBaseStyle}">
          <tr>
            <th style="${thStyle}">股票代码</th><th style="${thStyle}">股票简称</th><th style="${thStyle}">申购日期</th><th style="${thStyle}">星期</th><th style="${thStyle}">交易所</th><th style="${thStyle}">发行价</th><th style="${thStyle}">申购上限</th>
          </tr>
          ${nsApplyRows
            .map(
              (r, i) =>
                `<tr style="background:${i % 2 === 0 ? '#ffffff' : '#fafafa'};"><td style="${tdStyle}">${escapeHtml(r.stock_code)}</td><td style="${tdStyle}">${escapeHtml(r.stock_name)}</td><td style="${tdStyle}">${escapeHtml(formatDateYmdForEmail(r.issue_date))}</td><td style="${tdStyle}">${escapeHtml(r.issue_weekday || weekdayZh(new Date(`${formatDateYmdForEmail(r.issue_date)}T00:00:00+08:00`)) || '-')}</td><td style="${tdStyle}">${escapeHtml(r.exchange)}</td><td style="${tdNumStyle}">${escapeHtml(formatAmountForEmail(r.issue_price))}</td><td style="${tdNumStyle}">${escapeHtml(formatAmountForEmail(r.limit_shares))}</td></tr>`
            )
            .join('')}
        </table>`;

  const newSharePart2 =
    nsUpcomingListRows.length === 0
      ? '<p style="margin:0 0 12px;color:#4e5969;">（无上市日期大于等于今日的数据）</p>'
      : `<table cellpadding="0" cellspacing="0" style="${tableBaseStyle}">
          <tr>
            <th style="${thStyle}">股票代码</th><th style="${thStyle}">股票简称</th><th style="${thStyle}">上市日期</th><th style="${thStyle}">交易所</th><th style="${thStyle}">发行价</th><th style="${thStyle}">预计募资规模</th>
          </tr>
          ${nsUpcomingListRows
            .map(
              (r, i) =>
                `<tr style="background:${i % 2 === 0 ? '#ffffff' : '#fafafa'};"><td style="${tdStyle}">${escapeHtml(r.stock_code)}</td><td style="${tdStyle}">${escapeHtml(r.stock_name)}</td><td style="${tdStyle}">${escapeHtml(formatDateYmdForEmail(r.public_date))}</td><td style="${tdStyle}">${escapeHtml(r.exchange)}</td><td style="${tdNumStyle}">${escapeHtml(formatAmountForEmail(r.issue_price))}</td><td style="${tdNumStyle}">${escapeHtml(formatExpectedRaiseYiForEmail(r.expected_raise_amount))}</td></tr>`
            )
            .join('')}
        </table>`;

  const newSharePart3 =
    nsFirstDayRows.length === 0
      ? '<p style="margin:0 0 12px;color:#4e5969;">（昨日无上市首日表现数据）</p>'
      : `<table cellpadding="0" cellspacing="0" style="${tableBaseStyle}">
          <tr>
            <th style="${thStyle}">股票代码</th><th style="${thStyle}">股票简称</th><th style="${thStyle}">上市日期</th><th style="${thStyle}">交易所</th><th style="${thStyle}">发行价</th><th style="${thStyle}">上市首日收盘价</th><th style="${thStyle}">首日涨幅</th>
          </tr>
          ${nsFirstDayRows
            .map(
              (r, i) =>
                `<tr style="background:${i % 2 === 0 ? '#ffffff' : '#fafafa'};"><td style="${tdStyle}">${escapeHtml(r.stock_code)}</td><td style="${tdStyle}">${escapeHtml(r.stock_name)}</td><td style="${tdStyle}">${escapeHtml(formatDateYmdForEmail(r.public_date))}</td><td style="${tdStyle}">${escapeHtml(r.exchange)}</td><td style="${tdNumStyle}">${escapeHtml(formatAmountForEmail(r.issue_price))}</td><td style="${tdNumStyle}">${escapeHtml(formatAmountForEmail(r.first_day_close))}</td><td style="${tdNumStyle}">${escapeHtml(formatPercentNumberForEmail(r.first_day_chg_pct))}</td></tr>`
            )
            .join('')}
        </table>`;

  const sectionNo = ['一', '二', '三', '四', '五', '六', '七'];
  let sectionIndex = 0;
  const renderSectionTitle = (title, color = '#00b42a') =>
    `<h3 style="margin:16px 0 10px;padding-left:10px;border-left:4px solid ${color};color:${color};">${sectionNo[sectionIndex++]}、${title}</h3>`;
  let listingSectionHtml = '';
  if (includeListingProjectProgress) {
    listingSectionHtml += `${renderSectionTitle('底层项目上市进展（昨日）', '#1677ff')}${part1Project}`;
  }
  if (includeNewShareListedYesterday) {
    listingSectionHtml += `${renderSectionTitle('IPO上市（昨日）', '#f53f3f')}${newSharePart3}`;
  }
  if (includeListingProgress) {
    listingSectionHtml += `${renderSectionTitle('IPO审核（昨日）', '#00b42a')}${part2Exchange}`;
  }
  if (includeListingGuidance) {
    listingSectionHtml += `${renderSectionTitle('证监会辅导备案（昨日）', '#ff7d00')}${part2Guidance}`;
  }
  if (includeOverseasFiling) {
    listingSectionHtml += `${renderSectionTitle('境内企业境外上市备案（昨日）', '#f7ba1e')}${part2OverseasFiling}`;
  }
  if (includeNewShareUpcoming) {
    listingSectionHtml += `${renderSectionTitle('上市日历（未来5天上市股票）', '#003a8c')}${newSharePart2}`;
  }
  if (includeNewShareApply) {
    listingSectionHtml += `${renderSectionTitle('打新申购（本周）', '#003a8c')}${newSharePart1}`;
  }

  const html = `
    <div style="font-family:Arial,'PingFang SC','Microsoft YaHei',sans-serif;line-height:1.6;color:#1d2129;background:#fff;">
      <h2 style="margin:0 0 12px 0;padding-bottom:10px;border-bottom:2px solid #4CAF50;">IPO 进展日报 - ${reportDay}</h2>
      ${listingSectionHtml}
    </div>
  `;

  const subject = (recipient.email_subject && String(recipient.email_subject).trim()) || `上市进展日报 ${reportDay}`;

  const mailLogMeta = {
    recipientId: recipient.id,
    userId: recipient.user_id,
    toEmail: recipient.recipient_email,
    subject,
    reportDay,
    selectedTypes,
    stats: {
      listingProjectProgressCount: ipp.length,
      listingProgressCount: ipoExchangeYesterday.length,
      listingGuidanceCount: ipoGuidanceYesterday.length,
      overseasFilingCount: ipoOverseasFiling.length,
      newShareApplyCount: nsApplyRows.length,
      newShareUpcomingCount: nsUpcomingListRows.length,
      newShareFirstDayCount: nsFirstDayRows.length,
    },
  };
  console.log('[上市进展邮件] 开始发送日报:', mailLogMeta);
  try {
    await sendMailWithConfig({
      emailConfigId,
      toEmail: recipient.recipient_email,
      subject,
      html,
      userId: recipient.user_id,
    });
    console.log('[上市进展邮件] 日报发送成功:', {
      recipientId: recipient.id,
      toEmail: recipient.recipient_email,
      subject,
      reportDay,
    });
  } catch (error) {
    console.error('[上市进展邮件] 日报发送失败:', {
      ...mailLogMeta,
      error: error.message,
    });
    throw error;
  }
}

module.exports = { executeListingEmailDigest };
