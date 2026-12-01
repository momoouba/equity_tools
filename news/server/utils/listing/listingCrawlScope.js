/**
 * 交易所 IPO 主爬虫：可选交易所 + 最早/最晚同步日裁剪
 */

const ALL_EXCHANGE_IPO = ['深交所', '上交所', '北交所', '港交所'];

function normalizeYmd(v) {
  const s = String(v || '').trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function minYmd(a, b) {
  const x = normalizeYmd(a);
  const y = normalizeYmd(b);
  if (!x) return y;
  if (!y) return x;
  return x <= y ? x : y;
}

function maxYmd(a, b) {
  const x = normalizeYmd(a);
  const y = normalizeYmd(b);
  if (!x) return y;
  if (!y) return x;
  return x >= y ? x : y;
}

/**
 * @param {unknown} raw JSON 数组 / 逗号分隔 / 数组
 * @returns {string[]}
 */
function parseCrawlExchanges(raw) {
  if (Array.isArray(raw)) {
    const set = new Set(ALL_EXCHANGE_IPO);
    const out = [...new Set(raw.map((x) => String(x || '').trim()).filter((x) => set.has(x)))];
    return out.length ? out : [...ALL_EXCHANGE_IPO];
  }
  const text = String(raw || '').trim();
  if (!text) return [...ALL_EXCHANGE_IPO];
  let list = null;
  if (text.startsWith('[')) {
    try {
      const j = JSON.parse(text);
      if (Array.isArray(j)) list = j;
    } catch (_) {
      /* ignore */
    }
  }
  if (!list) list = text.split(/[,，|;]/);
  return parseCrawlExchanges(list);
}

function serializeCrawlExchanges(raw) {
  return parseCrawlExchanges(raw).join(',');
}

/**
 * 将请求区间裁剪到配置的 [min_sync_date, max_sync_date]
 * @returns {{ start: string, end: string } | { error: string }}
 */
function clampSyncWindow({ startDate, endDate, minSyncDate, maxSyncDate }) {
  let start = normalizeYmd(startDate);
  let end = normalizeYmd(endDate);
  if (!start || !end) {
    return { error: '请提供有效的 startDate、endDate（YYYY-MM-DD）' };
  }
  if (start > end) {
    return { error: '开始日期不能晚于结束日期' };
  }
  const minD = normalizeYmd(minSyncDate);
  const maxD = normalizeYmd(maxSyncDate);
  if (minD) start = maxYmd(start, minD);
  if (maxD) end = minYmd(end, maxD);
  if (start > end) {
    return {
      error: `裁剪后区间无效（start=${start} end=${end}；min=${minD || '-'} max=${maxD || '-'}）`,
    };
  }
  return { start, end };
}

module.exports = {
  ALL_EXCHANGE_IPO,
  parseCrawlExchanges,
  serializeCrawlExchanges,
  clampSyncWindow,
  normalizeYmd,
  minYmd,
  maxYmd,
};
