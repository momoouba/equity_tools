const { clientSafeErrorMessage } = require('../../utils/clientSafeError');
const db = require('../../db');
const { rowsToCsv, sendCsv, formatCsvDateYmdSlash } = require('../../utils/listing/listingCsv');
const {
  getUserFromHeader,
  isAdminAccount,
  canAccessListing,
  hasListingFeature,
  LISTING_FEATURE,
} = require('../../utils/listing/listingAuth');
const { createShanghaiDate, formatDateOnly, addDaysCalendar } = require('../../utils/listing/listingBeijingDate');
const {
  sortIpoProgressStatuses,
  sortIpoProgressExchanges,
  sortIpoProgressBoards,
} = require('../../utils/listing/ipoProgressFilterOptions');

function unauthorized(res) {
  return res.status(401).json({ success: false, message: '未登录' });
}

function forbidden(res) {
  return res.status(403).json({ success: false, message: '无权限' });
}

/** 北京时间当前日期时间，供手工新增默认 f_update_time */
function formatNowShanghaiDateTime() {
  const d = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value || '00';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`;
}

async function buildIpoProgressWhere(req) {
  const keyword = (req.query.keyword || '').trim();
  const sourceCategory = (req.query.sourceCategory || '').trim();
  const exchange = (req.query.exchange || '').trim();
  const board = (req.query.board || '').trim();
  const status = (req.query.status || '').trim();
  const timelineConfirmed = (req.query.timelineConfirmed || '').trim();

  const where = ['F_DeleteMark = 0'];
  const params = [];
  if (keyword) {
    const like = `%${keyword}%`;
    where.push(
      `(company LIKE ? OR project_name LIKE ? OR status LIKE ? OR exchange LIKE ? OR board LIKE ? OR register_address LIKE ?)`
    );
    params.push(like, like, like, like, like, like);
  }
  if (sourceCategory === 'exchange_ipo') {
    where.push(`exchange IN ('深交所', '上交所', '北交所', '港交所')`);
  } else if (sourceCategory === 'guidance_record') {
    where.push(`exchange = '证监会辅导备案'`);
  } else if (sourceCategory === 'overseas_filing') {
    where.push(`board = '境外发行备案'`);
  }
  if (exchange) {
    where.push('exchange = ?');
    params.push(exchange);
  }
  if (board) {
    where.push('board = ?');
    params.push(board);
  }
  if (status) {
    where.push('status = ?');
    params.push(status);
  }
  if (timelineConfirmed === '1' || timelineConfirmed === 'confirmed') {
    where.push('timeline_confirmed = 1');
  } else if (timelineConfirmed === '0' || timelineConfirmed === 'pending') {
    where.push('(timeline_confirmed = 0 OR timeline_confirmed IS NULL)');
  }

  const whereSql = `WHERE ${where.join(' AND ')}`;
  return { whereSql, params };
}

async function listIpoProgress(req, res) {
  try {
    const user = await getUserFromHeader(req);
    if (!user) return unauthorized(res);
    if (!(await hasListingFeature(user.id, user.account, LISTING_FEATURE.IPO_PROGRESS))) return forbidden(res);

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(200, Math.max(1, parseInt(req.query.pageSize, 10) || 15));

    const { whereSql, params } = await buildIpoProgressWhere(req);
    const countRows = await db.query(`SELECT COUNT(*) AS total FROM ipo_progress ${whereSql}`, params);
    const total = countRows[0].total;
    const offset = (page - 1) * pageSize;

    const rows = await db.query(
      `SELECT
         F_Id,
         F_Id AS f_id,
         F_CreatorTime,
         DATE_FORMAT(F_UpdateTime, '%Y-%m-%d %H:%i:%s') AS f_update_time,
         code,
         project_name,
         status,
         register_address,
         DATE_FORMAT(receive_date, '%Y-%m-%d') AS receive_date,
         company,
         board,
         exchange,
         exchange_project_id,
         timeline_confirmed,
         DATE_FORMAT(timeline_confirmed_at, '%Y-%m-%d %H:%i:%s') AS timeline_confirmed_at,
         F_CreatorUserId,
         F_LastModifyUserId,
         DATE_FORMAT(F_LastModifyTime, '%Y-%m-%d %H:%i:%s') AS F_LastModifyTime
       FROM ipo_progress ${whereSql}
       ORDER BY F_UpdateTime DESC, exchange DESC, board DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    return res.json({ success: true, data: { list: rows, total, page, pageSize } });
  } catch (e) {
    console.error('listIpoProgress', e);
    return res.status(500).json({ success: false, message: clientSafeErrorMessage(e, '服务器错误') });
  }
}

async function listIpoProgressFilterOptions(req, res) {
  try {
    const user = await getUserFromHeader(req);
    if (!user) return unauthorized(res);
    if (!(await hasListingFeature(user.id, user.account, LISTING_FEATURE.IPO_PROGRESS))) return forbidden(res);

    const [exRows, boardRows, statusRows] = await Promise.all([
      db.query(
        `SELECT DISTINCT TRIM(exchange) AS v FROM ipo_progress WHERE F_DeleteMark = 0 AND LENGTH(TRIM(exchange)) > 0`
      ),
      db.query(`SELECT DISTINCT TRIM(board) AS v FROM ipo_progress WHERE F_DeleteMark = 0 AND LENGTH(TRIM(board)) > 0`),
      db.query(
        `SELECT DISTINCT TRIM(status) AS v FROM ipo_progress WHERE F_DeleteMark = 0 AND LENGTH(TRIM(status)) > 0`
      ),
    ]);

    const exchanges = sortIpoProgressExchanges(exRows.map((r) => r.v));
    const boards = sortIpoProgressBoards(boardRows.map((r) => r.v));
    const statuses = sortIpoProgressStatuses(statusRows.map((r) => r.v));

    return res.json({ success: true, data: { exchanges, boards, statuses } });
  } catch (e) {
    console.error('listIpoProgressFilterOptions', e);
    return res.status(500).json({ success: false, message: clientSafeErrorMessage(e, '服务器错误') });
  }
}

async function exportIpoProgressCsv(req, res) {
  try {
    const user = await getUserFromHeader(req);
    if (!user) return unauthorized(res);
    if (!(await hasListingFeature(user.id, user.account, LISTING_FEATURE.IPO_PROGRESS))) return forbidden(res);

    const { whereSql, params } = await buildIpoProgressWhere(req);
    const rows = await db.query(
      `SELECT
         DATE_FORMAT(F_UpdateTime, '%Y-%m-%d %H:%i:%s') AS f_update_time,
         company,
         status,
         exchange,
         board,
         project_name,
         register_address,
         code
       FROM ipo_progress ${whereSql}
       ORDER BY F_UpdateTime DESC, exchange DESC, board DESC
       LIMIT 50000`,
      params
    );

    const csv = rowsToCsv(rows, [
      { label: '更新日期', key: 'f_update_time', get: (r) => formatCsvDateYmdSlash(r.f_update_time) },
      { label: '公司全称', key: 'company' },
      { label: '审核状态', key: 'status' },
      { label: '交易所', key: 'exchange' },
      { label: '板块', key: 'board' },
      { label: '项目简称', key: 'project_name' },
      { label: '注册地', key: 'register_address' },
      { label: '证券代码', key: 'code' },
    ]);
    sendCsv(res, `上市信息表_${Date.now()}.csv`, csv);
  } catch (e) {
    console.error('exportIpoProgressCsv', e);
    return res.status(500).json({ success: false, message: clientSafeErrorMessage(e, '服务器错误') });
  }
}

async function fetchIpoProgressStats(req, res) {
  try {
    const user = await getUserFromHeader(req);
    if (!user) return unauthorized(res);
    if (!(await hasListingFeature(user.id, user.account, LISTING_FEATURE.IPO_PROGRESS))) return forbidden(res);

    const todayBj = createShanghaiDate();
    const yest = formatDateOnly(addDaysCalendar(todayBj, -1));
    const yearStart = `${String(todayBj.getFullYear())}-01-01`;

    const rows = await db.query(
      `SELECT
         exchange,
         SUM(CASE WHEN DATE(F_UpdateTime) = ? THEN 1 ELSE 0 END) AS yesterday_count,
         SUM(CASE WHEN DATE(F_UpdateTime) >= ? THEN 1 ELSE 0 END) AS year_count
       FROM ipo_progress
       WHERE F_DeleteMark = 0
         AND exchange IN ('深交所', '上交所', '北交所', '港交所')
       GROUP BY exchange`,
      [yest, yearStart]
    );

    const byExchange = { 深交所: { yesterday: 0, year: 0 }, 上交所: { yesterday: 0, year: 0 }, 北交所: { yesterday: 0, year: 0 }, 港交所: { yesterday: 0, year: 0 } };
    rows.forEach((r) => {
      byExchange[r.exchange] = {
        yesterday: Number(r.yesterday_count || 0),
        year: Number(r.year_count || 0),
      };
    });

    return res.json({
      success: true,
      data: {
        yesterday: yest,
        year: todayBj.getFullYear(),
        byExchange,
      },
    });
  } catch (e) {
    console.error('fetchIpoProgressStats', e);
    return res.status(500).json({ success: false, message: clientSafeErrorMessage(e, '服务器错误') });
  }
}

async function createIpoProgress(req, res) {
  try {
    const user = await getUserFromHeader(req);
    if (!user) return unauthorized(res);
    if (!isAdminAccount(user.account)) return forbidden(res);
    if (!(await canAccessListing(user.id, user.account))) return forbidden(res);

    const body = req.body || {};
    const project_name = String(body.project_name ?? '').trim();
    const status = String(body.status ?? '').trim();
    const company = String(body.company ?? '').trim();
    const board = String(body.board ?? '').trim();
    const exchange = String(body.exchange ?? '').trim();
    if (!project_name || !status || !company || !exchange) {
      return res.status(400).json({
        success: false,
        message: '项目简称、审核状态、公司全称、交易所为必填',
      });
    }

    const code = body.code != null ? String(body.code).trim() : '';
    const register_address = body.register_address != null ? String(body.register_address).trim() : '';
    const receiveRaw = body.receive_date;
    const receive_date =
      receiveRaw != null && String(receiveRaw).trim() !== '' ? String(receiveRaw).trim().slice(0, 10) : null;

    const now = new Date();
    const todayBj = createShanghaiDate();
    const f_create_date = formatDateOnly(todayBj);
    let f_update_time = body.f_update_time != null ? String(body.f_update_time).trim() : '';
    if (!f_update_time) {
      f_update_time = formatNowShanghaiDateTime();
    }

    const result = await db.execute(
      `INSERT INTO ipo_progress (
        F_CreatorTime, F_UpdateTime, code, project_name, status, register_address, receive_date,
        company, board, exchange,
        F_CreatorUserId, F_LastModifyUserId, F_LastModifyTime,
        F_DeleteMark
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [
        f_create_date,
        f_update_time,
        code,
        project_name,
        status,
        register_address,
        receive_date,
        company,
        board,
        exchange,
        user.id,
        user.id,
        now,
      ]
    );
    const insertId = result.insertId;
    const rows = await db.query(
      `SELECT
         F_Id,
         F_CreatorTime,
         DATE_FORMAT(F_UpdateTime, '%Y-%m-%d %H:%i:%s') AS f_update_time,
         code,
         project_name,
         status,
         register_address,
         DATE_FORMAT(receive_date, '%Y-%m-%d') AS receive_date,
         company,
         board,
         exchange,
         F_CreatorUserId,
         F_LastModifyUserId,
         DATE_FORMAT(F_LastModifyTime, '%Y-%m-%d %H:%i:%s') AS F_LastModifyTime
       FROM ipo_progress WHERE F_Id = ? LIMIT 1`,
      [insertId]
    );
    return res.json({ success: true, data: rows[0] });
  } catch (e) {
    console.error('createIpoProgress', e);
    return res.status(500).json({ success: false, message: clientSafeErrorMessage(e, '服务器错误') });
  }
}

async function updateIpoProgress(req, res) {
  try {
    const user = await getUserFromHeader(req);
    if (!user) return unauthorized(res);
    if (!isAdminAccount(user.account)) return forbidden(res);
    if (!(await canAccessListing(user.id, user.account))) return forbidden(res);

    const fId = req.params.fId;
    const body = req.body || {};
    const rows = await db.query(`SELECT * FROM ipo_progress WHERE F_Id = ? AND F_DeleteMark = 0 LIMIT 1`, [fId]);
    if (!rows.length) return res.status(404).json({ success: false, message: '记录不存在' });

    const now = new Date();
    const board = String(body.board ?? rows[0].board ?? '').trim();
    await db.execute(
      `UPDATE ipo_progress SET
        code = ?, project_name = ?, status = ?, register_address = ?, receive_date = ?,
        company = ?, board = ?, exchange = ?, F_UpdateTime = ?,
        F_LastModifyUserId = ?, F_LastModifyTime = ?
       WHERE F_Id = ?`,
      [
        body.code ?? rows[0].code,
        body.project_name,
        body.status,
        body.register_address,
        body.receive_date || null,
        body.company,
        board,
        body.exchange,
        body.f_update_time || rows[0].F_UpdateTime,
        user.id,
        now,
        fId,
      ]
    );
    const updated = await db.query(`SELECT * FROM ipo_progress WHERE F_Id = ? LIMIT 1`, [fId]);
    return res.json({ success: true, data: updated[0] });
  } catch (e) {
    console.error('updateIpoProgress', e);
    return res.status(500).json({ success: false, message: clientSafeErrorMessage(e, '服务器错误') });
  }
}

async function softDeleteIpoProgress(req, res) {
  try {
    const user = await getUserFromHeader(req);
    if (!user) return unauthorized(res);
    if (!isAdminAccount(user.account)) return forbidden(res);
    if (!(await canAccessListing(user.id, user.account))) return forbidden(res);

    const fId = req.params.fId;
    const rows = await db.query(`SELECT * FROM ipo_progress WHERE F_Id = ? AND F_DeleteMark = 0 LIMIT 1`, [fId]);
    if (!rows.length) return res.status(404).json({ success: false, message: '记录不存在' });

    const now = new Date();
    await db.execute(
      `UPDATE ipo_progress SET F_DeleteMark = 1, F_DeleteTime = ?, F_DeleteUserId = ? WHERE F_Id = ?`,
      [now, user.id, fId]
    );
    return res.json({ success: true });
  } catch (e) {
    console.error('softDeleteIpoProgress', e);
    return res.status(500).json({ success: false, message: clientSafeErrorMessage(e, '服务器错误') });
  }
}

async function getIpoProgressRecheck(req, res) {
  try {
    const user = await getUserFromHeader(req);
    if (!user) return unauthorized(res);
    if (!(await hasListingFeature(user.id, user.account, LISTING_FEATURE.IPO_PROGRESS))) return forbidden(res);

    const fId = req.params.fId;
    const { getRecheckSummaryForProgressRow } = require('../../utils/listing/ipoProgressRecheck');
    const summary = await getRecheckSummaryForProgressRow(fId);
    if (!summary) return res.status(404).json({ success: false, message: '记录不存在' });

    const row = await db.query(
      `SELECT F_Id, status, DATE_FORMAT(F_UpdateTime, '%Y-%m-%d') AS f_update_time,
              DATE_FORMAT(receive_date, '%Y-%m-%d') AS receive_date,
              timeline_confirmed, exchange, company, board
       FROM ipo_progress WHERE F_Id = ? LIMIT 1`,
      [fId]
    );

    return res.json({
      success: true,
      data: {
        row: row[0] || null,
        recheck: summary.rechecks || [],
        projectKey: summary.projectKey,
      },
    });
  } catch (e) {
    console.error('getIpoProgressRecheck', e);
    return res.status(500).json({ success: false, message: clientSafeErrorMessage(e, '服务器错误') });
  }
}

async function postIpoProgressBackfillTimeline(req, res) {
  try {
    const user = await getUserFromHeader(req);
    if (!user) return unauthorized(res);
    if (!isAdminAccount(user.account)) return forbidden(res);

    const limit = Math.min(2000, Math.max(1, parseInt(req.body?.limit, 10) || 200));
    const {
      runIpoProgressBackfill,
      runIpoProgressMatchCleanupAfterBackfill,
    } = require('../../utils/listing/ipoProgressRecheck');

    const backfill = await runIpoProgressBackfill({ limit, adminId: user.id });
    let cleanup = null;
    if (req.body?.runMatchCleanup) {
      cleanup = await runIpoProgressMatchCleanupAfterBackfill();
    }

    return res.json({ success: true, data: { backfill, cleanup } });
  } catch (e) {
    console.error('postIpoProgressBackfillTimeline', e);
    return res.status(500).json({ success: false, message: clientSafeErrorMessage(e, '服务器错误') });
  }
}

function registerIpoProgressRoutes(router) {
  router.get('/ipo-progress', listIpoProgress);
  router.get('/ipo-progress/filter-options', listIpoProgressFilterOptions);
  router.get('/ipo-progress/stats', fetchIpoProgressStats);
  router.get('/ipo-progress/export', exportIpoProgressCsv);
  router.get('/ipo-progress/:fId/recheck', getIpoProgressRecheck);
  router.post('/ipo-progress/backfill-timeline', postIpoProgressBackfillTimeline);
  router.post('/ipo-progress', createIpoProgress);
  router.put('/ipo-progress/:fId', updateIpoProgress);
  router.delete('/ipo-progress/:fId', softDeleteIpoProgress);
}

module.exports = { registerIpoProgressRoutes };
