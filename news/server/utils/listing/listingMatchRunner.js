const db = require('../../db');
const { getApplicationIdByAppName } = require('../applicationIdResolve');
const {
  canonicalCompanyForMatchCross,
  companiesExactMatchForListing,
  isHkIpoExchange: isHkExchangeFromNormalize,
} = require('./listingCompanyNormalize');
const { containsTraditional } = require('./zhconvUtils');
const {
  createShanghaiDate,
  formatDateOnly,
  formatBeijingDateTime,
  addDaysCalendar,
} = require('./listingBeijingDate');

/** 同一底层项目 + 同一港股事件繁简双行时，优先保留与底层项目中英文全称书写一致的那条 IPO 进展行 */
function pickPreferredIpoProgressForProject(projectRow, ipRows) {
  if (!ipRows.length) return null;
  const projTrad = containsTraditional(String(projectRow.company || ''));
  if (projTrad) {
    const tradIps = ipRows.filter((ip) => containsTraditional(String(ip.company || '')));
    return tradIps[0] || ipRows[0];
  }
  const simpIps = ipRows.filter((ip) => !containsTraditional(String(ip.company || '')));
  return simpIps[0] || ipRows[0];
}

function deriveBoardFromNewShare(row) {
  const code = String(row.stock_code || '').trim();
  const exchange = String(row.exchange || '').trim();
  if (exchange === '\u5317\u4ea4\u6240') return '\u5317\u4ea4\u6240';
  if (exchange === '\u6e2f\u4ea4\u6240' || exchange === '\u9999\u6e2f\u8054\u4ea4\u6240') return '\u6e2f\u4ea4\u6240';
  if (exchange === '\u4e0a\u4ea4\u6240') {
    if (/^688/.test(code)) return '\u79d1\u521b\u677f';
    return '\u4e3b\u677f';
  }
  if (exchange === '\u6df1\u4ea4\u6240') {
    if (/^300/.test(code)) return '\u521b\u4e1a\u677f';
    return '\u4e3b\u677f';
  }
  return exchange || '\u5176\u4ed6';
}

/**
 * 打新「昨日上市」入库：仅企业全称与中/英披露全称在 canonical 后完全一致
 *（沪深北去括号精确；港股繁转简后精确），不用简称、不用模糊。
 */
function isNewShareMatch(projectRow, newShareRow) {
  const ex = String(newShareRow.exchange || '').trim();
  const proj = canonicalCompanyForMatchCross(projectRow.company, ex);
  if (!proj) {
    return {
      hit: false,
      score: 0,
      projectNameScore: 0,
      companyCnScore: 0,
      companyEnScore: 0,
    };
  }
  const cn = canonicalCompanyForMatchCross(newShareRow.enterprise_full_name_cn, ex);
  const en = canonicalCompanyForMatchCross(newShareRow.enterprise_full_name_en, ex);
  const companyCnScore = proj && cn && proj === cn ? 1 : 0;
  const companyEnScore = proj && en && proj === en ? 1 : 0;
  const hit = companyCnScore === 1 || companyEnScore === 1;
  const score = hit ? Math.max(companyCnScore, companyEnScore) : 0;

  return {
    hit,
    score: Math.round(score * 10000) / 10000,
    projectNameScore: 0,
    companyCnScore: Math.round(companyCnScore * 10000) / 10000,
    companyEnScore: Math.round(companyEnScore * 10000) / 10000,
  };
}

function normYmd(v) {
  if (v == null || v === '') return '';
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return formatDateOnly(v);
  }
  const raw = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) return formatDateOnly(parsed);
  return '';
}

/** 写入匹配快照的业务日：优先源行 F_UpdateTime 原值，保证与 ipo_progress 一致 */
function progressUpdateTimeForMatch(ip) {
  const v = ip?.F_UpdateTime;
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return formatBeijingDateTime(v);
  }
  const s = String(v || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    return s.length >= 19 ? s.slice(0, 19) : `${s.slice(0, 10)} 00:00:00`;
  }
  const ymd = normYmd(v);
  return ymd ? `${ymd} 00:00:00` : formatBeijingDateTime(new Date());
}

/** F_DeleteUserId 多为 VARCHAR(19)，系统标记须 ≤19 字符 */
const DELETE_UID_MATCH_EXACT = 'sys_match_exact';
const DELETE_UID_MATCH_DEDUPE = 'sys_match_dedupe';
const DELETE_UID_MATCH_CLEAN = 'sys_match_clean';
const DELETE_UID_MATCH_STALE = 'sys_match_stale';
const DELETE_UID_MATCH_RESYNC = 'sys_match_resync';

/**
 * 同一底层项目 + 同一 ipo_progress 行：已存在则跳过（增量幂等）。
 * 源行改过状态/业务日时，先把保留行回写到源行口径，并软删同项目同源行的多余快照。
 */
async function existsIpoProgressMatch(projectFId, progressRowId, updateTime, event = null) {
  const ymd = normYmd(updateTime);
  const rows = await db.query(
    `SELECT F_Id, status, board, exchange, DATE_FORMAT(F_UpdateTime, '%Y-%m-%d') AS ymd
     FROM ipo_project_progress
     WHERE IFNULL(F_DeleteMark, 0) = 0
       AND match_source = 'ipo_progress'
       AND ipo_project_f_id = ?
       AND ipo_progress_row_id = ?
     ORDER BY F_Id ASC`,
    [projectFId, progressRowId]
  );
  if (rows.length > 0) {
    const keep = rows[0];
    if (event) {
      const st = String(event.status || '').trim();
      const bd = String(event.board || '').trim();
      const ex = String(event.exchange || '').trim();
      const ut = progressUpdateTimeForMatch(event);
      const targetYmd = normYmd(ut) || ymd || keep.ymd;
      if (
        String(keep.status || '').trim() !== st ||
        String(keep.board || '').trim() !== bd ||
        String(keep.exchange || '').trim() !== ex ||
        String(keep.ymd || '') !== String(targetYmd || '')
      ) {
        await db.execute(
          `UPDATE ipo_project_progress
           SET status = ?, board = ?, exchange = ?, F_UpdateTime = ?
           WHERE F_Id = ? AND IFNULL(F_DeleteMark, 0) = 0`,
          [st, bd, ex, ut, keep.F_Id]
        );
      }
    }
    for (let i = 1; i < rows.length; i += 1) {
      await db.execute(
        `UPDATE ipo_project_progress
         SET F_DeleteMark = 1, F_DeleteTime = NOW(), F_DeleteUserId = ?
         WHERE F_Id = ? AND IFNULL(F_DeleteMark, 0) = 0`,
        [DELETE_UID_MATCH_STALE, rows[i].F_Id]
      );
    }
    return true;
  }
  if (!event || !ymd) return false;
  const eventRows = await db.query(
    `SELECT F_Id FROM ipo_project_progress
     WHERE IFNULL(F_DeleteMark, 0) = 0
       AND match_source = 'ipo_progress'
       AND ipo_project_f_id = ?
       AND DATE(F_UpdateTime) = ?
       AND TRIM(IFNULL(status, '')) = ?
       AND TRIM(IFNULL(board, '')) = ?
       AND TRIM(IFNULL(exchange, '')) = ?
     LIMIT 1`,
    [
      projectFId,
      ymd,
      String(event.status || '').trim(),
      String(event.board || '').trim(),
      String(event.exchange || '').trim(),
    ]
  );
  return eventRows.length > 0;
}

async function runNewShareMatchBatch({
  restrictProjectUserId = null,
  listingDataAppId = null,
  newShareStartDate = '',
  newShareEndDate = '',
  newShareLookbackDays = 0,
} = {}) {
  const today = createShanghaiDate();
  const todayYmd = formatDateOnly(today);
  const yesterdayYmd = formatDateOnly(addDaysCalendar(today, -1));
  let startYmd = normYmd(newShareStartDate);
  let endYmd = normYmd(newShareEndDate);
  if (!startYmd || !endYmd) {
    const lookback = Number(newShareLookbackDays || 0);
    if (Number.isFinite(lookback) && lookback > 1) {
      endYmd = yesterdayYmd;
      startYmd = formatDateOnly(addDaysCalendar(new Date(`${yesterdayYmd}T12:00:00+08:00`), -(Math.floor(lookback) - 1)));
    } else {
      startYmd = yesterdayYmd;
      endYmd = yesterdayYmd;
    }
  }
  if (startYmd > endYmd) {
    const tmp = startYmd;
    startYmd = endYmd;
    endYmd = tmp;
  }

  const newShareRows = await db.query(
    `SELECT F_Id, stock_code, stock_name, enterprise_full_name_cn, enterprise_full_name_en, exchange,
            DATE_FORMAT(public_date, '%Y-%m-%d') AS public_date
     FROM ipo_new_share
     WHERE public_date IS NOT NULL
       AND DATE(public_date) >= ?
       AND DATE(public_date) <= ?`,
    [startYmd, endYmd]
  );

  let projectSql = `SELECT *, F_Id AS id FROM ipo_project WHERE F_DeleteMark = 0`;
  const projectParams = [];
  if (restrictProjectUserId) {
    projectSql += ` AND F_CreatorUserId = ?`;
    projectParams.push(restrictProjectUserId);
  }
  if (listingDataAppId) {
    projectSql += ` AND data_app_id <=> ?`;
    projectParams.push(listingDataAppId);
  } else {
    projectSql += ` AND 1 = 0`;
  }
  projectSql += ` ORDER BY F_Id`;
  const projectRows = await db.query(projectSql, projectParams);
  console.log(
    `[listing-match][new-share] public_date=${startYmd}~${endYmd} new_share=${newShareRows.length} projects=${projectRows.length}` +
      (restrictProjectUserId ? ` user=${restrictProjectUserId}` : '') +
      (listingDataAppId ? ` listing_app_id=${listingDataAppId}` : '')
  );

  const now = new Date();
  let inserted = 0;
  let matchedPairs = 0;
  let skipped = 0;
  for (const ns of newShareRows) {
    const board = deriveBoardFromNewShare(ns);
    const listingYmd = normYmd(ns.public_date) || todayYmd;
    const updateAt = new Date(`${listingYmd}T00:00:00+08:00`);
    for (const p of projectRows) {
      const hitInfo = isNewShareMatch(p, ns);
      if (!hitInfo.hit) continue;
      matchedPairs += 1;
      // 与上市日对齐：避免「晚一天匹配」导致 f_update_time=写入日，进而在次日日报被误当作「昨日进展」
      const existing = await db.query(
        `SELECT F_Id
         FROM ipo_project_progress
         WHERE match_source = 'new_share'
           AND ipo_project_f_id = ?
           AND new_share_row_id = ?
         LIMIT 1`,
        [p.F_Id, ns.F_Id]
      );
      if (existing.length) {
        skipped += 1;
        continue;
      }
      await db.execute(
        `INSERT INTO ipo_project_progress (
          F_CreatorTime, F_CreatorUserId, ipo_project_f_id, ipo_progress_row_id,
          new_share_row_id, match_source, match_score,
          fund, sub, project_name, company,
          inv_amount, residual_amount, ratio, ct_amount, ct_residual,
          status, board, exchange, F_UpdateTime
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          now,
          p.F_CreatorUserId,
          p.F_Id,
          null,
          ns.F_Id,
          'new_share',
          Number(hitInfo.score.toFixed(4)),
          p.fund,
          p.sub,
          p.project_name,
          p.company,
          p.inv_amount,
          p.residual_amount,
          p.ratio,
          p.ct_amount,
          p.ct_residual,
          '\u6628\u65e5\u4e0a\u5e02',
          board,
          ns.exchange || '',
          updateAt,
        ]
      );
      inserted += 1;
    }
  }

  return {
    newShareCount: newShareRows.length,
    projectCount: projectRows.length,
    matchedPairs,
    inserted,
    skipped,
    publicDate: startYmd === endYmd ? startYmd : `${startYmd}~${endYmd}`,
    updateDate: todayYmd,
  };
}

async function backfillYesterdayListedStatus({ restrictProjectUserId = null, listingDataAppId = null }) {
  const listingId = listingDataAppId != null ? String(listingDataAppId).trim() : '';
  if (!listingId) {
    return { statusBackfilled: 0, sourceBackfilled: 0 };
  }

  const params1 = [];
  const params2 = [];
  let whereUser = '';
  if (restrictProjectUserId) {
    whereUser = ' AND ipp.F_CreatorUserId = ?';
    params1.push(restrictProjectUserId);
    params2.push(restrictProjectUserId);
  }
  const joinListing = ` INNER JOIN ipo_project p ON p.F_Id = ipp.ipo_project_f_id AND p.F_DeleteMark = 0 AND p.data_app_id <=> ? `;
  params1.unshift(listingId);
  params2.unshift(listingId);

  const result = await db.execute(
    `UPDATE ipo_project_progress ipp${joinListing}
     SET ipp.status = '\u6628\u65e5\u4e0a\u5e02'
     WHERE ipp.status != '\u6628\u65e5\u4e0a\u5e02'
       AND (
         ipp.match_source = 'new_share'
         OR ipp.new_share_row_id IS NOT NULL
         OR (ipp.ipo_progress_row_id IS NULL)
       )
       ${whereUser}`,
    params1
  );

  const sourceFixResult = await db.execute(
    `UPDATE ipo_project_progress ipp${joinListing}
     SET ipp.match_source = 'new_share'
     WHERE ipp.match_source != 'new_share'
       AND (
         ipp.new_share_row_id IS NOT NULL
         OR (ipp.ipo_progress_row_id IS NULL AND ipp.status = '\u6628\u65e5\u4e0a\u5e02')
       )
       ${whereUser}`,
    params2
  );

  return {
    statusBackfilled: Number(result?.affectedRows || 0),
    sourceBackfilled: Number(sourceFixResult?.affectedRows || 0),
  };
}

function isListingMatchSkipNewShareEnvOn() {
  const v = String(process.env.LISTING_MATCH_SKIP_NEW_SHARE || '').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes';
}

function isHkIpoExchange(exchange) {
  return isHkExchangeFromNormalize(exchange);
}

function attachProjectMatchKeys(projectRows) {
  for (const p of projectRows) {
    p._ccn = canonicalCompanyForMatchCross(p.company, '上交所');
    p._chk = canonicalCompanyForMatchCross(p.company, '港交所');
  }
}

function projectMatchKeys(p, exchange) {
  const hk = isHkIpoExchange(exchange);
  return {
    company: hk ? p._chk : p._ccn,
  };
}

/**
 * 软删历史误匹配：持仓全称与公开行全称在现行规则下已不能精确对齐的 ipo_progress 快照。
 * （例如曾用模糊把「立芯」对上「宸芯」）
 */
async function softDeleteNonExactCompanyMatches() {
  const rows = await db.query(
    `SELECT ipp.F_Id AS id, ipp.company AS project_company, ip.company AS progress_company, ip.exchange
     FROM ipo_project_progress ipp
     INNER JOIN ipo_progress ip ON ip.F_Id = ipp.ipo_progress_row_id
     WHERE IFNULL(ipp.F_DeleteMark, 0) = 0
       AND ipp.match_source = 'ipo_progress'
       AND ipp.ipo_progress_row_id IS NOT NULL`
  );
  let n = 0;
  for (const r of rows || []) {
    if (companiesExactMatchForListing(r.project_company, r.progress_company, r.exchange)) continue;
    await db.execute(
      `UPDATE ipo_project_progress
       SET F_DeleteMark = 1, F_DeleteTime = NOW(), F_DeleteUserId = ?
       WHERE F_Id = ? AND IFNULL(F_DeleteMark, 0) = 0`,
      [DELETE_UID_MATCH_EXACT, r.id]
    );
    n += 1;
  }
  return n;
}

/**
 * 源表 ipo_progress 改状态/业务日后，匹配快照可能仍停在旧日旧状态。
 * 1) 回写 status/board/exchange/F_UpdateTime
 * 2) 源行已删 → 软删匹配
 * 3) 同一项目+同一源行多快照 → 只留 F_Id 最小
 */
async function syncIpoProgressMatchSnapshotsFromSource() {
  const syncResult = await db.execute(
    `UPDATE ipo_project_progress ipp
     INNER JOIN ipo_progress ip
       ON ip.F_Id = ipp.ipo_progress_row_id
      AND IFNULL(ip.F_DeleteMark, 0) = 0
     SET ipp.status = ip.status,
         ipp.board = ip.board,
         ipp.exchange = ip.exchange,
         ipp.F_UpdateTime = ip.F_UpdateTime
     WHERE IFNULL(ipp.F_DeleteMark, 0) = 0
       AND ipp.match_source = 'ipo_progress'
       AND ipp.ipo_progress_row_id IS NOT NULL
       AND (
         TRIM(IFNULL(ipp.status, '')) <> TRIM(IFNULL(ip.status, ''))
         OR TRIM(IFNULL(ipp.board, '')) <> TRIM(IFNULL(ip.board, ''))
         OR TRIM(IFNULL(ipp.exchange, '')) <> TRIM(IFNULL(ip.exchange, ''))
         OR DATE(ipp.F_UpdateTime) <> DATE(ip.F_UpdateTime)
         OR ipp.F_UpdateTime <> ip.F_UpdateTime
       )`
  );
  const staleResult = await db.execute(
    `UPDATE ipo_project_progress ipp
     LEFT JOIN ipo_progress ip
       ON ip.F_Id = ipp.ipo_progress_row_id
      AND IFNULL(ip.F_DeleteMark, 0) = 0
     SET ipp.F_DeleteMark = 1,
         ipp.F_DeleteTime = NOW(),
         ipp.F_DeleteUserId = ?
     WHERE IFNULL(ipp.F_DeleteMark, 0) = 0
       AND ipp.match_source = 'ipo_progress'
       AND ipp.ipo_progress_row_id IS NOT NULL
       AND ip.F_Id IS NULL`,
    [DELETE_UID_MATCH_STALE]
  );
  // 日期回写后：同一底层项目 + 同一公开源行只保留一条
  const sameSourceDups = await db.query(
    `SELECT a.F_Id
     FROM ipo_project_progress a
     INNER JOIN ipo_project_progress b
       ON IFNULL(a.F_DeleteMark, 0) = 0
      AND IFNULL(b.F_DeleteMark, 0) = 0
      AND a.match_source = 'ipo_progress'
      AND b.match_source = 'ipo_progress'
      AND a.ipo_project_f_id = b.ipo_project_f_id
      AND a.ipo_progress_row_id = b.ipo_progress_row_id
      AND a.ipo_progress_row_id IS NOT NULL
      AND a.F_Id > b.F_Id`
  );
  let sameSourceSoftDeleted = 0;
  for (const r of sameSourceDups || []) {
    if (r?.F_Id == null) continue;
    await db.execute(
      `UPDATE ipo_project_progress
       SET F_DeleteMark = 1, F_DeleteTime = NOW(), F_DeleteUserId = ?
       WHERE F_Id = ? AND IFNULL(F_DeleteMark, 0) = 0`,
      [DELETE_UID_MATCH_RESYNC, r.F_Id]
    );
    sameSourceSoftDeleted += 1;
  }
  return {
    statusSynced: Number(syncResult?.affectedRows || 0),
    staleSoftDeleted: Number(staleResult?.affectedRows || 0),
    sameSourceSoftDeleted,
  };
}

function ipoProgressMatchKey(projectFId, progressRowId, updateTime) {
  return `${projectFId}|${progressRowId}|${normYmd(updateTime)}`;
}

function ipoProgressEventMatchKey(projectFId, updateTime, status, board, exchange) {
  return [
    projectFId,
    normYmd(updateTime),
    String(status || '').trim(),
    String(board || '').trim(),
    String(exchange || '').trim(),
  ].join('|');
}

async function loadExistingIpoProgressMatchKeys() {
  const rows = await db.query(
    `SELECT ipo_project_f_id, ipo_progress_row_id, DATE_FORMAT(F_UpdateTime, '%Y-%m-%d') AS ymd,
            status, board, exchange
     FROM ipo_project_progress
     WHERE IFNULL(F_DeleteMark, 0) = 0 AND match_source = 'ipo_progress'`
  );
  const exact = new Set();
  const byEvent = new Set();
  for (const r of rows) {
    exact.add(ipoProgressMatchKey(r.ipo_project_f_id, r.ipo_progress_row_id, r.ymd));
    byEvent.add(ipoProgressEventMatchKey(r.ipo_project_f_id, r.ymd, r.status, r.board, r.exchange));
  }
  return { exact, byEvent };
}

function emptyMatchBatchResult(extra = {}) {
  return {
    skippedInFlight: false,
    progressCount: 0,
    projectCount: 0,
    inserted: 0,
    insertedFromIpoProgress: 0,
    skippedFromIpoProgress: 0,
    insertedFromNewShare: 0,
    newShareCount: 0,
    newShareMatchCount: 0,
    newShareSkipped: 0,
    newSharePublicDate: null,
    yesterdayStatusBackfilled: 0,
    yesterdaySourceBackfilled: 0,
    duplicateEventSoftDeleted: 0,
    nonExactCompanySoftDeleted: 0,
    statusSyncedFromSource: 0,
    staleProgressMatchSoftDeleted: 0,
    sameSourceSoftDeleted: 0,
    ...extra,
  };
}

/**
 * 同一底层项目 + 同一业务日 + 同一状态/板块/交易所：只保留 F_Id 最小的一条有效匹配行。
 * 另：展示字段全同（含基金/金额）的重复快照也软删，覆盖「底层项目重复导入」导致的列表双胞胎。
 */
async function softDeleteDuplicateIpoProgressMatches() {
  const eventDups = await db.query(
    `SELECT a.F_Id
     FROM ipo_project_progress a
     INNER JOIN ipo_project_progress b
       ON IFNULL(a.F_DeleteMark, 0) = 0
      AND IFNULL(b.F_DeleteMark, 0) = 0
      AND a.match_source = 'ipo_progress'
      AND b.match_source = 'ipo_progress'
      AND a.ipo_project_f_id = b.ipo_project_f_id
      AND DATE(a.F_UpdateTime) = DATE(b.F_UpdateTime)
      AND TRIM(IFNULL(a.status, '')) = TRIM(IFNULL(b.status, ''))
      AND TRIM(IFNULL(a.board, '')) = TRIM(IFNULL(b.board, ''))
      AND TRIM(IFNULL(a.exchange, '')) = TRIM(IFNULL(b.exchange, ''))
      AND a.F_Id > b.F_Id`
  );
  const displayDups = await db.query(
    `SELECT a.F_Id
     FROM ipo_project_progress a
     INNER JOIN ipo_project_progress b
       ON IFNULL(a.F_DeleteMark, 0) = 0
      AND IFNULL(b.F_DeleteMark, 0) = 0
      AND TRIM(IFNULL(a.fund, '')) = TRIM(IFNULL(b.fund, ''))
      AND TRIM(IFNULL(a.sub, '')) = TRIM(IFNULL(b.sub, ''))
      AND TRIM(IFNULL(a.project_name, '')) = TRIM(IFNULL(b.project_name, ''))
      AND TRIM(IFNULL(a.company, '')) = TRIM(IFNULL(b.company, ''))
      AND TRIM(IFNULL(a.status, '')) = TRIM(IFNULL(b.status, ''))
      AND TRIM(IFNULL(a.exchange, '')) = TRIM(IFNULL(b.exchange, ''))
      AND TRIM(IFNULL(a.board, '')) = TRIM(IFNULL(b.board, ''))
      AND DATE(a.F_UpdateTime) = DATE(b.F_UpdateTime)
      AND IFNULL(a.inv_amount, 0) = IFNULL(b.inv_amount, 0)
      AND IFNULL(a.residual_amount, 0) = IFNULL(b.residual_amount, 0)
      AND IFNULL(a.ratio, 0) = IFNULL(b.ratio, 0)
      AND IFNULL(a.ct_amount, 0) = IFNULL(b.ct_amount, 0)
      AND IFNULL(a.ct_residual, 0) = IFNULL(b.ct_residual, 0)
      AND a.F_Id > b.F_Id`
  );
  const idSet = new Set();
  for (const r of [...eventDups, ...displayDups]) {
    if (r?.F_Id != null) idSet.add(r.F_Id);
  }
  let n = 0;
  for (const id of idSet) {
    await db.execute(
      `UPDATE ipo_project_progress
       SET F_DeleteMark = 1, F_DeleteTime = NOW(), F_DeleteUserId = ?
       WHERE F_Id = ? AND IFNULL(F_DeleteMark, 0) = 0`,
      [DELETE_UID_MATCH_DEDUPE, id]
    );
    n += 1;
  }
  return n;
}

let listingMatchBatchInFlight = false;

function isListingMatchInFlight() {
  return listingMatchBatchInFlight;
}

function tryBeginListingMatchBatch() {
  if (listingMatchBatchInFlight) return false;
  listingMatchBatchInFlight = true;
  return true;
}

function releaseListingMatchBatchHold() {
  listingMatchBatchInFlight = false;
}

/**
 * Match ipo_progress / ipo_new_share with ipo_project and write ipo_project_progress.
 * 仅 `ipo_project.data_app_id` = applications 中「上市进展」应用 id 的底层项目参与匹配，避免其它应用底层项目产生多余展示。
 * Also appends "new-share listed yesterday" rows when project `company` exactly matches
 * `enterprise_full_name_cn` or `enterprise_full_name_en` after canonical normalization (aligned with ipo_progress matching).
 * @param {object} opts
 * @param {string} opts.startDate YYYY-MM-DD
 * @param {string} opts.endDate YYYY-MM-DD
 * @param {string|null} [opts.restrictProjectUserId] Restrict project owner for non-admin
 * @param {{ alreadyHeld?: boolean }} [runtime]
 */
async function runListingMatchBatch(opts, runtime = {}) {
  const alreadyHeld = runtime.alreadyHeld === true;
  if (!alreadyHeld) {
    if (listingMatchBatchInFlight) {
      console.warn('[listing-match] 已有匹配任务在执行，本次跳过');
      return emptyMatchBatchResult({ skippedInFlight: true });
    }
    listingMatchBatchInFlight = true;
  }
  try {
    return await runListingMatchBatchImpl(opts || {});
  } finally {
    listingMatchBatchInFlight = false;
  }
}

async function runListingMatchBatchImpl({
  startDate,
  endDate,
  restrictProjectUserId = null,
  newShareStartDate = '',
  newShareEndDate = '',
  newShareLookbackDays = 0,
  matchTypes = [],
}) {
  const skipNewShareByEnv = isListingMatchSkipNewShareEnvOn();

  const selectedTypes = Array.isArray(matchTypes)
    ? Array.from(new Set(matchTypes.map((x) => String(x || '').trim()).filter(Boolean)))
    : [];
  // 与 POST /api/listing/match 一致：未指定 matchTypes 时默认四类全跑（定时任务此前未传参会导致不写 exchange_ipo 匹配）
  const effectiveTypes =
    selectedTypes.length > 0
      ? selectedTypes
      : ['exchange_ipo', 'guidance_progress', 'overseas_filing', 'new_share'];
  const effectiveWithoutNewShare = skipNewShareByEnv
    ? effectiveTypes.filter((t) => t !== 'new_share')
    : effectiveTypes;

  if (skipNewShareByEnv && effectiveTypes.includes('new_share')) {
    console.log(
      '[listing-match] 已设置 LISTING_MATCH_SKIP_NEW_SHARE，跳过打新日历「昨日上市」全称精确匹配及相关状态回填（IPO 进展匹配仍执行）'
    );
  }

  const selectedIpoTypes = effectiveWithoutNewShare.filter((x) =>
    ['exchange_ipo', 'guidance_progress', 'overseas_filing'].includes(x)
  );
  const includeIpoProgress = selectedIpoTypes.length > 0;
  const includeNewShare = !skipNewShareByEnv && effectiveWithoutNewShare.includes('new_share');

  /** 仅「上市进展」应用下的 ipo_project 与公开表 ipo_progress / ipo_new_share 做匹配 */
  const listingAppId = await getApplicationIdByAppName('上市进展');
  if (!listingAppId && (includeIpoProgress || includeNewShare)) {
    console.warn(
      '[listing-match] 未找到 applications.app_name=上市进展：无法解析应用 id，本次不参与底层项目匹配（请检查 applications 表）'
    );
  }

  const backfillResult = skipNewShareByEnv
    ? { statusBackfilled: 0, sourceBackfilled: 0 }
    : await backfillYesterdayListedStatus({
        restrictProjectUserId,
        listingDataAppId: listingAppId,
      });

  let duplicateEventSoftDeleted = 0;
  let nonExactCompanySoftDeleted = 0;
  let statusSyncedFromSource = 0;
  let staleProgressMatchSoftDeleted = 0;
  let sameSourceSoftDeleted = 0;
  // 先回写源表状态/业务日，再做同事件去重（日期对齐后才会撞车）
  try {
    nonExactCompanySoftDeleted = await softDeleteNonExactCompanyMatches();
    if (nonExactCompanySoftDeleted) {
      console.log(`[listing-match] 软删全称未精确对齐的历史匹配 ${nonExactCompanySoftDeleted} 条`);
    }
  } catch (e) {
    console.warn('[listing-match] 非精确全称清理失败（继续匹配）:', e.message);
  }
  try {
    const snap = await syncIpoProgressMatchSnapshotsFromSource();
    statusSyncedFromSource = snap.statusSynced;
    staleProgressMatchSoftDeleted = snap.staleSoftDeleted;
    sameSourceSoftDeleted = snap.sameSourceSoftDeleted;
    if (statusSyncedFromSource || staleProgressMatchSoftDeleted || sameSourceSoftDeleted) {
      console.log(
        `[listing-match] 源表回写 ${statusSyncedFromSource} 条，软删失效源行 ${staleProgressMatchSoftDeleted} 条，同源重复 ${sameSourceSoftDeleted} 条`
      );
    }
  } catch (e) {
    console.warn('[listing-match] 源表状态回写失败（继续匹配）:', e.message);
  }
  try {
    duplicateEventSoftDeleted = await softDeleteDuplicateIpoProgressMatches();
    if (duplicateEventSoftDeleted) {
      console.log(`[listing-match] 软删同事件重复匹配 ${duplicateEventSoftDeleted} 条`);
    }
  } catch (e) {
    console.warn('[listing-match] 同事件去重失败（继续匹配）:', e.message);
  }

  if (listingAppId && (includeIpoProgress || includeNewShare)) {
    const delParams = [listingAppId];
    let delSql = `UPDATE ipo_project_progress ipp
      INNER JOIN ipo_project p ON p.F_Id = ipp.ipo_project_f_id AND p.F_DeleteMark = 0
      SET ipp.F_DeleteMark = 1, ipp.F_DeleteTime = NOW(), ipp.F_DeleteUserId = ?
      WHERE ipp.F_DeleteMark = 0 AND p.data_app_id IS NOT NULL AND NOT (p.data_app_id <=> ?)`;
    delParams.unshift(DELETE_UID_MATCH_CLEAN);
    if (restrictProjectUserId) {
      delSql += ` AND ipp.F_CreatorUserId = ?`;
      delParams.push(restrictProjectUserId);
    }
    await db.execute(delSql, delParams);
  }

  let progressRows = [];
  if (includeIpoProgress && startDate && endDate) {
    const exchangeIpoIncluded = selectedIpoTypes.includes('exchange_ipo');
    const guidanceIncluded = selectedIpoTypes.includes('guidance_progress');
    const overseasIncluded = selectedIpoTypes.includes('overseas_filing');
    const clauses = [];
    const params = [];
    if (exchangeIpoIncluded) {
      // 用业务日（receive_date / F_UpdateTime）划窗口，勿用 timeline_confirmed_at（抓取确认时刻）。
      // 否则「业务日=昨日、次日才确认」的终止/问询等会漏进 ipo_project_progress。
      // 同时保留「确认日落在窗口内」：补抓补确认后仍能落库。
      clauses.push(`(
        COALESCE(exchange, '') <> '证监会辅导备案'
        AND COALESCE(exchange, '') <> '境外发行备案'
        AND COALESCE(board, '') <> '境外发行备案'
        AND COALESCE(timeline_confirmed, 1) = 1
        AND (
          DATE(COALESCE(receive_date, F_UpdateTime)) >= ? AND DATE(COALESCE(receive_date, F_UpdateTime)) <= ?
          OR (timeline_confirmed_at IS NOT NULL AND DATE(timeline_confirmed_at) >= ? AND DATE(timeline_confirmed_at) <= ?)
        )
      )`);
      params.push(startDate, endDate, startDate, endDate);
    }
    if (guidanceIncluded) {
      clauses.push(`(exchange = '证监会辅导备案' AND DATE(F_UpdateTime) >= ? AND DATE(F_UpdateTime) <= ?)`);
      params.push(startDate, endDate);
    }
    if (overseasIncluded) {
      clauses.push(`((exchange = '境外发行备案' OR board = '境外发行备案') AND DATE(F_UpdateTime) >= ? AND DATE(F_UpdateTime) <= ?)`);
      params.push(startDate, endDate);
    }
    if (clauses.length) {
      const sql = `SELECT * FROM ipo_progress
        WHERE F_DeleteMark = 0 AND (${clauses.join(' OR ')})
        ORDER BY F_Id`;
      progressRows = await db.query(sql, params);
    }
  }

  let projectSql = `SELECT *, F_Id AS id FROM ipo_project WHERE F_DeleteMark = 0`;
  const projectParams = [];
  if (restrictProjectUserId) {
    projectSql += ` AND F_CreatorUserId = ?`;
    projectParams.push(restrictProjectUserId);
  }
  if (listingAppId) {
    projectSql += ` AND data_app_id <=> ?`;
    projectParams.push(listingAppId);
  } else {
    projectSql += ` AND 1 = 0`;
  }
  projectSql += ` ORDER BY F_Id`;
  const projectRows = await db.query(projectSql, projectParams);

  const now = new Date();
  let inserted = 0;
  let skippedFromIpoProgress = 0;

  attachProjectMatchKeys(projectRows);
  const existingMatchKeys = progressRows.length && projectRows.length
    ? await loadExistingIpoProgressMatchKeys()
    : { exact: new Set(), byEvent: new Set() };

  /** @type {Map<string, { ip: object, p: object }[]>} */
  const matchBuckets = new Map();
  const matchLoopStarted = Date.now();
  let progressScanned = 0;
  for (const ip of progressRows) {
    progressScanned += 1;
    if (progressScanned % 80 === 0) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    const nip = canonicalCompanyForMatchCross(ip.company, ip.exchange);
    if (!nip) continue;
    for (const p of projectRows) {
      const keys = projectMatchKeys(p, ip.exchange);
      const np = keys.company;
      // 沪深北/辅导/港股：仅企业全称（去括号；港股繁转简）精确相等，禁止模糊与简称对齐
      if (!np || nip !== np) continue;
      const dateStr = normYmd(ip.F_UpdateTime);
      if (!dateStr) continue;
      const bucketKey = [
        p.F_Id,
        dateStr,
        String(ip.status || '').trim(),
        String(ip.board || '').trim(),
        String(ip.exchange || '').trim(),
      ].join('|');
      if (!matchBuckets.has(bucketKey)) matchBuckets.set(bucketKey, []);
      matchBuckets.get(bucketKey).push({ ip, p, matchScore: null });
    }
  }
  console.log(
    `[listing-match] 笛卡尔扫描完成 progress=${progressRows.length} project=${projectRows.length}` +
      ` buckets=${matchBuckets.size} elapsedMs=${Date.now() - matchLoopStarted}`
  );

  for (const [, pairs] of matchBuckets) {
    if (!pairs.length) continue;
    const p = pairs[0].p;
    const bucketMatchScore = pairs[0].matchScore || null;
    const ips = pairs.map((x) => x.ip);
    const ip = pickPreferredIpoProgressForProject(p, ips);
    if (!ip) continue;

    const existKey = ipoProgressMatchKey(p.F_Id, ip.F_Id, ip.F_UpdateTime);
    const eventKey = ipoProgressEventMatchKey(p.F_Id, ip.F_UpdateTime, ip.status, ip.board, ip.exchange);
    if (existingMatchKeys.exact.has(existKey) || existingMatchKeys.byEvent.has(eventKey)) {
      skippedFromIpoProgress += 1;
      continue;
    }

    await db.execute(
      `INSERT INTO ipo_project_progress (
        F_CreatorTime, F_CreatorUserId, ipo_project_f_id, ipo_progress_row_id,
        new_share_row_id, match_source, match_score,
        fund, sub, project_name, company,
        inv_amount, residual_amount, ratio, ct_amount, ct_residual,
        status, board, exchange, F_UpdateTime
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        now,
        p.F_CreatorUserId,
        p.F_Id,
        ip.F_Id,
        null,
        'ipo_progress',
        bucketMatchScore,
        p.fund,
        p.sub,
        p.project_name,
        p.company,
        p.inv_amount,
        p.residual_amount,
        p.ratio,
        p.ct_amount,
        p.ct_residual,
        ip.status,
        ip.board,
        ip.exchange,
        progressUpdateTimeForMatch(ip),
      ]
    );
    inserted += 1;
    existingMatchKeys.exact.add(existKey);
    existingMatchKeys.byEvent.add(eventKey);
  }

  const newShareResult = includeNewShare
    ? await runNewShareMatchBatch({
        restrictProjectUserId,
        listingDataAppId: listingAppId,
        newShareStartDate,
        newShareEndDate,
        newShareLookbackDays,
      })
    : {
        newShareCount: 0,
        projectCount: projectRows.length,
        matchedPairs: 0,
        inserted: 0,
        skipped: 0,
        publicDate: null,
      };

  return {
    progressCount: progressRows.length,
    projectCount: projectRows.length,
    insertedFromIpoProgress: inserted,
    skippedFromIpoProgress,
    insertedFromNewShare: Number(newShareResult.inserted || 0),
    inserted: inserted + Number(newShareResult.inserted || 0),
    newSharePublicDate: newShareResult.publicDate,
    newShareMatchCount: Number(newShareResult.matchedPairs || 0),
    newShareCount: Number(newShareResult.newShareCount || 0),
    newShareSkipped: Number(newShareResult.skipped || 0),
    yesterdayStatusBackfilled: Number(backfillResult.statusBackfilled || 0),
    yesterdaySourceBackfilled: Number(backfillResult.sourceBackfilled || 0),
    duplicateEventSoftDeleted,
    nonExactCompanySoftDeleted,
    statusSyncedFromSource,
    staleProgressMatchSoftDeleted,
    sameSourceSoftDeleted,
  };
}

/**
 * 对单条已确认 ipo_progress 行做即时匹配（确认后触发）
 */
async function matchSingleIpoProgressRow(rowId, { restrictProjectUserId = null } = {}) {
  const rows = await db.query(`SELECT * FROM ipo_progress WHERE F_Id = ? AND F_DeleteMark = 0 LIMIT 1`, [rowId]);
  if (!rows.length) return { inserted: 0, skipped: true, reason: 'not_found' };
  const ip = rows[0];
  if (Number(ip.timeline_confirmed) === 0) {
    return { inserted: 0, skipped: true, reason: 'not_confirmed' };
  }

  const listingAppId = await getApplicationIdByAppName('上市进展');
  if (!listingAppId) return { inserted: 0, skipped: true, reason: 'no_listing_app' };

  let projectSql = `SELECT *, F_Id AS id FROM ipo_project WHERE F_DeleteMark = 0 AND data_app_id <=> ?`;
  const projectParams = [listingAppId];
  if (restrictProjectUserId) {
    projectSql += ` AND F_CreatorUserId = ?`;
    projectParams.push(restrictProjectUserId);
  }
  const projectRows = await db.query(projectSql, projectParams);
  const nip = canonicalCompanyForMatchCross(ip.company, ip.exchange);
  if (!nip) return { inserted: 0, skipped: true, reason: 'empty_company' };

  let inserted = 0;
  const now = new Date();

  for (const p of projectRows) {
    if (!companiesExactMatchForListing(p.company, ip.company, ip.exchange)) continue;
    if (await existsIpoProgressMatch(p.F_Id, ip.F_Id, ip.F_UpdateTime, ip)) continue;

    await db.execute(
      `INSERT INTO ipo_project_progress (
        F_CreatorTime, F_CreatorUserId, ipo_project_f_id, ipo_progress_row_id,
        new_share_row_id, match_source, match_score,
        fund, sub, project_name, company,
        inv_amount, residual_amount, ratio, ct_amount, ct_residual,
        status, board, exchange, F_UpdateTime
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        now,
        p.F_CreatorUserId,
        p.F_Id,
        ip.F_Id,
        null,
        'ipo_progress',
        null,
        p.fund,
        p.sub,
        p.project_name,
        p.company,
        p.inv_amount,
        p.residual_amount,
        p.ratio,
        p.ct_amount,
        p.ct_residual,
        ip.status,
        ip.board,
        ip.exchange,
        progressUpdateTimeForMatch(ip),
      ]
    );
    inserted += 1;
  }
  return { inserted, skipped: inserted === 0, rowId };
}

module.exports = {
  runListingMatchBatch,
  matchSingleIpoProgressRow,
  isListingMatchInFlight,
  tryBeginListingMatchBatch,
  releaseListingMatchBatchHold,
};
