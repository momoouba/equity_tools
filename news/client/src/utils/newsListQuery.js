export const NEWS_TIME_RANGES = ['today', 'yesterday', 'thisWeek', 'lastWeek', 'thisMonth', 'all']
export const NEWS_ENTITY_FILTERS = ['enterprise', 'fund', 'sub_fund', 'third_party', 'all']
export const NEWS_PAGE_SIZES = [10, 20, 30, 50, 100]

export const NEWS_RANGE_LABEL = {
  today: '今日',
  yesterday: '昨日',
  thisWeek: '本周',
  lastWeek: '上周',
  thisMonth: '本月',
  all: '全部'
}

export function readNewsListQuery(params, options = {}) {
  const pageSizeDefault = options.pageSizeDefault ?? 100
  const range = params.get('range')
  const entity = params.get('entity')
  const page = parseInt(params.get('page') || '1', 10)
  const pageSize = parseInt(params.get('pageSize') || String(pageSizeDefault), 10)
  return {
    range: NEWS_TIME_RANGES.includes(range) ? range : 'yesterday',
    entity: NEWS_ENTITY_FILTERS.includes(entity) ? entity : 'enterprise',
    tags: params.getAll('q').map((tag) => String(tag || '').trim()).filter(Boolean),
    page: Number.isFinite(page) && page > 0 ? page : 1,
    pageSize: NEWS_PAGE_SIZES.includes(pageSize) ? pageSize : pageSizeDefault
  }
}

export function applyNewsListQuery(prev, partial, options = {}) {
  const pageSizeDefault = options.pageSizeDefault ?? 100
  const next = new URLSearchParams(prev)
  const setOrDelete = (key, value, omit) => {
    if (omit || value == null || value === '') next.delete(key)
    else next.set(key, String(value))
  }
  if (Object.prototype.hasOwnProperty.call(partial, 'range')) {
    setOrDelete('range', partial.range, partial.range === 'yesterday')
  }
  if (Object.prototype.hasOwnProperty.call(partial, 'entity')) {
    setOrDelete('entity', partial.entity, partial.entity === 'enterprise')
  }
  if (Object.prototype.hasOwnProperty.call(partial, 'page')) {
    setOrDelete('page', partial.page, Number(partial.page) <= 1)
  }
  if (Object.prototype.hasOwnProperty.call(partial, 'pageSize')) {
    setOrDelete('pageSize', partial.pageSize, Number(partial.pageSize) === pageSizeDefault)
  }
  if (Object.prototype.hasOwnProperty.call(partial, 'tags')) {
    next.delete('q')
    ;(partial.tags || []).forEach((tag) => {
      const value = String(tag || '').trim()
      if (value) next.append('q', value)
    })
  }
  return next
}
