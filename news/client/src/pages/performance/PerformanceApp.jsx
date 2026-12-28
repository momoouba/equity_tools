/**
 * 业绩看板应用 - 主应用组件（React版本）
 * 业绩看板应用扩展
 */
import React, { useState, useEffect } from 'react'
import {
  Select, Button, Spin, Message, Tooltip, Input, Popover, Modal, Progress
} from '@arco-design/web-react'
import {
  IconBook, IconSettings, IconRefresh, IconShareAlt, IconDownload, IconLock, IconUnlock, IconDelete, IconPlus, IconClose, IconCalendar, IconInfoCircle
} from '@arco-design/web-react/icon'
import axios from '../../utils/axios'
import { getUser } from '../../utils/auth'
import SheetModal, { SheetActions, SheetViewer } from '../../components/SheetModal'
import './PerformanceApp.css'

const { Option } = Select

function isPerformanceAdmin() {
  const user = getUser()
  if (!user) return false
  return String(user.role || '').toLowerCase() === 'admin'
    || String(user.account || '').toLowerCase() === 'admin'
}

// 指标标签：当有说明时在右上角显示 info 图标，鼠标悬停显示说明
function IndicatorLabel({ label, desc }) {
  if (!desc || String(desc).trim() === '') {
    return label
  }
  return (
    <span className="perf-indicator-label-wrap">
      {label}
      <Tooltip content={desc} position="top">
        <span className="perf-indicator-desc-icon" onClick={(e) => e.stopPropagation()}>
          <IconInfoCircle />
        </span>
      </Tooltip>
    </span>
  )
}

// 将接口可能返回的字符串转为数字，无效则返回 null
const toNum = (val) => {
  if (val === null || val === undefined) return null
  const n = Number(val)
  return Number.isFinite(n) ? n : null
}

// 工具函数 - 格式化金额（转亿，保留2位小数）
const formatAmount = (val) => {
  const n = toNum(val)
  if (n === null) return '/'
  if (n === 0) return '-'
  return (n / 100000000).toFixed(2)
}

// 工具函数 - 格式化金额（元，千分位，保留2位小数）
const formatAmountYuan = (val) => {
  const n = toNum(val)
  if (n === null) return '/'
  if (n === 0) return '-'
  return Number(n).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

// 金额（元）：0 也显示 0.00（已上市企业明细等）
const formatAmountYuanKeepZero = (val) => {
  const n = toNum(val)
  if (n === null) return '/'
  return Number(n).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

// 倍数/比率：保留2位小数，不加 x
const formatDecimal2 = (val) => {
  const n = toNum(val)
  if (n === null) return '/'
  return n.toFixed(2)
}

// 工具函数 - 格式化数字（整数）
const formatNumber = (val) => {
  const n = toNum(val)
  if (n === null) return '/'
  if (n === 0) return '-'
  return Math.round(n).toLocaleString()
}

// 较上月末：数量用整数，金额用亿元
const formatSignedChange = (change, asCount) => {
  const n = toNum(change)
  if (n === null || n === 0) return '-'
  const body = asCount ? formatNumber(Math.abs(n)) : formatAmount(Math.abs(n))
  if (body === '-' || body === '/') return '-'
  return `${n > 0 ? '+' : '-'}${body}`
}

// 工具函数 - 格式化比例（后加x）
const formatRatio = (val) => {
  const n = toNum(val)
  if (n === null) return '/'
  if (n === 0) return '-'
  return n.toFixed(2) + 'x'
}

// 工具函数 - 认缴比例等显示为百分比（保留2位小数）
const formatPercentRatio = (val) => {
  const n = toNum(val)
  if (n === null) return '/'
  if (n === 0) return '-'
  return (Number(n) * 100).toFixed(2) + '%'
}

// 日期显示为 YYYY-MM-DD（投资人名录表头用）
const formatDateOnly = (v) => {
  if (v == null || v === '') return ''
  const s = String(v)
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.substring(0, 10)
  return s
}

// 工具函数 - 格式化百分比（NIRR/GIRR）
const formatPercent = (val) => {
  const n = toNum(val)
  if (n === null) return '/'
  if (n === 0) return '-'
  return (n * 100).toFixed(2) + '%'
}

// API 请求函数
const performanceApi = {
  getDates: () => axios.get('/api/performance/versions/dates'),
  getVersions: (date) => axios.get(`/api/performance/versions?date=${date}`),
  getVersionHistory: (date) => axios.get(`/api/performance/versions/history?date=${date}`),
  createVersion: (data) => axios.post('/api/performance/versions', data, { timeout: 0 }),
  getVersionRunLogs: (version) => axios.get(`/api/performance/versions/${encodeURIComponent(version)}/logs`),
  getVersionProgress: (version) => axios.get(`/api/performance/versions/${encodeURIComponent(version)}/progress`),
  lockVersion: (version, locked) => axios.patch(`/api/performance/versions/${encodeURIComponent(version)}/lock`, { locked }),
  deleteVersion: (version) => axios.delete(`/api/performance/versions/${encodeURIComponent(version)}`),
  getManagerIndicator: (version) => axios.get(`/api/performance/dashboard/manager?version=${encodeURIComponent(version)}`),
  getManagerFunds: (version) => axios.get(`/api/performance/dashboard/manager-funds?version=${encodeURIComponent(version)}`),
  getFunds: (version) => axios.get(`/api/performance/dashboard/funds?version=${encodeURIComponent(version)}`),
  getInvestors: (version, fund) => axios.get(`/api/performance/dashboard/investors?version=${encodeURIComponent(version)}&fund=${encodeURIComponent(fund)}`),
  getFundPerformance: (version, fund) => axios.get(`/api/performance/dashboard/fund-performance?version=${encodeURIComponent(version)}&fund=${encodeURIComponent(fund)}`),
  getFundPortfolio: (version, fund) => axios.get(`/api/performance/dashboard/fund-portfolio?version=${encodeURIComponent(version)}&fund=${encodeURIComponent(fund)}`),
  getProjectCashflow: (version, fund) => axios.get(`/api/performance/dashboard/project-cashflow?version=${encodeURIComponent(version)}&fund=${encodeURIComponent(fund)}`),
  getPortfolio: (version) => axios.get(`/api/performance/dashboard/portfolio?version=${encodeURIComponent(version)}`),
  getPortfolioDetail: (version) => axios.get(`/api/performance/dashboard/portfolio-detail?version=${encodeURIComponent(version)}`),
  getPortfolioDetailSf: (version) => axios.get(`/api/performance/dashboard/portfolio-detail-sf?version=${encodeURIComponent(version)}`),
  getSpvDetail: (version) => axios.get(`/api/performance/dashboard/spv-detail?version=${encodeURIComponent(version)}`),
  getUnderlying: (version) => axios.get(`/api/performance/dashboard/underlying?version=${encodeURIComponent(version)}`),
  getUnderlyingCompanies: (version, type) => axios.get(`/api/performance/dashboard/underlying-companies?version=${encodeURIComponent(version)}&type=${type}`),
  getIpoCompanies: (version, type) => axios.get(`/api/performance/dashboard/ipo-companies?version=${encodeURIComponent(version)}&type=${type}`),
  getListedEnterprises: (version, status = '已上市') => axios.get(`/api/performance/dashboard/listed-enterprises?version=${encodeURIComponent(version)}&status=${encodeURIComponent(status)}`),
  getRegionCompanies: (version, type) => axios.get(`/api/performance/dashboard/region-companies?version=${encodeURIComponent(version)}&type=${type}`),
  getIndicators: () => axios.get('/api/performance/config/indicators'),
  updateIndicators: (data) => axios.put('/api/performance/config/indicators', data),
  createShare: (data) => axios.post('/api/performance/share/create', data),
  exportManagerFunds: (version) => axios.post('/api/performance/exports/manager-funds', { version }, { responseType: 'blob' }),
  exportInvestors: (version, fund) => axios.post('/api/performance/exports/investors', { version, fund }, { responseType: 'blob' }),
  exportFundPerformance: (version, fund) => axios.post('/api/performance/exports/fund-performance', { version, fund }, { responseType: 'blob' }),
  exportFundPortfolio: (version, fund) => axios.post('/api/performance/exports/fund-portfolio', { version, fund }, { responseType: 'blob' }),
  exportProjectCashflow: (version, fund) => axios.post('/api/performance/exports/project-cashflow', { version, fund }, { responseType: 'blob' }),
  exportPortfolioDetail: (version) => axios.post('/api/performance/exports/portfolio-detail', { version }, { responseType: 'blob' }),
  exportPortfolioDetailSf: (version) => axios.post('/api/performance/exports/portfolio-detail-sf', { version }, { responseType: 'blob' }),
  exportSpvDetail: (version) => axios.post('/api/performance/exports/spv-detail', { version }, { responseType: 'blob' }),
  exportPortfolio: (version) => axios.post('/api/performance/exports/portfolio', { version }, { responseType: 'blob' }),
  exportFundProducts: (version) => axios.post('/api/performance/exports/fund-products', { version }, { responseType: 'blob' }),
  exportIpoCompanies: (version, type) => axios.post('/api/performance/exports/ipo-companies', { version, type }, { responseType: 'blob' }),
  exportListedEnterprises: (version, status = '已上市') => axios.post('/api/performance/exports/listed-enterprises', { version, status }, { responseType: 'blob' }),
  exportUnderlyingCompanies: (version, type) => axios.post('/api/performance/exports/underlying-companies', { version, type }, { responseType: 'blob' }),
  exportRegionCompanies: (version, type) => axios.post('/api/performance/exports/region-companies', { version, type }, { responseType: 'blob' }),
}

// 下载文件工具
const downloadFile = (blobResponse, filename) => {
  const url = window.URL.createObjectURL(new Blob([blobResponse]))
  const link = document.createElement('a')
  link.href = url
  link.setAttribute('download', filename)
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.URL.revokeObjectURL(url)
}

// 版本日期格式化
const formatVersionDate = (version) => {
  if (!version) return ''
  const d = version.substring(0, 8)
  return `${d.substring(0, 4)}-${d.substring(4, 6)}-${d.substring(6, 8)}`
}

// 根据月份值（Date 或 'YYYY-MM'）得到该月最后一天的日期字符串 'YYYY-MM-DD'
const getLastDayOfMonth = (monthValue) => {
  if (!monthValue) return null
  let year, month
  if (monthValue instanceof Date) {
    year = monthValue.getFullYear()
    month = monthValue.getMonth() + 1
  } else if (typeof monthValue === 'string') {
    const parts = monthValue.split('-').map(Number)
    if (parts.length >= 2) {
      year = parts[0]
      month = parts[1]
    } else return null
  } else return null
  const lastDay = new Date(year, month, 0).getDate()
  return `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
}

const MONTH_NAMES = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月']

/** 选择年月：顶部年份 + 12 个月网格（参考飞书/图2） */
function MonthYearPicker({ value, onChange, placeholder = '选择年月', style, disabled = false }) {
  const [visible, setVisible] = useState(false)
  const [year, setYear] = useState(() => value ? value.getFullYear() : new Date().getFullYear())

  useEffect(() => {
    if (visible) setYear(value ? value.getFullYear() : new Date().getFullYear())
  }, [visible, value])

  const open = () => {
    if (disabled) return
    setVisible(true)
  }

  const selectMonth = (monthIndex) => {
    onChange(new Date(year, monthIndex, 1))
    setVisible(false)
  }

  const display = value
    ? `${value.getFullYear()}年${value.getMonth() + 1}月`
    : ''

  const content = (
    <div className="perf-month-year-picker">
      <div className="perf-month-year-header">
        <span className="perf-month-year-nav" onClick={() => setYear((y) => y - 1)}>«</span>
        <span className="perf-month-year-title">{year} 年</span>
        <span className="perf-month-year-nav" onClick={() => setYear((y) => y + 1)}>»</span>
      </div>
      <div className="perf-month-year-grid">
        {MONTH_NAMES.map((name, i) => (
          <button
            key={i}
            type="button"
            className={`perf-month-year-cell ${value && value.getFullYear() === year && value.getMonth() === i ? 'active' : ''}`}
            onClick={() => selectMonth(i)}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  )

  return (
    <Popover
      trigger="click"
      position="bottom"
      popupVisible={disabled ? false : visible}
      onVisibleChange={(v) => {
        if (!disabled) setVisible(v)
      }}
      content={content}
      disabled={disabled}
    >
      <Input
        readOnly
        disabled={disabled}
        value={display}
        placeholder={placeholder}
        style={{ width: 160, cursor: disabled ? 'not-allowed' : 'pointer', ...style }}
        prefix={<IconCalendar />}
        onClick={open}
      />
    </Popover>
  )
}

// 模态框头部信息组件
function ModalInfo({ version, unit = '人民币', onExport, onClose, dateLabel = '数据截至日期' }) {
  return (
    <div className={`perf-modal-header${(onExport || onClose) ? ' perf-modal-header-with-action' : ''}`}>
      <span>单位：{unit}</span>
      <span>{dateLabel}：{formatVersionDate(version)}</span>
      <span>版本号：{version}</span>
      {(onExport || onClose) && (
        <div className="perf-modal-header-actions">
          {onExport && (
            <Button
              type="primary"
              className="perf-export-btn"
              icon={<IconDownload />}
              onClick={onExport}
            >
              导出底稿
            </Button>
          )}
          {onClose && (
            <Button className="perf-close-btn" onClick={onClose}>
              关闭
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

// 管理人指标卡（母/直投/备案SPV/非备案SPV + 认缴/实缴/累计分配）
function ManagerCard({ data, config, onClick }) {
  const items = [
    { label: '母基金数量', value: formatNumber(data?.fofNum), sub: (data?.fofSinceYear != null && data?.fofSinceYear !== '') ? `自${data.fofSinceYear}年起` : (config?.fofNumDesc || ''), descKey: 'fofNumDesc' },
    { label: '直投基金数量', value: formatNumber(data?.directNum), sub: (data?.directSinceYear != null && data?.directSinceYear !== '') ? `自${data.directSinceYear}年起` : (config?.directNumDesc || ''), descKey: 'directNumDesc' },
    { label: '备案SPV数量', value: formatNumber(data?.spvNum), sub: config?.spvNumDesc || '', descKey: 'spvNumDesc' },
    { label: '非备案SPV数量', value: formatNumber(data?.spvNumF), sub: config?.spvNumFDesc || '', descKey: 'spvNumFDesc' },
    { label: '认缴管理规模', value: formatAmount(data?.subAmount), change: data?.subAdd, subLabel: '较上年度增加', valueRed: true, descKey: 'subAmountDesc' },
    { label: '实缴管理规模', value: formatAmount(data?.paidInAmount), change: data?.paidInAdd, subLabel: '较上年度增加', valueRed: true, descKey: 'paidInAmountDesc' },
    { label: '累计分配总额', value: formatAmount(data?.disAmount), change: data?.disAdd, subLabel: '较上年度增加', valueRed: true, descKey: 'disAmountDesc' },
  ]

  return (
    <div className="perf-section perf-clickable" onClick={onClick}>
      <div className="perf-section-title">管理人指标</div>
      <div className="perf-indicator-grid perf-indicator-grid-7">
        {items.map((item, idx) => (
          <div key={idx} className="perf-indicator-item">
            <div className="perf-indicator-label">
              {config && item.sub && !item.subLabel ? (
                <Tooltip content={item.sub}><span>{item.label}</span></Tooltip>
              ) : (
                <IndicatorLabel label={item.label} desc={item.descKey ? config?.[item.descKey] : null} />
              )}
            </div>
            <div className={`perf-indicator-value ${item.change != null && item.change > 0 ? 'positive' : item.change != null && item.change < 0 ? 'negative' : ''} ${item.valueRed ? 'perf-indicator-value-red' : ''}`}>
              {item.value}
            </div>
            {(item.subLabel || item.sub) && (
              <div className="perf-indicator-sub">
                {item.subLabel ? `${item.subLabel}: ${item.change != null && item.change !== 0 ? formatAmount(item.change) : '-'}` : item.sub}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

// 投资组合板块（参考设计图：左侧子基金/直投项目区隔指标块，每基金拆成投/退两列；整体组合左侧色块+子基金/直投项目区隔）
function PortfolioSection({ funds, portfolioFunds, overall, config, onFundPortfolio, onPortfolioDetail, onSpvDetail, onIpoProgressDetail, onExport }) {
  const fundMap = (portfolioFunds || []).reduce((acc, r) => { acc[r.fund] = r; return acc }, {})
  // 投资组合列名取自 b_investment_indicator.fund
  const portfolioFundNames = (portfolioFunds || []).map(r => r.fund)

  const subFundRows = [
    { label: '投/退数量', keyInvest: 'fund_inv', keyExit: 'fund_exit', fmt: formatNumber, descKey: 'fundInvExitDesc' },
    { label: '认缴/退出', keyInvest: 'fund_sub', keyExit: 'fund_exit_amount', fmt: formatAmount, descKey: 'fundSubExitDesc' },
    { label: '实缴/回款', keyInvest: 'fund_paidin', keyExit: 'fund_receive', fmt: formatAmount, descKey: 'fundPaidinReceiveDesc' },
  ]
  const directRows = [
    { label: '投/退数量', keyInvest: 'project_inv', keyExit: 'project_exit', fmt: formatNumber, descKey: 'projectInvExitDesc' },
    { label: '实缴/回款', keyInvest: 'project_paidin', keyExit: 'project_receive', fmt: formatAmount, descKey: 'projectPaidinReceiveDesc' },
  ]

  return (
    <div className="perf-section">
      <div className="perf-section-header-with-export">
        <div className="perf-section-title">投资组合</div>
        {onExport ? (
          <Button
            type="primary"
            className="perf-export-btn"
            icon={<IconDownload />}
            onClick={onExport}
          >
            导出底稿
          </Button>
        ) : null}
      </div>
      {/* 各基金：左侧子基金/直投项目标签区隔，每基金投/退两列 */}
      {portfolioFundNames.length > 0 && (
        <div className="perf-fund-table-wrap perf-portfolio-wrap" style={{ marginBottom: 24 }}>
          <table className="perf-fund-table perf-portfolio-table">
            <thead>
              <tr>
                <th className="perf-portfolio-label-col perf-sticky-col" rowSpan={2}>指标</th>
                {portfolioFundNames.map(fund => (
                  <th key={fund} colSpan={2} className="perf-portfolio-fund-th">{fund}</th>
                ))}
              </tr>
              <tr>
                {portfolioFundNames.flatMap(fund => [
                  <th key={`${fund}-投`} className="perf-portfolio-invest-th">投</th>,
                  <th key={`${fund}-退`} className="perf-portfolio-exit-th">退</th>,
                ])}
              </tr>
            </thead>
            <tbody>
              <tr className="perf-portfolio-group-row">
                <td className="perf-portfolio-group-label perf-sticky-col">子基金</td>
                {portfolioFundNames.map((f, i) => <td key={`empty-sf-${i}`} className="perf-portfolio-empty" colSpan={2} />)}
              </tr>
              {subFundRows.map((s, ri) => (
                <tr key={`sf-${ri}`}>
                  <td className="perf-portfolio-metric-label perf-sticky-col">
                    <IndicatorLabel label={s.label} desc={config?.[s.descKey]} />
                  </td>
                  {portfolioFundNames.flatMap(fund => {
                    const row = fundMap[fund]
                    return [
                      <td key={`${fund}-投`} className="perf-clickable-cell perf-invest-cell" onClick={() => onFundPortfolio(fund)}>{row ? s.fmt(row[s.keyInvest]) : '-'}</td>,
                      <td key={`${fund}-退`} className="perf-clickable-cell perf-exit-cell" onClick={() => onFundPortfolio(fund)}>{row ? s.fmt(row[s.keyExit]) : '-'}</td>,
                    ]
                  })}
                </tr>
              ))}
              <tr className="perf-portfolio-group-row">
                <td className="perf-portfolio-group-label perf-sticky-col">直投项目</td>
                {portfolioFundNames.flatMap((f, i) => [<td key={`e2-${f}-${i}`} className="perf-portfolio-empty" colSpan={2} />])}
              </tr>
              {directRows.map((s, ri) => (
                <tr key={`dp-${ri}`}>
                  <td className="perf-portfolio-metric-label perf-sticky-col">
                    <IndicatorLabel label={s.label} desc={config?.[s.descKey]} />
                  </td>
                  {portfolioFundNames.flatMap(fund => {
                    const row = fundMap[fund]
                    return [
                      <td key={`${fund}-投`} className="perf-clickable-cell perf-invest-cell" onClick={() => onFundPortfolio(fund)}>{row ? s.fmt(row[s.keyInvest]) : '-'}</td>,
                      <td key={`${fund}-退`} className="perf-clickable-cell perf-exit-cell" onClick={() => onFundPortfolio(fund)}>{row ? s.fmt(row[s.keyExit]) : '-'}</td>,
                    ]
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {/* 整体组合：直投项目 + 子基金组合 */}
      {overall && (
        <div className="perf-portfolio-overall-section">
          <div className="perf-section-title">直投项目</div>
          <div className="perf-direct-board">
            <div className="perf-direct-scopes">
              <div className="perf-scope-card">
                <div className="perf-scope-card-title">整体项目</div>
                {[
                  { label: '项目数量', value: formatNumber(overall.project_inv), change: overall.project_inv_change, isCount: true, descKey: 'projectInvAccDesc' },
                  { label: '退出数量', value: formatNumber(overall.project_exit), change: overall.project_exit_change, isCount: true, descKey: 'projectExitAccDesc' },
                  { label: '在持数量', value: formatNumber(overall.project_h), change: overall.project_h_change, isCount: true },
                  { label: 'SPV累计投资金额', value: formatAmount(overall.spv_paidin), change: overall.spv_paidin_change, descKey: 'spvPaidinAccDesc', isSpv: true },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="perf-scope-metric perf-clickable"
                    onClick={item.isSpv ? onSpvDetail : () => onPortfolioDetail('directOnly')}
                  >
                    <div className="perf-scope-metric-label">
                      <IndicatorLabel label={item.label} desc={config?.[item.descKey]} />
                    </div>
                    <div className="perf-scope-metric-value">{item.value}</div>
                    <div className="perf-scope-metric-change">较上月末 {formatSignedChange(item.change, item.isCount)}</div>
                  </div>
                ))}
              </div>

              <div className="perf-scope-card">
                <div className="perf-scope-card-title">全口径 (含SPV)</div>
                <div className="perf-scope-metric perf-clickable" onClick={() => onPortfolioDetail('directOnly')}>
                  <div className="perf-scope-metric-label">
                    <IndicatorLabel label="投资金额" desc={config?.projectPaidinAccDesc} />
                  </div>
                  <div className="perf-scope-metric-value">{formatAmount(overall.project_paidin)}</div>
                  <div className="perf-scope-metric-change">较上月末 {formatSignedChange(overall.project_paidin_change)}</div>
                </div>
                <div className="perf-scope-metric perf-clickable" onClick={() => onPortfolioDetail('directOnly')}>
                  <div className="perf-scope-metric-label">MOC</div>
                  <div className="perf-scope-metric-value">{formatRatio(overall.q_moc)}</div>
                </div>
                <div className="perf-scope-metric perf-clickable" onClick={() => onPortfolioDetail('directOnly')}>
                  <div className="perf-scope-metric-label">DPI</div>
                  <div className="perf-scope-metric-value">{formatRatio(overall.q_dpi)}</div>
                </div>
                <div className="perf-scope-metric-row">
                  <div className="perf-scope-metric perf-clickable" onClick={() => onPortfolioDetail('directOnly')}>
                    <div className="perf-scope-metric-label">总价值</div>
                    <div className="perf-scope-metric-value perf-scope-metric-value-sm">{formatAmount(overall.q_total_value)}</div>
                    <div className="perf-scope-metric-change">较上月末 {formatSignedChange(overall.q_total_value_change)}</div>
                  </div>
                  <div className="perf-scope-metric perf-clickable" onClick={() => onPortfolioDetail('directOnly')}>
                    <div className="perf-scope-metric-label">
                      <IndicatorLabel label="回款金额" desc={config?.projectReceiveAccDesc} />
                    </div>
                    <div className="perf-scope-metric-value perf-scope-metric-value-sm">{formatAmount(overall.project_receive)}</div>
                    <div className="perf-scope-metric-change">较上月末 {formatSignedChange(overall.project_receive_change)}</div>
                  </div>
                </div>
              </div>

              <div className="perf-scope-card">
                <div className="perf-scope-card-title">穿透口径</div>
                <div className="perf-scope-metric perf-clickable" onClick={() => onPortfolioDetail('directOnly')}>
                  <div className="perf-scope-metric-label">投资金额</div>
                  <div className="perf-scope-metric-value">{formatAmount(overall.project_paidin_ct)}</div>
                  <div className="perf-scope-metric-change">较上月末 {formatSignedChange(overall.project_paidin_change_ct)}</div>
                </div>
                <div className="perf-scope-metric perf-clickable" onClick={() => onPortfolioDetail('directOnly')}>
                  <div className="perf-scope-metric-label">MOC</div>
                  <div className="perf-scope-metric-value">{formatRatio(overall.c_moc)}</div>
                </div>
                <div className="perf-scope-metric perf-clickable" onClick={() => onPortfolioDetail('directOnly')}>
                  <div className="perf-scope-metric-label">DPI</div>
                  <div className="perf-scope-metric-value">{formatRatio(overall.c_dpi)}</div>
                </div>
                <div className="perf-scope-metric-row">
                  <div className="perf-scope-metric perf-clickable" onClick={() => onPortfolioDetail('directOnly')}>
                    <div className="perf-scope-metric-label">总价值</div>
                    <div className="perf-scope-metric-value perf-scope-metric-value-sm">{formatAmount(overall.c_total_value)}</div>
                    <div className="perf-scope-metric-change">较上月末 {formatSignedChange(overall.c_total_value_change)}</div>
                  </div>
                  <div className="perf-scope-metric perf-clickable" onClick={() => onPortfolioDetail('directOnly')}>
                    <div className="perf-scope-metric-label">回款金额</div>
                    <div className="perf-scope-metric-value perf-scope-metric-value-sm">{formatAmount(overall.project_receive_ct)}</div>
                    <div className="perf-scope-metric-change">较上月末 {formatSignedChange(overall.project_receive_change_ct)}</div>
                  </div>
                </div>
              </div>
            </div>

            <div className="perf-status-bars">
              {[
                {
                  key: 'ipo',
                  status: '已上市',
                  label: '已上市',
                  nested: false,
                  num: overall.ipo_num,
                  costA: overall.ipo_cost_a,
                  valueA: overall.ipo_valuation_a,
                  mocA: overall.ipo_moc_a,
                  cost: overall.ipo_cost,
                  value: overall.ipo_valuation,
                  moc: overall.ipo_moc,
                },
                {
                  key: 'ipo_h',
                  status: '在持上市',
                  label: '其中：在持上市',
                  nested: true,
                  num: overall.ipo_num_h,
                  costA: overall.ipo_cost_h_a,
                  valueA: overall.ipo_value_h_a,
                  mocA: overall.ipo_moc_h_a,
                  cost: overall.ipo_cost_h,
                  value: overall.ipo_value_h,
                  moc: overall.ipo_moc_h,
                },
                {
                  key: 'sl',
                  status: '已受理',
                  label: '已受理',
                  nested: false,
                  num: overall.sl_num,
                  costA: overall.sl_cost_a,
                  valueA: overall.sl_valuation_a,
                  mocA: overall.sl_moc_a,
                  cost: overall.sl_cost,
                  value: overall.sl_valuation,
                  moc: overall.sl_moc,
                },
                {
                  key: 'fd',
                  status: '辅导备案',
                  label: '已辅导',
                  nested: false,
                  num: overall.fd_num,
                  costA: overall.fd_cost_a,
                  valueA: overall.fd_valuation_a,
                  mocA: overall.fd_moc_a,
                  cost: overall.fd_cost,
                  value: overall.fd_valuation,
                  moc: overall.fd_moc,
                },
                {
                  key: 'o',
                  status: '其他',
                  label: '其他',
                  nested: false,
                  num: overall.o_num,
                  costA: overall.o_cost_a,
                  valueA: overall.o_valuation_a,
                  mocA: overall.o_moc_a,
                  cost: overall.o_cost,
                  value: overall.o_valuation,
                  moc: overall.o_moc,
                },
              ].map((row) => (
                <div
                  key={row.key}
                  className={`perf-status-bar${row.nested ? ' nested' : ''}${onIpoProgressDetail ? ' perf-clickable' : ''}`}
                  onClick={onIpoProgressDetail ? () => onIpoProgressDetail(row.status) : undefined}
                >
                  <div className="perf-status-bar-name">{row.label}</div>
                  <div className="perf-status-bar-metrics">
                    <div className="perf-status-metric">
                      <span className="perf-status-sub">数量</span>
                      <span className="perf-status-num">{formatNumber(row.num)}</span>
                    </div>
                    <div className="perf-status-metric">
                      <span className="perf-status-sub">成本</span>
                      <span className="perf-status-num">{formatAmount(row.costA)}</span>
                    </div>
                    <div className="perf-status-metric">
                      <span className="perf-status-sub">总价值</span>
                      <span className="perf-status-num">{formatAmount(row.valueA)}</span>
                    </div>
                    <div className="perf-status-metric">
                      <span className="perf-status-sub">MOC</span>
                      <span className="perf-status-num">{formatRatio(row.mocA)}</span>
                    </div>
                    <div className="perf-status-metric">
                      <span className="perf-status-sub">成本(穿透)</span>
                      <span className="perf-status-num">{formatAmount(row.cost)}</span>
                    </div>
                    <div className="perf-status-metric">
                      <span className="perf-status-sub">总价值(穿透)</span>
                      <span className="perf-status-num">{formatAmount(row.value)}</span>
                    </div>
                    <div className="perf-status-metric">
                      <span className="perf-status-sub">MOC(穿透)</span>
                      <span className="perf-status-num">{formatRatio(row.moc)}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="perf-section-title" style={{ marginTop: 20 }}>子基金组合</div>
          <div className="perf-indicator-grid perf-indicator-grid-6">
            {[
              { label: '累计投资数量', value: formatNumber(overall.fund_inv), change: overall.fund_inv_change, descKey: 'fundInvAccDesc' },
              { label: '累计认缴金额', value: formatAmount(overall.fund_sub), change: overall.fund_sub_change, descKey: 'fundSubAccDesc' },
              { label: '累计实缴金额', value: formatAmount(overall.fund_paidin), change: overall.fund_paidin_change, descKey: 'fundPaidinAccDesc' },
              { label: '累计退出数量', value: formatNumber(overall.fund_exit), change: overall.fund_exit_change, isExit: true, descKey: 'fundExitAccDesc' },
              { label: '累计退出金额', value: formatAmount(overall.fund_exit_amount), change: overall.fund_exit_amount_change, isExit: true, descKey: 'fundExitAmountAccDesc' },
              { label: '累计回款金额', value: formatAmount(overall.fund_receive), change: overall.fund_receive_change, isExit: true, descKey: 'fundReceiveAccDesc' },
            ].map((item, idx) => (
              <div key={idx} className="perf-indicator-item perf-clickable" onClick={onPortfolioDetail}>
                <div className="perf-indicator-label">
                  <IndicatorLabel label={item.label} desc={config?.[item.descKey]} />
                </div>
                <div className={`perf-indicator-value ${item.isExit ? 'perf-exit-value' : ''}`}>{item.value}</div>
                <div className="perf-indicator-sub">较上月末{item.change != null && toNum(item.change) !== 0 ? (toNum(item.change) > 0 ? '+' : '') + formatAmount(item.change) : '-'}</div>
              </div>
            ))}
          </div>
          <div className="perf-indicator-grid perf-indicator-grid-6" style={{ marginTop: 12 }}>
            {[
              { label: '累计投资数量（外部）', value: formatNumber(overall.fund_inv_w), change: overall.fund_inv_change_w, descKey: 'fundInvAccDesc' },
              { label: '累计认缴金额（外部）', value: formatAmount(overall.fund_sub_w), change: overall.fund_sub_change_w, descKey: 'fundSubAccDesc' },
              { label: '累计实缴金额（外部）', value: formatAmount(overall.fund_paidin_w), change: overall.fund_paidin_change_w, descKey: 'fundPaidinAccDesc' },
              { label: '累计退出数量（外部）', value: formatNumber(overall.fund_exit_w), change: overall.fund_exit_change_w, isExit: true, descKey: 'fundExitAccDesc' },
              { label: '累计退出金额（外部）', value: formatAmount(overall.fund_exit_amount_w), change: overall.fund_exit_amount_change_w, isExit: true, descKey: 'fundExitAmountAccDesc' },
              { label: '累计回款金额（外部）', value: formatAmount(overall.fund_receive_w), change: overall.fund_receive_change_w, isExit: true, descKey: 'fundReceiveAccDesc' },
            ].map((item, idx) => (
              <div key={`sf-${idx}`} className="perf-indicator-item perf-clickable" onClick={() => onPortfolioDetail('externalSf')}>
                <div className="perf-indicator-label">
                  <IndicatorLabel label={item.label} desc={config?.[item.descKey]} />
                </div>
                <div className={`perf-indicator-value ${item.isExit ? 'perf-exit-value' : ''}`}>{item.value}</div>
                <div className="perf-indicator-sub">较上月末{item.change != null && toNum(item.change) !== 0 ? (toNum(item.change) > 0 ? '+' : '') + formatAmount(item.change) : '-'}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

// 底层资产板块（参考设计图：两行排布，左侧累计/当前组合色块，右侧四张指标卡，紧凑布局）
function UnderlyingSection({ data, config, onCompanies, onIpo, onRegion }) {
  const cumulative = data?.cumulative
  const current = data?.current

  const renderCard = (label, val1, sub1, val2, sub2, onClick, key, desc) => (
    <div key={key} className="perf-underlying-item perf-clickable" onClick={onClick}>
      <div className="perf-underlying-item-label">
        <IndicatorLabel label={label} desc={desc} />
      </div>
      <div className="perf-underlying-values">
        <div className="perf-underlying-metric">
          <div className="perf-underlying-val perf-underlying-val-main">{val1}</div>
          {sub1 && <div className="perf-underlying-sub">{sub1}</div>}
        </div>
        {val2 != null && (
          <div className="perf-underlying-metric">
            <div className="perf-underlying-val perf-underlying-val-secondary">{val2}</div>
            {sub2 && <div className="perf-underlying-sub">{sub2}</div>}
          </div>
        )}
      </div>
    </div>
  )

  const cumulativeCards = [
    { label: '底层资产/数量', v1: formatNumber(cumulative?.project_num_a), s1: '项目数量', v2: formatNumber(cumulative?.company_num_a), s2: '企业数量', onClick: () => onCompanies('cumulative'), descKey: 'projectNumADesc' },
    { label: '底层资产/金额', v1: formatAmount(cumulative?.total_amount_a), s1: '投资金额', v2: formatAmount(cumulative?.ct_amount_a), s2: '穿透成本', onClick: () => onCompanies('cumulative'), descKey: 'totalAmountADesc' },
    { label: '上市企业', v1: formatNumber(cumulative?.ipo_num_a), s1: '数量', v2: formatAmount(cumulative?.ipo_amount_a), s2: '穿透成本', onClick: () => onIpo('cumulative'), descKey: 'ipoNumADesc' },
    { label: '上海地区企业', v1: formatNumber(cumulative?.sh_num_a), s1: '数量', v2: formatAmount(cumulative?.sh_amount_a), s2: '投资金额', onClick: () => onRegion('cumulative'), descKey: 'shNumADesc' },
  ]
  const currentCards = [
    { label: '底层资产/数量', v1: formatNumber(current?.project_num), s1: '项目数量', v2: formatNumber(current?.company_num), s2: '企业数量', onClick: () => onCompanies('current'), descKey: 'projectNumDesc' },
    { label: '底层资产/金额', v1: formatAmount(current?.total_amount), s1: '投资金额', v2: formatAmount(current?.ct_amount), s2: '穿透成本', onClick: () => onCompanies('current'), descKey: 'totalAmountDesc' },
    { label: '上市企业', v1: formatNumber(current?.ipo_num), s1: '数量', v2: formatAmount(current?.ipo_amount), s2: '穿透成本', onClick: () => onIpo('current'), descKey: 'ipoNumDesc' },
    { label: '上海地区企业', v1: formatNumber(current?.sh_num), s1: '数量', v2: formatAmount(current?.sh_amount), s2: '投资金额', onClick: () => onRegion('current'), descKey: 'shNumDesc' },
  ]

  return (
    <div className="perf-section">
      <div className="perf-section-title">底层资产</div>
      <div className="perf-underlying-rows">
        <div className="perf-underlying-row">
          <div className="perf-underlying-label perf-underlying-label-cumulative">累计组合</div>
          <div className="perf-underlying-cards">
            {cumulativeCards.map((c, i) => renderCard(c.label, c.v1, c.s1, c.v2, c.s2, c.onClick, `cum-${i}`, config?.[c.descKey]))}
          </div>
        </div>
        <div className="perf-underlying-row">
          <div className="perf-underlying-label perf-underlying-label-current">当前组合</div>
          <div className="perf-underlying-cards">
            {currentCards.map((c, i) => renderCard(c.label, c.v1, c.s1, c.v2, c.s2, c.onClick, `cur-${i}`, config?.[c.descKey]))}
          </div>
        </div>
      </div>
      <div className="perf-underlying-footnote">
        注：底层资产与穿透数据为上月数据源，所显示数据为回顾时点数据较上月末数据。
      </div>
    </div>
  )
}

// 主应用组件
function PerformanceApp() {
  const [dates, setDates] = useState([])
  const [versions, setVersions] = useState([])
  const [selectedDate, setSelectedDate] = useState('')
  const [selectedVersion, setSelectedVersion] = useState('')
  const [loading, setLoading] = useState(false)
  const [systemConfig, setSystemConfig] = useState({})

  // 数据状态
  const [managerData, setManagerData] = useState(null)
  const [fundsData, setFundsData] = useState({ funds: [], indicators: {} })
  const [portfolioData, setPortfolioData] = useState({ funds: [], overall: null })
  const [underlyingData, setUnderlyingData] = useState({ cumulative: null, current: null })

  // 弹窗状态
  const [modal, setModal] = useState({ type: null, fund: null, modalType: null })
  const [modalData, setModalData] = useState(null)
  const [modalLoading, setModalLoading] = useState(false)

  // 数据版本更新弹窗：月份选择（每项为 Date 或 null，表示该月）
  const [versionUpdateMonths, setVersionUpdateMonths] = useState([{ value: new Date() }])
  const [versionUpdateExisting, setVersionUpdateExisting] = useState({})
  const [versionUpdateSubmitting, setVersionUpdateSubmitting] = useState(false)
  const [versionUpdateProgress, setVersionUpdateProgress] = useState([]) // [{ version, percent, phaseLabel, status, statusMessage }]
  const [versionRunLogVisible, setVersionRunLogVisible] = useState(false)
  const [versionRunLogTitle, setVersionRunLogTitle] = useState('')
  const [versionRunLogLines, setVersionRunLogLines] = useState([])
  const [permissions, setPermissions] = useState({
    levelName: null,
    canView: false,
    canConfig: false,
    canOpenModal: false,
    canExport: false
  })

  const formatVersionRunLogs = (logs) => {
    if (!Array.isArray(logs) || logs.length === 0) return ['（暂无执行日志）']
    return logs.map((l) => {
      const parts = [
        `#${l.step_no ?? '-'}`,
        `[${l.layer || '-'}]`,
        l.event || '-',
        l.interface_name || l.target_table || '-',
      ]
      if (l.target_table) parts.push(`→ ${l.target_table}`)
      if (l.query_rows != null) parts.push(`查询=${l.query_rows}`)
      if (l.inserted_rows != null) parts.push(`写入=${l.inserted_rows}`)
      if (l.duration_ms != null) parts.push(`${l.duration_ms}ms`)
      if (l.message) parts.push(l.message)
      return parts.join(' ')
    })
  }

  const showVersionRunLogs = (title, logs) => {
    setVersionRunLogTitle(title)
    setVersionRunLogLines(formatVersionRunLogs(logs))
    setVersionRunLogVisible(true)
  }

  const openModal = (type, fund = null, modalType = null) => {
    // 数据版本更新、分享等配置类弹窗不受 canOpenModal 限制
    const configTypes = ['versionUpdate', 'share']
    if (!configTypes.includes(type) && !permissions.canOpenModal) {
      Message.warning('当前会员等级不可查看业绩明细弹窗，如需查看请升级会员')
      return
    }
    setModal({ type, fund, modalType })
    setModalData(
      type === 'investors' ? { list: [] } :
      type === 'fundPerformance' ? { indicator: [], cashflow: [] } :
      null
    )
    if (type === 'versionUpdate') {
      setVersionUpdateMonths([{ value: new Date() }])
      setVersionUpdateExisting({})
    }
  }

  const closeModal = () => {
    setModal({ type: null, fund: null, modalType: null })
    setModalData(null)
  }

  // 加载日期列表（防御：保证 dates 始终为数组）
  const loadDates = async () => {
    try {
      const res = await performanceApi.getDates()
      if (res.data?.success) {
        const dateList = Array.isArray(res.data.data?.dates) ? res.data.data.dates : []
        setDates(dateList)
        if (dateList.length > 0) {
          setSelectedDate(dateList[0])
        }
        return dateList
      }
    } catch (error) {
      console.error('加载日期失败:', error)
      setDates([])
    }
    return []
  }

  // 加载版本列表（防御：保证 versions 始终为数组，避免白屏）
  const loadVersions = async (date) => {
    if (!date) return []
    try {
      const res = await performanceApi.getVersions(date)
      if (res.data?.success) {
        const versionList = Array.isArray(res.data.data?.versions) ? res.data.data.versions : []
        setVersions(versionList)
        setSelectedVersion(versionList[0]?.version ?? '')
        return versionList
      } else {
        setVersions([])
        setSelectedVersion('')
        return []
      }
    } catch (error) {
      console.error('加载版本失败:', error)
      setVersions([])
      setSelectedVersion('')
      return []
    }
  }

  // 加载系统配置
  const loadSystemConfig = async () => {
    try {
      const res = await performanceApi.getIndicators()
      if (res.data.success) {
        setSystemConfig(res.data.data || {})
      }
    } catch (error) {
      console.error('加载系统配置失败:', error)
    }
  }

  // 加载当前用户在业绩看板中的权限
  const loadPermissions = async () => {
    try {
      const res = await axios.get('/api/performance/permissions')
      if (res.data?.success && res.data.data) {
        setPermissions(res.data.data)
      }
    } catch (error) {
      console.error('加载业绩看板权限失败:', error)
    }
  }

  // 加载看板数据
  const loadDashboardData = async (version) => {
    if (!version) return
    setLoading(true)
    try {
      const [managerRes, fundsRes, portfolioRes, underlyingRes] = await Promise.all([
        performanceApi.getManagerIndicator(version),
        performanceApi.getFunds(version),
        performanceApi.getPortfolio(version),
        performanceApi.getUnderlying(version),
      ])
      if (managerRes.data?.success) setManagerData(managerRes.data.data ?? null)
      if (fundsRes.data?.success) {
        const fd = fundsRes.data.data
        setFundsData(fd && Array.isArray(fd.funds) ? { funds: fd.funds, indicators: fd.indicators ?? {} } : { funds: [], indicators: {} })
      }
      if (portfolioRes.data?.success) {
        const pd = portfolioRes.data.data
        setPortfolioData(pd && (Array.isArray(pd.funds) || pd.overall != null) ? { funds: pd.funds ?? [], overall: pd.overall ?? null } : { funds: [], overall: null })
      }
      if (underlyingRes.data?.success) {
        const ud = underlyingRes.data.data
        setUnderlyingData(ud ? { cumulative: ud.cumulative ?? null, current: ud.current ?? null } : { cumulative: null, current: null })
      }
    } catch (error) {
      console.error('加载看板数据失败:', error)
    } finally {
      setLoading(false)
    }
  }

  // 加载弹窗数据
  useEffect(() => {
    if (!modal.type || !selectedVersion) return
    if (['investors', 'fundPerformance', 'fundPortfolio', 'projectCashflow'].includes(modal.type) && !modal.fund) return
    setModalLoading(true)
    
    const loadModalData = async () => {
      try {
        let res
        switch (modal.type) {
          case 'managerFunds':
            res = await performanceApi.getManagerFunds(selectedVersion)
            break
          case 'investors':
            res = await performanceApi.getInvestors(selectedVersion, modal.fund)
            break
          case 'fundPerformance':
            res = await performanceApi.getFundPerformance(selectedVersion, modal.fund)
            break
          case 'fundPortfolio':
            res = await performanceApi.getFundPortfolio(selectedVersion, modal.fund)
            break
          case 'projectCashflow':
            res = await performanceApi.getProjectCashflow(selectedVersion, modal.fund)
            break
          case 'portfolioDetail':
            res = modal.modalType === 'externalSf'
              ? await performanceApi.getPortfolioDetailSf(selectedVersion)
              : await performanceApi.getPortfolioDetail(selectedVersion)
            break
          case 'spvDetail':
            res = await performanceApi.getSpvDetail(selectedVersion)
            break
          case 'underlyingCompanies':
            res = await performanceApi.getUnderlyingCompanies(selectedVersion, modal.modalType)
            break
          case 'ipoCompanies':
            res = await performanceApi.getIpoCompanies(selectedVersion, modal.modalType)
            break
          case 'listedEnterprises':
            res = await performanceApi.getListedEnterprises(selectedVersion, modal.modalType || '已上市')
            break
          case 'regionCompanies':
            res = await performanceApi.getRegionCompanies(selectedVersion, modal.modalType)
            break
          default:
            return
        }
        // 兼容响应拦截器是否解包 response.data 的两种情况
        const body = (res && res.data && res.data.success !== undefined) ? res.data : res
        console.log('[loadModalData] modal:', modal.type, 'body.success:', body?.success, 'body.data keys:', body?.data ? Object.keys(body.data) : 'null', 'list length:', body?.data?.list?.length)
        if (body && body?.success && body?.data != null) {
          setModalData(body.data)
        } else if (modal.type === 'investors') {
          setModalData({ list: body?.data?.list ?? [] })
        } else if (modal.type === 'fundPerformance') {
          setModalData({ indicator: body?.data?.indicator ?? [], cashflow: body?.data?.cashflow ?? [] })
        } else if (modal.type === 'fundPortfolio' || modal.type === 'portfolioDetail' || modal.type === 'spvDetail') {
          setModalData({ list: body?.data?.list ?? [] })
        }
      } catch (error) {
        console.error('加载弹窗数据失败:', error)
        if (modal.type === 'investors') setModalData({ list: [] })
        if (modal.type === 'fundPerformance') setModalData({ indicator: [], cashflow: [] })
        if (modal.type === 'fundPortfolio' || modal.type === 'portfolioDetail' || modal.type === 'spvDetail') setModalData({ list: [] })
      } finally {
        setModalLoading(false)
      }
    }
    
    loadModalData()
  }, [modal, selectedVersion])

  // 补偿滚动条宽度，确保表头/合计表与数据表列线对齐
  // 原理：数据表在 scroll 容器内，宽度受滚动条扣减；表头/合计表在外部，
  // 需将 width 缩至 (100% - scrollbarWidth) 使 content area 与数据表一致。
  // 注意：不能用 paddingRight（box-sizing: content-box 下 padding 加在 content 外侧，不会缩小 content area）。
  useEffect(() => {
    if (!modal.type || !modalData) return
    const timer = setTimeout(() => {
      requestAnimationFrame(() => {
        const scrollEl = document.querySelector('.perf-mgr-data-scroll')
        if (!scrollEl) return
        const scrollbarWidth = scrollEl.offsetWidth - scrollEl.clientWidth
        const header = scrollEl.parentElement?.querySelector('.perf-mgr-header-table')
        const footer = scrollEl.parentElement?.querySelector('.perf-mgr-footer-table')
        if (header) header.style.width = scrollbarWidth > 0 ? `calc(100% - ${scrollbarWidth}px)` : ''
        if (footer) footer.style.width = scrollbarWidth > 0 ? `calc(100% - ${scrollbarWidth}px)` : ''
      })
    }, 80)
    return () => clearTimeout(timer)
  }, [modal.type, modalData])

  useEffect(() => {
    loadDates()
    loadSystemConfig()
    loadPermissions()
  }, [])

  useEffect(() => {
    if (selectedDate) {
      loadVersions(selectedDate)
    }
  }, [selectedDate])

  useEffect(() => {
    if (selectedVersion) {
      loadDashboardData(selectedVersion)
    }
  }, [selectedVersion])

  // 数据版本更新弹窗：根据已选月份拉取已有版本，用于预览下一版本号
  useEffect(() => {
    if (modal.type !== 'versionUpdate') return
    const dates = versionUpdateMonths
      .map((item) => getLastDayOfMonth(item.value))
      .filter(Boolean)
    if (dates.length === 0) {
      setVersionUpdateExisting({})
      return
    }
    const next = {}
    let done = 0
    const maybeFinish = () => {
      done += 1
      if (done === dates.length) setVersionUpdateExisting({ ...next })
    }
    dates.forEach((date) => {
      performanceApi.getVersions(date).then((res) => {
        if (res.data.success && res.data.data.versions && res.data.data.versions.length > 0) {
          next[date] = { maxVersion: res.data.data.versions[0].version }
        }
        maybeFinish()
      }).catch(maybeFinish)
    })
  }, [modal.type, versionUpdateMonths])

  // 导出文件
  const handleExport = async (type, fund) => {
  if (!permissions.canExport) {
    Message.warning('当前会员等级不支持导出业绩看板数据，如需导出请升级为 VIP 会员')
    return
  }
    try {
      let res
      const date = new Date().toISOString().split('T')[0].replace(/-/g, '')
      let filename
      
      switch (type) {
        case 'managerFunds':
          res = await performanceApi.exportManagerFunds(selectedVersion)
          filename = `${selectedVersion}-在管产品清单-${date}.xlsx`
          break
        case 'investors':
          res = await performanceApi.exportInvestors(selectedVersion, fund)
          filename = `${selectedVersion}-${fund}-投资人名录-${date}.xlsx`
          break
        case 'fundPerformance':
          res = await performanceApi.exportFundPerformance(selectedVersion, fund)
          filename = `${selectedVersion}-${fund}-基金业绩指标及现金流底表-${date}.xlsx`
          break
        case 'fundPortfolio':
          res = await performanceApi.exportFundPortfolio(selectedVersion, fund)
          filename = `${selectedVersion}-${fund}-基金投资组合明细-${date}.xlsx`
          break
        case 'projectCashflow':
          res = await performanceApi.exportProjectCashflow(selectedVersion, fund)
          filename = `${selectedVersion}-${fund}-项目现金流及业绩指标-${date}.xlsx`
          break
        case 'portfolioDetail':
          if (modal.modalType === 'externalSf') {
            res = await performanceApi.exportPortfolioDetailSf(selectedVersion)
            filename = `${selectedVersion}-外部子基金投资组合明细-${date}.xlsx`
          } else {
            res = await performanceApi.exportPortfolioDetail(selectedVersion)
            filename = `${selectedVersion}-基金投资组合明细-${date}.xlsx`
          }
          break
        case 'spvDetail':
          res = await performanceApi.exportSpvDetail(selectedVersion)
          filename = `${selectedVersion}-SPV投资组合明细-${date}.xlsx`
          break
        case 'fundProducts':
          res = await performanceApi.exportFundProducts(selectedVersion)
          filename = `${selectedVersion}-基金产品指标-${date}.xlsx`
          break
        case 'portfolio':
          res = await performanceApi.exportPortfolio(selectedVersion)
          filename = `${selectedVersion}-投资组合-${date}.xlsx`
          break
        case 'ipoCompanies':
          res = await performanceApi.exportIpoCompanies(selectedVersion, modal.modalType)
          filename = `${selectedVersion}-上市企业明细-${date}.xlsx`
          break
        case 'listedEnterprises': {
          const status = modal.modalType || '已上市'
          const titleMap = {
            已上市: '已上市企业明细',
            在持上市: '在持上市企业明细',
            已受理: '已受理企业明细',
            辅导备案: '已辅导企业明细',
            其他: '其他企业明细',
          }
          res = await performanceApi.exportListedEnterprises(selectedVersion, status)
          filename = `${selectedVersion}-${titleMap[status] || '上市进展企业明细'}-${date}.xlsx`
          break
        }
        case 'underlyingCompanies':
          res = await performanceApi.exportUnderlyingCompanies(selectedVersion, modal.modalType)
          filename = `${selectedVersion}-底层企业明细-${modal.modalType === 'cumulative' ? '累计' : '当前'}-${date}.xlsx`
          break
        case 'regionCompanies':
          res = await performanceApi.exportRegionCompanies(selectedVersion, modal.modalType)
          filename = `${selectedVersion}-区域企业明细-${modal.modalType === 'cumulative' ? '累计' : '当前'}-${date}.xlsx`
          break
        default:
          return
      }
      
      downloadFile(res.data, filename)
      Message.success('导出成功')
    } catch (error) {
      console.error('导出失败:', error)
      Message.error('导出失败')
    }
  }

  // 渲染弹窗内容
  const renderModalContent = () => {
    if (modalLoading) return <Spin />
    if (!modalData) return <div>暂无数据</div>
    
    switch (modal.type) {
      case 'managerFunds': {
        const mgrList = modalData.list || []

        // 按 fund_type 分组（仅显示指定类型）
        const ALLOWED_FUND_TYPES = ['母基金', '直投基金', '内部备案SPV', '内部非备案SPV']
        const mgrGroups = {}
        mgrList.forEach((r) => {
          const type = r.fund_type || '其他'
          if (!ALLOWED_FUND_TYPES.includes(type)) return
          if (!mgrGroups[type]) mgrGroups[type] = []
          mgrGroups[type].push(r)
        })
        const typeOrder = ['母基金', '直投基金', '内部备案SPV', '内部非备案SPV']
        const sortedMgrTypes = Object.keys(mgrGroups).sort((a, b) => {
          const ia = typeOrder.indexOf(a)
          const ib = typeOrder.indexOf(b)
          if (ia !== -1 && ib !== -1) return ia - ib
          if (ia !== -1) return -1
          if (ib !== -1) return 1
          return a.localeCompare(b)
        })

        const mgrSum = { sub_amount: 0, sub_add: 0, paid_in_amount: 0, paid_in_add: 0, dis_amount: 0, dis_add: 0 }
        const mgrColgroup = (
          <colgroup>
            <col style={{ width: 48 }} />
            <col style={{ width: 160 }} />
            <col style={{ width: 110 }} />
            <col style={{ width: 120 }} />
            <col style={{ width: 120 }} />
            <col style={{ width: 130 }} />
            <col style={{ width: 120 }} />
            <col style={{ width: 120 }} />
            <col style={{ width: 120 }} />
            <col style={{ width: 120 }} />
            <col style={{ width: 120 }} />
            <col style={{ width: 120 }} />
          </colgroup>
        )

        const formatDateCell = (val) => {
          if (!val) return '-'
          const s = String(val)
          if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.substring(0, 10)
          return s
        }

        return (
          <div className="perf-modal-fundperf-wrap">
            <div className="perf-modal-header perf-modal-header-with-action">
              <span>单位：人民币元</span>
              <span>数据截至日期：{formatVersionDate(selectedVersion)}</span>
              <span>版本号：{selectedVersion}</span>
              <Button
                type="primary"
                className="perf-export-btn"
                icon={<IconDownload />}
                onClick={() => handleExport('managerFunds', null)}
                style={{ marginLeft: 'auto' }}
              >
                导出底稿
              </Button>
            </div>
            <table className="perf-table perf-table-bordered perf-mgr-header-table">
              {mgrColgroup}
              <thead>
                <tr>
                  <th>序号</th>
                  <th>基金名称</th>
                  <th>基金类型</th>
                  <th>投资期开始日</th>
                  <th>备案时间</th>
                  <th>备案编号</th>
                  <th>认缴规模</th>
                  <th>本年新增认缴</th>
                  <th>实缴规模</th>
                  <th>本年新增实缴</th>
                  <th>累计分配金额</th>
                  <th>本年新增分配</th>
                </tr>
              </thead>
            </table>
            <div className="perf-mgr-data-scroll">
              <table className="perf-table perf-table-bordered perf-mgr-data-table">
                {mgrColgroup}
                <tbody>
                  {sortedMgrTypes.map((type) => {
                    const rows = mgrGroups[type]
                    const groupSum = { sub_amount: 0, sub_add: 0, paid_in_amount: 0, paid_in_add: 0, dis_amount: 0, dis_add: 0 }
                    rows.forEach((r) => {
                      groupSum.sub_amount += toNum(r.sub_amount) || 0
                      groupSum.sub_add += toNum(r.sub_add) || 0
                      groupSum.paid_in_amount += toNum(r.paid_in_amount) || 0
                      groupSum.paid_in_add += toNum(r.paid_in_add) || 0
                      groupSum.dis_amount += toNum(r.dis_amount) || 0
                      groupSum.dis_add += toNum(r.dis_add) || 0
                    })
                    mgrSum.sub_amount += groupSum.sub_amount
                    mgrSum.sub_add += groupSum.sub_add
                    mgrSum.paid_in_amount += groupSum.paid_in_amount
                    mgrSum.paid_in_add += groupSum.paid_in_add
                    mgrSum.dis_amount += groupSum.dis_amount
                    mgrSum.dis_add += groupSum.dis_add
                    return (
                      <React.Fragment key={type}>
                        {rows.map((row, i) => (
                          <tr key={`${type}-${i}`}>
                            <td>{i + 1}</td>
                            <td>{row.fund}</td>
                            <td>{row.fund_type}</td>
                            <td>{formatDateCell(row.inv_start)}</td>
                            <td>{formatDateCell(row.ba_date)}</td>
                            <td>{row.ba_num || '-'}</td>
                            <td>{formatAmountYuan(row.sub_amount)}</td>
                            <td>{formatAmountYuan(row.sub_add)}</td>
                            <td>{formatAmountYuan(row.paid_in_amount)}</td>
                            <td>{formatAmountYuan(row.paid_in_add)}</td>
                            <td>{formatAmountYuan(row.dis_amount)}</td>
                            <td>{formatAmountYuan(row.dis_add)}</td>
                          </tr>
                        ))}
                        <tr className="perf-table-group-summary">
                          <td colSpan={6} style={{ fontWeight: 500 }}>小计（{type}）</td>
                          <td>{formatAmountYuan(groupSum.sub_amount)}</td>
                          <td>{formatAmountYuan(groupSum.sub_add)}</td>
                          <td>{formatAmountYuan(groupSum.paid_in_amount)}</td>
                          <td>{formatAmountYuan(groupSum.paid_in_add)}</td>
                          <td>{formatAmountYuan(groupSum.dis_amount)}</td>
                          <td>{formatAmountYuan(groupSum.dis_add)}</td>
                        </tr>
                      </React.Fragment>
                    )
                  })}
                  {mgrList.length === 0 && (
                    <tr>
                      <td colSpan={12} style={{ textAlign: 'center' }}>暂无数据</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {mgrList.length > 0 && (
              <table className="perf-table perf-table-bordered perf-mgr-footer-table">
                {mgrColgroup}
                <tbody>
                  <tr className="perf-table-summary">
                    <td>合计</td>
                    <td>-</td>
                    <td>-</td>
                    <td>-</td>
                    <td>-</td>
                    <td>-</td>
                    <td>{formatAmountYuan(mgrSum.sub_amount)}</td>
                    <td>{formatAmountYuan(mgrSum.sub_add)}</td>
                    <td>{formatAmountYuan(mgrSum.paid_in_amount)}</td>
                    <td>{formatAmountYuan(mgrSum.paid_in_add)}</td>
                    <td>{formatAmountYuan(mgrSum.dis_amount)}</td>
                    <td>{formatAmountYuan(mgrSum.dis_add)}</td>
                  </tr>
                </tbody>
              </table>
            )}
          </div>
        )
      }
      case 'investors': {
        const invList = modalData.list || []
        const firstRow = invList[0]
        const d1 = formatDateOnly(firstRow?.first_date)
        const d2 = formatDateOnly(firstRow?.second_date)
        const d3 = formatDateOnly(firstRow?.third_date)
        const invSum = { subscription_amount: 0, paidin: 0, distribution: 0, first_amount: 0, second_amount: 0, third_amount: 0 }
        invList.forEach((r) => {
          invSum.subscription_amount += toNum(r.subscription_amount) || 0
          invSum.paidin += toNum(r.paidin) || 0
          invSum.distribution += toNum(r.distribution) || 0
          invSum.first_amount += toNum(r.first_amount) || 0
          invSum.second_amount += toNum(r.second_amount) || 0
          invSum.third_amount += toNum(r.third_amount) || 0
        })
        return (
          <div className="perf-modal-investors-wrap">
            <div className="perf-modal-header perf-modal-header-with-action">
              <span>单位：人民币元</span>
              <span>数据截至日期：{formatVersionDate(selectedVersion)}</span>
              <span>版本号：{selectedVersion}</span>
              <Button
                type="primary"
                icon={<IconDownload />}
                className="perf-export-btn"
                onClick={() => handleExport('investors', modal.fund)}
                style={{ marginLeft: 'auto' }}
              >
                导出底稿
              </Button>
            </div>
            <div className="perf-modal-investors-scroll">
              <table className="perf-table perf-table-bordered perf-table-investors">
                <thead>
                  <tr>
                    <th rowSpan={2} className="perf-th-nowrap perf-col-index">序号</th>
                    <th rowSpan={2} className="perf-th-nowrap perf-col-fund">基金名称</th>
                    <th rowSpan={2} className="perf-th-nowrap perf-col-lp-type">合伙人类型</th>
                    <th rowSpan={2} className="perf-th-lp">投资人名称</th>
                    <th rowSpan={2} className="perf-th-nowrap perf-col-num">认缴金额</th>
                    <th rowSpan={2} className="perf-th-nowrap perf-col-num">认缴比例</th>
                    <th rowSpan={2} className="perf-th-nowrap perf-col-num">累计实缴金额</th>
                    <th rowSpan={2} className="perf-th-nowrap perf-col-num">累计分配金额</th>
                    <th colSpan={3} className="perf-th-nowrap perf-col-num">最近三次分配</th>
                  </tr>
                  <tr>
                    <th className="perf-th-nowrap">{d1 || '-'}</th>
                    <th className="perf-th-nowrap">{d2 || '-'}</th>
                    <th className="perf-th-nowrap">{d3 || '-'}</th>
                  </tr>
                </thead>
                <tbody>
                  {invList.map((row, i) => (
                    <tr key={i}>
                      <td className="perf-td-nowrap perf-col-index">{i + 1}</td>
                      <td className="perf-td-nowrap perf-col-fund" title={row.fund ?? modal.fund}>{row.fund ?? modal.fund}</td>
                      <td className="perf-td-nowrap perf-col-lp-type">{row.lp_type}</td>
                      <td className="perf-td-lp" title={row.lp || ''}>{row.lp}</td>
                      <td>{formatAmountYuan(row.subscription_amount)}</td>
                      <td>{formatPercentRatio(row.subscription_ratio)}</td>
                      <td>{formatAmountYuan(row.paidin)}</td>
                      <td>{formatAmountYuan(row.distribution)}</td>
                      <td>{formatAmountYuan(row.first_amount)}</td>
                      <td>{formatAmountYuan(row.second_amount)}</td>
                      <td>{formatAmountYuan(row.third_amount)}</td>
                    </tr>
                  ))}
                </tbody>
                {invList.length > 0 && (
                  <tfoot>
                    <tr className="perf-table-summary">
                      <td className="perf-col-index">合计</td>
                      <td className="perf-col-fund">-</td>
                      <td className="perf-col-lp-type">-</td>
                      <td className="perf-td-lp">-</td>
                      <td>{formatAmountYuan(invSum.subscription_amount)}</td>
                      <td>-</td>
                      <td>{formatAmountYuan(invSum.paidin)}</td>
                      <td>{formatAmountYuan(invSum.distribution)}</td>
                      <td>{formatAmountYuan(invSum.first_amount)}</td>
                      <td>{formatAmountYuan(invSum.second_amount)}</td>
                      <td>{formatAmountYuan(invSum.third_amount)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        )
      }
      case 'fundPerformance': {
        const indList = modalData.indicator || []
        const cashList = modalData.cashflow || []
        const fpCashColgroup = (
          <colgroup>
            <col style={{ width: 48 }} />
            <col style={{ width: 140 }} />
            <col style={{ width: 200 }} />
            <col style={{ width: 120 }} />
            <col style={{ width: 130 }} />
            <col style={{ width: 150 }} />
          </colgroup>
        )
        return (
          <div className="perf-modal-fundperf-wrap">
            <div className="perf-modal-header perf-modal-header-with-action">
              <span>单位：人民币元</span>
              <span>数据截至日期：{formatVersionDate(selectedVersion)}</span>
              <span>版本号：{selectedVersion}</span>
              <Button
                type="primary"
                className="perf-export-btn"
                icon={<IconDownload />}
                onClick={() => handleExport('fundPerformance', modal.fund)}
                style={{ marginLeft: 'auto' }}
              >
                导出底稿
              </Button>
            </div>
            {/* 上半部分：基金业绩指标，不参与滚动 */}
            <div className="perf-modal-fundperf-inner">
              <div className="perf-fundperf-section-title">基金业绩指标</div>
              <table className="perf-table perf-table-bordered perf-table-fundperf">
                <thead>
                  <tr>
                    <th className="perf-col-index">序号</th>
                    <th>基金名称</th>
                    <th>投资人认缴</th>
                    <th>投资人实缴</th>
                    <th>投资人分配</th>
                    <th>TVPI</th>
                    <th>DPI</th>
                    <th>RVPI</th>
                    <th>NIRR</th>
                  </tr>
                </thead>
                <tbody>
                  {indList.map((row, i) => (
                    <tr key={i}>
                      <td className="perf-col-index">{i + 1}</td>
                      <td>{row.fund}</td>
                      <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.lp_sub)}</td>
                      <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.paidin)}</td>
                      <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.distribution)}</td>
                      <td className="perf-td-num perf-col-ratio">{formatRatio(row.tvpi)}</td>
                      <td className="perf-td-num perf-col-ratio">{formatRatio(row.dpi)}</td>
                      <td className="perf-td-num perf-col-ratio">{formatRatio(row.rvpi)}</td>
                      <td className="perf-td-num">{formatPercent(row.nirr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* 下半部分：现金流明细表，三段式布局（表头固定 + 数据滚动） */}
            <div className="perf-fundperf-section-title">现金流明细表</div>
            <table className="perf-table perf-table-bordered perf-table-fundperf perf-table-fundperf-cashflow perf-mgr-header-table">
              {fpCashColgroup}
              <thead>
                <tr>
                  <th className="perf-col-index">序号</th>
                  <th>基金名称</th>
                  <th className="perf-th-lp">投资人名称</th>
                  <th className="perf-td-center">交易类型</th>
                  <th>交易时间</th>
                  <th>交易金额</th>
                </tr>
              </thead>
            </table>
            <div className="perf-modal-fundperf-scroll-cashflow perf-mgr-data-scroll">
              <table className="perf-table perf-table-bordered perf-table-fundperf perf-table-fundperf-cashflow perf-mgr-data-table">
                {fpCashColgroup}
                <tbody>
                  {cashList.map((row, i) => (
                    <tr key={i}>
                      <td className="perf-col-index">{i + 1}</td>
                      <td>{row.fund}</td>
                      <td className="perf-td-lp" title={row.lp || ''}>{row.lp}</td>
                      <td className="perf-td-center">{row.transaction_type}</td>
                      <td>{row.transaction_date ? String(row.transaction_date).substring(0, 10) : ''}</td>
                      <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.transaction_amount)}</td>
                    </tr>
                  ))}
                  {cashList.length === 0 && (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center' }}>暂无数据</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )
      }
      case 'fundPortfolio': {
        const list = modalData.list || []
        const subFundRows = list.filter(r => r.transaction_type === '子基金')
        const directRows = list.filter(r => r.transaction_type === '直投项目')

        const sumGroup = (rows) => {
          const sum = {
            acc_sub: 0,
            change_sub: 0,
            acc_paidin: 0,
            change_paidin: 0,
            acc_exit: 0,
            change_exit: 0,
            acc_receive: 0,
            change_receive: 0,
            unrealized: 0,
            change_unrealized: 0,
            total_value: 0,
          }
          rows.forEach((r) => {
            sum.acc_sub += toNum(r.acc_sub) || 0
            sum.change_sub += toNum(r.change_sub) || 0
            sum.acc_paidin += toNum(r.acc_paidin) || 0
            sum.change_paidin += toNum(r.change_paidin) || 0
            sum.acc_exit += toNum(r.acc_exit) || 0
            sum.change_exit += toNum(r.change_exit) || 0
            sum.acc_receive += toNum(r.acc_receive) || 0
            sum.change_receive += toNum(r.change_receive) || 0
            sum.unrealized += toNum(r.unrealized) || 0
            sum.change_unrealized += toNum(r.change_unrealized) || 0
            sum.total_value += toNum(r.total_value) || 0
          })
          const moc = sum.acc_paidin ? sum.total_value / sum.acc_paidin : null
          const dpi = sum.acc_paidin ? sum.acc_receive / sum.acc_paidin : null
          return { ...sum, moc, dpi }
        }

        const subFundSum = sumGroup(subFundRows)
        const directSum = sumGroup(directRows)
        const allSum = sumGroup(list)
        allSum.moc = allSum.acc_paidin ? allSum.total_value / allSum.acc_paidin : null
        allSum.dpi = allSum.acc_paidin ? allSum.acc_receive / allSum.acc_paidin : null

        const renderDataRow = (row, index) => (
          <tr key={`${row.transaction_type || ''}-${row.project || ''}-${index}`}>
            <td className="perf-col-index">{index}</td>
            <td className="perf-col-type">{row.transaction_type}</td>
            <td className="perf-col-project">{row.project}</td>
            <td className="perf-col-date">{row.first_date ? String(row.first_date).substring(0, 10) : ''}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.acc_sub)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.change_sub)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.acc_paidin)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.change_paidin)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.acc_exit)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.change_exit)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.acc_receive)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.change_receive)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.unrealized)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.change_unrealized)}</td>
            <td className="perf-td-num perf-col-total-value">{formatAmountYuan(row.total_value)}</td>
            <td className="perf-td-num perf-col-ratio">{formatRatio(row.moc)}</td>
            <td className="perf-td-num perf-col-ratio">{formatRatio(row.dpi)}</td>
            <td className="perf-td-num perf-col-ratio">{formatPercentRatio(row.irr)}</td>
          </tr>
        )

        const fpColgroup = (
          <colgroup>
            <col style={{ width: 48 }} />
            <col style={{ width: 90 }} />
            <col style={{ width: 160 }} />
            <col style={{ width: 120 }} />
            <col style={{ width: 120 }} /><col style={{ width: 120 }} />
            <col style={{ width: 120 }} /><col style={{ width: 120 }} />
            <col style={{ width: 120 }} /><col style={{ width: 120 }} />
            <col style={{ width: 120 }} /><col style={{ width: 120 }} />
            <col style={{ width: 120 }} /><col style={{ width: 120 }} />
            <col style={{ width: 120 }} />
            <col style={{ width: 75 }} /><col style={{ width: 75 }} /><col style={{ width: 75 }} />
          </colgroup>
        )

        const renderSummaryRow = (sum, label, count) => (
          <tr className="perf-table-summary">
            <td className="perf-col-index">{label}</td>
            <td className="perf-col-type perf-summary-count" colSpan={2}>{count}</td>
            <td className="perf-col-date" />
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(sum.acc_sub)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(sum.change_sub)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(sum.acc_paidin)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(sum.change_paidin)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(sum.acc_exit)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(sum.change_exit)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(sum.acc_receive)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(sum.change_receive)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(sum.unrealized)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(sum.change_unrealized)}</td>
            <td className="perf-td-num perf-col-total-value">{formatAmountYuan(sum.total_value)}</td>
            <td className="perf-td-num perf-col-ratio">{formatRatio(sum.moc)}</td>
            <td className="perf-td-num perf-col-ratio">{formatRatio(sum.dpi)}</td>
            <td className="perf-td-num perf-col-ratio">-</td>
          </tr>
        )

        return (
          <div className="perf-modal-fundperf-wrap">
            <div className="perf-modal-header perf-modal-header-with-action">
              <span>单位：人民币元</span>
              <span>数据截至日期：{formatVersionDate(selectedVersion)}</span>
              <span>版本号：{selectedVersion}</span>
              <Button
                type="primary"
                className="perf-export-btn"
                icon={<IconDownload />}
                onClick={() => handleExport('fundPortfolio', modal.fund)}
                style={{ marginLeft: 'auto' }}
              >
                导出底稿
              </Button>
            </div>
            <div className="perf-fundperf-section-title">基金投资组合明细</div>
            {/* 单一滚动容器：横向+纵向，单表+sticky thead 确保列对齐和固定列 */}
            <div className="perf-fp-scroll">
              <table className="perf-table perf-table-bordered perf-table-fundportfolio perf-fp-table" style={{ tableLayout: 'fixed' }}>
                {fpColgroup}
                <thead>
                  <tr>
                    <th className="perf-col-index" rowSpan={2}>序号</th>
                    <th className="perf-col-type" rowSpan={2}>投资类别</th>
                    <th className="perf-col-project" rowSpan={2}>项目名称</th>
                    <th className="perf-col-date" rowSpan={2}>投资时间</th>
                    <th colSpan={2} className="perf-col-amount">认缴金额</th>
                    <th colSpan={2} className="perf-col-amount">实缴金额</th>
                    <th colSpan={2} className="perf-col-amount">退出金额</th>
                    <th colSpan={2} className="perf-col-amount">回款金额</th>
                    <th colSpan={2} className="perf-col-amount">未实现价值</th>
                    <th className="perf-col-total-value" rowSpan={2}>总价值</th>
                    <th className="perf-col-ratio" rowSpan={2}>MOC</th>
                    <th className="perf-col-ratio" rowSpan={2}>DPI</th>
                    <th className="perf-col-ratio" rowSpan={2}>IRR</th>
                  </tr>
                  <tr>
                    <th className="perf-col-amount">累计值</th>
                    <th className="perf-col-amount">本月变动</th>
                    <th className="perf-col-amount">累计值</th>
                    <th className="perf-col-amount">本月变动</th>
                    <th className="perf-col-amount">累计值</th>
                    <th className="perf-col-amount">本月变动</th>
                    <th className="perf-col-amount">累计值</th>
                    <th className="perf-col-amount">本月变动</th>
                    <th className="perf-col-amount">累计值</th>
                    <th className="perf-col-amount">本月变动</th>
                  </tr>
                </thead>
                <tbody>
                  {subFundRows.map((row, idx) => renderDataRow(row, idx + 1))}
                  {subFundRows.length > 0 && renderSummaryRow(subFundSum, '小计', `子基金个数：${subFundRows.length} 个`)}
                </tbody>
                <tbody>
                  {directRows.map((row, idx) => renderDataRow(row, subFundRows.length + idx + 1))}
                  {directRows.length > 0 && renderSummaryRow(directSum, '小计', `直投项目个数：${directRows.length} 个`)}
                </tbody>
                {list.length > 0 && (
                  <tbody>
                    {renderSummaryRow(allSum, '合计', `总项目个数：${list.length} 个`)}
                  </tbody>
                )}
              </table>
            </div>
          </div>
        )
      }
      case 'portfolioDetail': {
        const list = modalData.list || []
        const subFundRows = list.filter(r => r.transaction_type === '子基金')
        const directRows = list.filter(r => r.transaction_type === '直投项目')

        const sumGroup = (rows) => {
          const sum = {
            acc_sub: 0,
            change_sub: 0,
            acc_paidin: 0,
            change_paidin: 0,
            acc_exit: 0,
            change_exit: 0,
            acc_receive: 0,
            change_receive: 0,
            unrealized: 0,
            change_unrealized: 0,
            total_value: 0,
          }
          rows.forEach((r) => {
            sum.acc_sub += toNum(r.acc_sub) || 0
            sum.change_sub += toNum(r.change_sub) || 0
            sum.acc_paidin += toNum(r.acc_paidin) || 0
            sum.change_paidin += toNum(r.change_paidin) || 0
            sum.acc_exit += toNum(r.acc_exit) || 0
            sum.change_exit += toNum(r.change_exit) || 0
            sum.acc_receive += toNum(r.acc_receive) || 0
            sum.change_receive += toNum(r.change_receive) || 0
            sum.unrealized += toNum(r.unrealized) || 0
            sum.change_unrealized += toNum(r.change_unrealized) || 0
            sum.total_value += toNum(r.total_value) || 0
          })
          const moc = sum.acc_paidin ? sum.total_value / sum.acc_paidin : null
          const dpi = sum.acc_paidin ? sum.acc_receive / sum.acc_paidin : null
          return { ...sum, moc, dpi }
        }

        const subFundSum = sumGroup(subFundRows)
        const directSum = sumGroup(directRows)
        const isDirectOnly = modal.modalType === 'directOnly'
        const isExternalSf = modal.modalType === 'externalSf'
        const allSum = isDirectOnly ? { ...directSum } : sumGroup(list)
        allSum.moc = allSum.acc_paidin ? allSum.total_value / allSum.acc_paidin : null
        allSum.dpi = allSum.acc_paidin ? allSum.acc_receive / allSum.acc_paidin : null

        const renderDataRow = (row, index) => (
          <tr key={`${row.transaction_type || ''}-${row.project || ''}-${index}`}>
            <td className="perf-col-index">{index}</td>
            <td className="perf-col-type">{row.transaction_type}</td>
            <td className="perf-col-project">{row.project}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.acc_sub)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.change_sub)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.acc_paidin)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.change_paidin)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.acc_exit)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.change_exit)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.acc_receive)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.change_receive)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.unrealized)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.change_unrealized)}</td>
            <td className="perf-td-num perf-col-total-value">{formatAmountYuan(row.total_value)}</td>
            <td className="perf-td-num perf-col-ratio">{formatRatio(row.moc)}</td>
            <td className="perf-td-num perf-col-ratio">{formatRatio(row.dpi)}</td>
            <td className="perf-td-num perf-col-ratio">{formatPercentRatio(row.irr)}</td>
          </tr>
        )

        const pdColgroup = (
          <colgroup>
            <col style={{ width: 48 }} />
            <col style={{ width: 90 }} />
            <col style={{ width: 160 }} />
            <col style={{ width: 120 }} /><col style={{ width: 120 }} />
            <col style={{ width: 120 }} /><col style={{ width: 120 }} />
            <col style={{ width: 120 }} /><col style={{ width: 120 }} />
            <col style={{ width: 120 }} /><col style={{ width: 120 }} />
            <col style={{ width: 120 }} /><col style={{ width: 120 }} />
            <col style={{ width: 120 }} />
            <col style={{ width: 75 }} /><col style={{ width: 75 }} /><col style={{ width: 75 }} />
          </colgroup>
        )

        const renderSummaryRow = (sum, label, count) => (
          <tr className="perf-table-summary">
            <td className="perf-col-index" colSpan={2}>{label}</td>
            <td className="perf-col-project">{count}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(sum.acc_sub)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(sum.change_sub)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(sum.acc_paidin)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(sum.change_paidin)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(sum.acc_exit)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(sum.change_exit)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(sum.acc_receive)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(sum.change_receive)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(sum.unrealized)}</td>
            <td className="perf-td-num perf-col-amount">{formatAmountYuan(sum.change_unrealized)}</td>
            <td className="perf-td-num perf-col-total-value">{formatAmountYuan(sum.total_value)}</td>
            <td className="perf-td-num perf-col-ratio">{formatRatio(sum.moc)}</td>
            <td className="perf-td-num perf-col-ratio">{formatRatio(sum.dpi)}</td>
            <td className="perf-td-num perf-col-ratio">-</td>
          </tr>
        )

        return (
          <div className="perf-modal-fundperf-wrap">
            <div className="perf-modal-header perf-modal-header-with-action">
              <span>单位：人民币元</span>
              <span>数据截至日期：{formatVersionDate(selectedVersion)}</span>
              <span>版本号：{selectedVersion}</span>
              <Button
                type="primary"
                className="perf-export-btn"
                icon={<IconDownload />}
                onClick={() => handleExport('portfolioDetail', null)}
                style={{ marginLeft: 'auto' }}
              >
                导出底稿
              </Button>
            </div>
            <div className="perf-fundperf-section-title">{
              isDirectOnly
                ? '整体基金投资组合明细-直投项目'
                : isExternalSf
                  ? '整体基金投资组合明细-外部子基金'
                  : '整体基金投资组合明细'
            }</div>
            {/* 单一滚动容器：横向+纵向，单表+sticky thead */}
            <div className="perf-pd-scroll">
              <table className="perf-table perf-table-bordered perf-table-portfolio-detail perf-pd-table" style={{ tableLayout: 'fixed' }}>
                {pdColgroup}
                <thead>
                  <tr>
                    <th className="perf-col-index" rowSpan={2}>序号</th>
                    <th className="perf-col-type" rowSpan={2}>投资类别</th>
                    <th className="perf-col-project" rowSpan={2}>项目名称</th>
                    <th colSpan={2} className="perf-col-amount">认缴金额</th>
                    <th colSpan={2} className="perf-col-amount">实缴金额</th>
                    <th colSpan={2} className="perf-col-amount">退出金额</th>
                    <th colSpan={2} className="perf-col-amount">回款金额</th>
                    <th colSpan={2} className="perf-col-amount">未实现价值</th>
                    <th className="perf-col-total-value" rowSpan={2}>总价值</th>
                    <th className="perf-col-ratio" rowSpan={2}>MOC</th>
                    <th className="perf-col-ratio" rowSpan={2}>DPI</th>
                    <th className="perf-col-ratio" rowSpan={2}>IRR</th>
                  </tr>
                  <tr>
                    <th className="perf-col-amount">累计值</th>
                    <th className="perf-col-amount">本月变动</th>
                    <th className="perf-col-amount">累计值</th>
                    <th className="perf-col-amount">本月变动</th>
                    <th className="perf-col-amount">累计值</th>
                    <th className="perf-col-amount">本月变动</th>
                    <th className="perf-col-amount">累计值</th>
                    <th className="perf-col-amount">本月变动</th>
                    <th className="perf-col-amount">累计值</th>
                    <th className="perf-col-amount">本月变动</th>
                  </tr>
                </thead>
                {isDirectOnly ? (
                  <>
                    <tbody>
                      {directRows.map((row, idx) => renderDataRow(row, idx + 1))}
                    </tbody>
                    {directRows.length > 0 && (
                      <tfoot>
                        {renderSummaryRow(allSum, '合计', `直投项目个数：${directRows.length} 个`)}
                      </tfoot>
                    )}
                  </>
                ) : isExternalSf ? (
                  <>
                    <tbody>
                      {subFundRows.map((row, idx) => renderDataRow(row, idx + 1))}
                    </tbody>
                    {subFundRows.length > 0 && (
                      <tfoot>
                        {renderSummaryRow(subFundSum, '合计', `子基金个数：${subFundRows.length} 个`)}
                      </tfoot>
                    )}
                  </>
                ) : (
                  <>
                    <tbody>
                      {subFundRows.map((row, idx) => renderDataRow(row, idx + 1))}
                      {subFundRows.length > 0 && renderSummaryRow(subFundSum, '小计（子基金）', `子基金个数：${subFundRows.length} 个`)}
                    </tbody>
                    <tbody>
                      {directRows.map((row, idx) => renderDataRow(row, subFundRows.length + idx + 1))}
                      {directRows.length > 0 && renderSummaryRow(directSum, '小计（直投项目）', `直投项目个数：${directRows.length} 个`)}
                    </tbody>
                    {list.length > 0 && (
                      <tfoot>
                        {renderSummaryRow(allSum, '合计', `总项目个数：${list.length} 个`)}
                      </tfoot>
                    )}
                  </>
                )}
              </table>
            </div>
          </div>
        )
      }
      case 'spvDetail': {
        const list = modalData.list || []

        // 项目金额按行累加；基金实缴/外部LP为基金层口径，按基金去重后合计
        const sumGroup = (rows) => {
          const sum = {
            acc_sub: 0,
            acc_paidin: 0,
            acc_receive: 0,
            fund_paid: 0,
            lp_paid: 0,
          }
          const seenFund = new Set()
          rows.forEach((r) => {
            sum.acc_sub += toNum(r.acc_sub) || 0
            sum.acc_paidin += toNum(r.acc_paidin) || 0
            sum.acc_receive += toNum(r.acc_receive) || 0
            const fundKey = r.fund || ''
            if (!seenFund.has(fundKey)) {
              seenFund.add(fundKey)
              sum.fund_paid += toNum(r.fund_paid) || 0
              sum.lp_paid += toNum(r.lp_paid) || 0
            }
          })
          return sum
        }

        const allSum = sumGroup(list)

        return (
          <div className="perf-modal-fundperf-wrap">
            <div className="perf-modal-header perf-modal-header-with-action">
              <span>单位：人民币元</span>
              <span>数据截至日期：{formatVersionDate(selectedVersion)}</span>
              <span>版本号：{selectedVersion}</span>
              <Button
                type="primary"
                className="perf-export-btn"
                icon={<IconDownload />}
                onClick={() => handleExport('spvDetail', null)}
                style={{ marginLeft: 'auto' }}
              >
                导出底稿
              </Button>
            </div>
            <div className="perf-fundperf-section-title">SPV投资组合明细</div>
            <div className="perf-modal-fundperf-scroll">
              <table className="perf-table perf-table-bordered perf-table-fundportfolio perf-table-spv-detail">
                <colgroup>
                  <col style={{ width: 48 }} />
                  <col style={{ width: 160 }} />
                  <col style={{ width: 100 }} />
                  <col style={{ width: 120 }} />
                  <col style={{ width: 100 }} />
                  <col style={{ width: 160 }} />
                  <col style={{ width: 130 }} /><col style={{ width: 130 }} />
                  <col style={{ width: 130 }} /><col style={{ width: 130 }} />
                  <col style={{ width: 130 }} />
                </colgroup>
                <thead>
                  <tr>
                    <th className="perf-col-index">序号</th>
                    <th>基金名称</th>
                    <th>基金类型</th>
                    <th>成立时间</th>
                    <th>投资类别</th>
                    <th>项目名称</th>
                    <th className="perf-col-amount">项目认缴金额累计</th>
                    <th className="perf-col-amount">项目实缴金额累计</th>
                    <th className="perf-col-amount">项目回款金额累计</th>
                    <th className="perf-col-amount">基金实缴累计</th>
                    <th className="perf-col-amount">外部LP实缴累计</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((row, idx) => (
                    <tr key={`spv-${idx}`}>
                      <td className="perf-col-index">{idx + 1}</td>
                      <td>{row.fund || '-'}</td>
                      <td>{row.fund_type || '-'}</td>
                      <td>{row.set_up_date ? String(row.set_up_date).slice(0, 10) : '-'}</td>
                      <td>{row.transaction_type || '-'}</td>
                      <td>{row.project || '-'}</td>
                      <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.acc_sub)}</td>
                      <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.acc_paidin)}</td>
                      <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.acc_receive)}</td>
                      <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.fund_paid)}</td>
                      <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.lp_paid)}</td>
                    </tr>
                  ))}
                  {list.length > 0 && (
                    <tr className="perf-table-summary">
                      <td className="perf-col-index" colSpan={6}>合计</td>
                      <td className="perf-td-num perf-col-amount">{formatAmountYuan(allSum.acc_sub)}</td>
                      <td className="perf-td-num perf-col-amount">{formatAmountYuan(allSum.acc_paidin)}</td>
                      <td className="perf-td-num perf-col-amount">{formatAmountYuan(allSum.acc_receive)}</td>
                      <td className="perf-td-num perf-col-amount">{formatAmountYuan(allSum.fund_paid)}</td>
                      <td className="perf-td-num perf-col-amount">{formatAmountYuan(allSum.lp_paid)}</td>
                    </tr>
                  )}
                  {list.length === 0 && (
                    <tr>
                      <td colSpan={11} style={{ textAlign: 'center', color: '#86909c', padding: '24px 0' }}>暂无数据</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )
      }
      case 'projectCashflow': {
        const indicator = modalData.indicator || null
        const rawList = modalData.cashflow || []
        // 排序：SPV/子基金/企业名称全为空的行（未实现价值汇总）排在最前面
        const isEmpty = (v) => !v || String(v).trim() === ''
        const list = [...rawList].sort((a, b) => {
          const aEmpty = isEmpty(a.spv) && isEmpty(a.sub_fund) && isEmpty(a.company)
          const bEmpty = isEmpty(b.spv) && isEmpty(b.sub_fund) && isEmpty(b.company)
          if (aEmpty && !bEmpty) return -1
          if (!aEmpty && bEmpty) return 1
          return 0
        })
        const pcCashColgroup = (
          <colgroup>
            <col style={{ width: 48 }} />
            <col style={{ width: 120 }} />
            <col style={{ width: 160 }} />
            <col style={{ width: 160 }} />
            <col style={{ width: 180 }} />
            <col style={{ width: 110 }} />
            <col style={{ width: 130 }} />
            <col style={{ width: 150 }} />
          </colgroup>
        )
        return (
          <div className="perf-modal-fundperf-wrap">
            <div className="perf-modal-header perf-modal-header-with-action">
              <span>单位：人民币元</span>
              <span>数据截至日期：{formatVersionDate(selectedVersion)}</span>
              <span>版本号：{selectedVersion}</span>
              <Button
                type="primary"
                className="perf-export-btn"
                icon={<IconDownload />}
                onClick={() => handleExport('projectCashflow', modal.fund)}
                style={{ marginLeft: 'auto' }}
              >
                导出底稿
              </Button>
            </div>
            {/* 上半部分指标表不参与滚动 */}
            <div>
              <div className="perf-fundperf-section-title">项目现金流及业绩指标</div>
              <table className="perf-table perf-table-bordered perf-table-fundperf">
                <thead>
                  <tr>
                    <th className="perf-col-index">序号</th>
                    <th>基金名称</th>
                    <th>投资金额认缴</th>
                    <th>投资金额实缴</th>
                    <th>项目分配</th>
                    <th>GIRR</th>
                    <th>MOC</th>
                  </tr>
                </thead>
                <tbody>
                  {indicator ? (
                    <tr>
                      <td className="perf-col-index">1</td>
                      <td>{indicator.fund}</td>
                      <td className="perf-td-num">{formatAmountYuan(indicator.sub_amount)}</td>
                      <td className="perf-td-num">{formatAmountYuan(indicator.inv_amount)}</td>
                      <td className="perf-td-num">{formatAmountYuan(indicator.exit_amount)}</td>
                      <td className="perf-td-num">{formatPercent(indicator.girr)}</td>
                      <td className="perf-td-num">{formatRatio(indicator.moc)}</td>
                    </tr>
                  ) : (
                    <tr>
                      <td colSpan={7} style={{ textAlign: 'center' }}>暂无数据</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* 下半部分现金流明细表，三段式布局（表头固定 + 数据滚动） */}
            <div className="perf-fundperf-section-title">现金流明细表</div>
            <table className="perf-table perf-table-bordered perf-table-fundperf perf-table-fundperf-cashflow perf-mgr-header-table">
              {pcCashColgroup}
              <thead>
                <tr>
                  <th className="perf-col-index">序号</th>
                  <th>基金名称</th>
                  <th>SPV名称</th>
                  <th>子基金名称</th>
                  <th>被投企业名称</th>
                  <th className="perf-td-center">交易类型</th>
                  <th>交易时间</th>
                  <th>交易金额</th>
                </tr>
              </thead>
            </table>
            <div className="perf-modal-fundperf-scroll-cashflow perf-mgr-data-scroll">
              <table className="perf-table perf-table-bordered perf-table-fundperf perf-table-fundperf-cashflow perf-mgr-data-table">
                {pcCashColgroup}
                <tbody>
                  {list.map((row, i) => (
                    <tr key={i}>
                      <td className="perf-col-index">{i + 1}</td>
                      <td>{row.fund}</td>
                      <td>{row.spv}</td>
                      <td>{row.sub_fund}</td>
                      <td>{row.company}</td>
                      <td className="perf-td-center">{row.transaction_type}</td>
                      <td>{row.transaction_date ? String(row.transaction_date).substring(0, 10) : ''}</td>
                      <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.transaction_amount)}</td>
                    </tr>
                  ))}
                  {list.length === 0 && (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center' }}>暂无数据</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )
      }
      case 'ipoCompanies': {
        const list = modalData.list || []
        const totalAmount = list.reduce((sum, row) => sum + (Number(row.amount) || 0), 0)
        return (
          <div className="perf-modal-investors-wrap perf-ipo-wrap">
            <ModalInfo
              version={selectedVersion}
              unit="人民币元"
              onExport={() => handleExport('ipoCompanies', null)}
            />
            <div className="perf-modal-ipo-scroll">
              <table className="perf-table perf-table-bordered perf-table-ipo">
                <colgroup>
                  <col style={{ width: 48 }} />
                  <col style={{ width: 220 }} />
                  <col style={{ width: 120 }} />
                  <col style={{ width: 220 }} />
                  <col style={{ width: 140 }} />
                </colgroup>
                <thead>
                  <tr>
                    <th className="perf-col-index">序号</th>
                    <th className="perf-col-project">项目简称</th>
                    <th>上市时间</th>
                    <th>所属基金</th>
                    <th className="perf-col-amount">投资金额</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((row, i) => (
                    <tr key={i}>
                      <td className="perf-col-index">{i + 1}</td>
                      <td className="perf-col-project">{row.project}</td>
                      <td>{formatDateOnly(row.ipo_date)}</td>
                      <td>{row.fund}</td>
                      <td className="perf-td-num perf-col-amount">{formatAmountYuan(row.amount)}</td>
                    </tr>
                  ))}
                </tbody>
                {list.length > 0 && (
                  <tfoot>
                    <tr className="perf-table-summary perf-table-ipo-summary-row">
                      <td className="perf-col-index" colSpan={2}>合计</td>
                      <td colSpan={2} style={{ textAlign: 'center' }}>-</td>
                      <td className="perf-td-num perf-col-amount">{formatAmountYuan(totalAmount)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        )
      }
      case 'listedEnterprises': {
        const list = modalData.list || []
        const summary = modalData.summary || {}
        const status = modal.modalType || '已上市'
        const isListedLike = status === '已上市' || status === '在持上市'
        const showDpi = !isListedLike
        const projectCountDedup = summary.projectCountDedup != null
          ? summary.projectCountDedup
          : new Set(list.map((r) => String(r.project || '').trim()).filter(Boolean)).size
        const sumPaid = summary.paid_amount != null
          ? Number(summary.paid_amount)
          : list.reduce((s, r) => s + (Number(r.paid_amount) || 0), 0)
        const sumTotalPaid = summary.total_paid_amount != null
          ? Number(summary.total_paid_amount)
          : list.reduce((s, r) => s + (Number(r.total_paid_amount) || 0), 0)
        const sumRestCost = summary.rest_cost != null
          ? Number(summary.rest_cost)
          : list.reduce((s, r) => s + (Number(r.rest_cost) || 0), 0)
        const sumTotalRestCost = summary.total_rest_cost != null
          ? Number(summary.total_rest_cost)
          : list.reduce((s, r) => s + (Number(r.total_rest_cost != null ? r.total_rest_cost : (Number(r.rest_cost) || 0) + (Number(r.lp_rest_cost) || 0))), 0)
        const sumRealized = summary.realized != null
          ? Number(summary.realized)
          : list.reduce((s, r) => s + (Number(r.realized) || 0), 0)
        const sumUnrealized = summary.unrealized != null
          ? Number(summary.unrealized)
          : list.reduce((s, r) => s + (Number(r.unrealized) || 0), 0)
        const sumValue = summary.value != null
          ? Number(summary.value)
          : list.reduce((s, r) => s + (Number(r.value) || 0), 0)
        const sumTotalValue = summary.total_value != null
          ? Number(summary.total_value)
          : list.reduce((s, r) => s + (Number(r.total_value) || 0), 0)
        const sumDpi = summary.dpi != null
          ? summary.dpi
          : (sumPaid !== 0 ? sumRealized / sumPaid : null)
        const sumMoc = summary.moc != null
          ? summary.moc
          : (sumPaid !== 0 ? sumValue / sumPaid : null)
        const colSpanEmpty = showDpi ? 14 : 13
        return (
          <div className="perf-modal-investors-wrap perf-listed-ipo-wrap">
            <ModalInfo
              version={selectedVersion}
              unit="人民币元"
              dateLabel="数据截止日期"
              onExport={() => handleExport('listedEnterprises', null)}
              onClose={closeModal}
            />
            <div className="perf-modal-listed-ipo-scroll">
              <table className="perf-table perf-table-bordered perf-table-listed-ipo">
                <colgroup>
                  <col style={{ width: 120 }} />
                  <col style={{ width: 120 }} />
                  <col style={{ width: 110 }} />
                  <col style={{ width: isListedLike ? 100 : 120 }} />
                  <col style={{ width: 130 }} />
                  <col style={{ width: 130 }} />
                  <col style={{ width: 130 }} />
                  <col style={{ width: 130 }} />
                  <col style={{ width: 130 }} />
                  <col style={{ width: 130 }} />
                  <col style={{ width: 130 }} />
                  <col style={{ width: 130 }} />
                  <col style={{ width: 80 }} />
                  {showDpi ? <col style={{ width: 80 }} /> : null}
                </colgroup>
                <thead>
                  <tr>
                    <th>基金名称</th>
                    <th>项目简称</th>
                    <th>{isListedLike ? '上市日期' : '上市进展日期'}</th>
                    <th>{isListedLike ? '股票代码' : '最新状态'}</th>
                    <th className="perf-col-amount">投资成本(穿透)</th>
                    <th className="perf-col-amount">投资成本</th>
                    <th className="perf-col-amount">剩余成本(穿透)</th>
                    <th className="perf-col-amount">剩余成本</th>
                    <th className="perf-col-amount">已实现价值</th>
                    <th className="perf-col-amount">未实现价值</th>
                    <th className="perf-col-amount">总价值(穿透)</th>
                    <th className="perf-col-amount">总价值</th>
                    <th className="perf-col-amount">MOC</th>
                    {showDpi ? <th className="perf-col-amount">DPI</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {list.map((row, i) => {
                    const totalRest = row.total_rest_cost != null
                      ? row.total_rest_cost
                      : (Number(row.rest_cost) || 0) + (Number(row.lp_rest_cost) || 0)
                    return (
                      <tr key={row.F_Id || i}>
                        <td>{row.fund}</td>
                        <td>{row.project}</td>
                        <td>{formatDateOnly(row.ipo_date)}</td>
                        <td>{isListedLike ? (row.ticker || '-') : (row.ipo_progress || '-')}</td>
                        <td className="perf-td-num">{formatAmountYuanKeepZero(row.paid_amount)}</td>
                        <td className="perf-td-num">{formatAmountYuanKeepZero(row.total_paid_amount)}</td>
                        <td className="perf-td-num">{formatAmountYuanKeepZero(row.rest_cost)}</td>
                        <td className="perf-td-num">{formatAmountYuanKeepZero(totalRest)}</td>
                        <td className="perf-td-num">{formatAmountYuanKeepZero(row.realized)}</td>
                        <td className="perf-td-num">{formatAmountYuanKeepZero(row.unrealized)}</td>
                        <td className="perf-td-num">{formatAmountYuanKeepZero(row.value)}</td>
                        <td className="perf-td-num">{formatAmountYuanKeepZero(row.total_value)}</td>
                        <td className="perf-td-num">{formatDecimal2(row.moc)}</td>
                        {showDpi ? <td className="perf-td-num">{formatDecimal2(row.dpi)}</td> : null}
                      </tr>
                    )
                  })}
                  {list.length === 0 && (
                    <tr>
                      <td colSpan={colSpanEmpty} className="perf-empty-cell">暂无数据</td>
                    </tr>
                  )}
                </tbody>
                {list.length > 0 && (
                  <tfoot>
                    <tr className="perf-table-summary">
                      <td>合计</td>
                      <td>去重项目个数：{projectCountDedup}</td>
                      <td />
                      <td />
                      <td className="perf-td-num">{formatAmountYuanKeepZero(sumPaid)}</td>
                      <td className="perf-td-num">{formatAmountYuanKeepZero(sumTotalPaid)}</td>
                      <td className="perf-td-num">{formatAmountYuanKeepZero(sumRestCost)}</td>
                      <td className="perf-td-num">{formatAmountYuanKeepZero(sumTotalRestCost)}</td>
                      <td className="perf-td-num">{formatAmountYuanKeepZero(sumRealized)}</td>
                      <td className="perf-td-num">{formatAmountYuanKeepZero(sumUnrealized)}</td>
                      <td className="perf-td-num">{formatAmountYuanKeepZero(sumValue)}</td>
                      <td className="perf-td-num">{formatAmountYuanKeepZero(sumTotalValue)}</td>
                      <td className="perf-td-num">{formatDecimal2(sumMoc)}</td>
                      {showDpi ? <td className="perf-td-num">{formatDecimal2(sumDpi)}</td> : null}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        )
      }
      case 'underlyingCompanies': {
        const list = modalData.list || []
        const sumTotal = list.length ? list.reduce((acc, r) => ({
          project_num: (acc.project_num || 0) + (Number(r.project_num) || 0),
          company_num: (acc.company_num || 0) + (Number(r.company_num) || 0),
          total_amount: (acc.total_amount || 0) + (Number(r.total_amount) || 0),
          project_amount: (acc.project_amount || 0) + (Number(r.project_amount) || 0),
          ipo_num: (acc.ipo_num || 0) + (Number(r.ipo_num) || 0),
          ipo_amount: (acc.ipo_amount || 0) + (Number(r.ipo_amount) || 0),
        }), {}) : null
        const sumDedup = modalData.summary?.totalDedup || null
        return (
          <div className="perf-modal-fundperf-wrap">
            <ModalInfo
              version={selectedVersion}
              unit="人民币亿元"
              onExport={() => handleExport('underlyingCompanies', null)}
            />
            <div className="perf-modal-fundperf-scroll">
              <table className="perf-table perf-table-bordered perf-table-underlying">
                <colgroup>
                  <col style={{ width: 48 }} />
                  <col style={{ width: 200 }} />
                  <col style={{ width: 100 }} /><col style={{ width: 100 }} /><col style={{ width: 110 }} /><col style={{ width: 110 }} />
                  <col style={{ width: 100 }} /><col style={{ width: 110 }} />
                </colgroup>
                <thead>
                  <tr>
                    <th className="perf-col-index" rowSpan={2}>序号</th>
                    <th className="perf-col-fund" rowSpan={2}>所属基金名称</th>
                    <th colSpan={4} className="perf-col-group">底层项目</th>
                    <th colSpan={2} className="perf-col-group">上市企业</th>
                  </tr>
                  <tr>
                    <th className="perf-col-amount">项目数量</th>
                    <th className="perf-col-amount">企业数量</th>
                    <th className="perf-col-amount">投资金额</th>
                    <th className="perf-col-amount">穿透金额</th>
                    <th className="perf-col-amount">数量</th>
                    <th className="perf-col-amount">穿透金额</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((row, i) => (
                    <tr key={i}>
                      <td className="perf-col-index">{i + 1}</td>
                      <td className="perf-col-fund">{row.fund}</td>
                      <td className="perf-td-num perf-col-amount">{row.project_num}</td>
                      <td className="perf-td-num perf-col-amount">{row.company_num}</td>
                      <td className="perf-td-num perf-col-amount">{formatAmount(row.total_amount)}</td>
                      <td className="perf-td-num perf-col-amount">{formatAmount(row.project_amount)}</td>
                      <td className="perf-td-num perf-col-amount">{row.ipo_num}</td>
                      <td className="perf-td-num perf-col-amount">{formatAmount(row.ipo_amount)}</td>
                    </tr>
                  ))}
                </tbody>
                {(sumTotal || sumDedup) && (
                  <tfoot>
                    {sumTotal && (
                      <tr className="perf-table-summary">
                        <td className="perf-col-index" colSpan={2}>合计</td>
                        <td className="perf-td-num perf-col-amount">{sumTotal.project_num}</td>
                        <td className="perf-td-num perf-col-amount">{sumTotal.company_num}</td>
                        <td className="perf-td-num perf-col-amount">{formatAmount(sumTotal.total_amount)}</td>
                        <td className="perf-td-num perf-col-amount">{formatAmount(sumTotal.project_amount)}</td>
                        <td className="perf-td-num perf-col-amount">{sumTotal.ipo_num}</td>
                        <td className="perf-td-num perf-col-amount">{formatAmount(sumTotal.ipo_amount)}</td>
                      </tr>
                    )}
                    {sumDedup && (
                      <tr className="perf-table-summary">
                        <td className="perf-col-index" colSpan={2}>合计(去重)</td>
                        <td className="perf-td-num perf-col-amount">{sumDedup.project_num}</td>
                        <td className="perf-td-num perf-col-amount">{sumDedup.company_num}</td>
                        <td className="perf-td-num perf-col-amount">{formatAmount(sumDedup.total_amount)}</td>
                        <td className="perf-td-num perf-col-amount">{formatAmount(sumDedup.project_amount)}</td>
                        <td className="perf-td-num perf-col-amount">{sumDedup.ipo_num}</td>
                        <td className="perf-td-num perf-col-amount">{formatAmount(sumDedup.ipo_amount)}</td>
                      </tr>
                    )}
                  </tfoot>
                )}
              </table>
            </div>
            {systemConfig.redirectUrl && (
              <div className="perf-modal-link">
                底层穿透表链接：<a href={systemConfig.redirectUrl} target="_blank" rel="noreferrer">{systemConfig.redirectUrl}</a>
              </div>
            )}
          </div>
        )
      }
      case 'regionCompanies': {
        const list = modalData.list || []
        const sumTotal = list.length > 0 ? list.reduce((acc, row) => ({
          csj_num: (acc.csj_num || 0) + (Number(row.csj_num) || 0),
          csj_amount: (acc.csj_amount || 0) + (Number(row.csj_amount) || 0),
          sh_num: (acc.sh_num || 0) + (Number(row.sh_num) || 0),
          sh_amount: (acc.sh_amount || 0) + (Number(row.sh_amount) || 0),
          pd_num: (acc.pd_num || 0) + (Number(row.pd_num) || 0),
          pd_amount: (acc.pd_amount || 0) + (Number(row.pd_amount) || 0)
        }), {}) : null
        const sumDedup = modalData.summary?.totalDedup || null
        return (
          <div className="perf-modal-fundperf-wrap">
            <ModalInfo
              version={selectedVersion}
              unit="人民币亿元"
              onExport={() => handleExport('regionCompanies', null)}
            />
            <div className="perf-modal-fundperf-scroll">
              <table className="perf-table perf-table-bordered perf-table-region">
                <colgroup>
                  <col style={{ width: 48 }} />
                  <col style={{ width: 200 }} />
                  <col style={{ width: 80 }} /><col style={{ width: 100 }} />
                  <col style={{ width: 80 }} /><col style={{ width: 100 }} />
                  <col style={{ width: 80 }} /><col style={{ width: 100 }} />
                </colgroup>
                <thead>
                  <tr>
                    <th className="perf-col-index" rowSpan={2}>序号</th>
                    <th className="perf-col-fund" rowSpan={2}>所属基金名称</th>
                    <th colSpan={2} className="perf-col-group">长三角地区企业</th>
                    <th colSpan={2} className="perf-col-group">上海地区企业</th>
                    <th colSpan={2} className="perf-col-group">浦东地区企业</th>
                  </tr>
                  <tr>
                    <th className="perf-col-amount">数量</th>
                    <th className="perf-col-amount">金额</th>
                    <th className="perf-col-amount">数量</th>
                    <th className="perf-col-amount">金额</th>
                    <th className="perf-col-amount">数量</th>
                    <th className="perf-col-amount">金额</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((row, i) => (
                    <tr key={i}>
                      <td className="perf-col-index">{i + 1}</td>
                      <td className="perf-col-fund">{row.fund}</td>
                      <td className="perf-td-num perf-col-amount">{row.csj_num}</td>
                      <td className="perf-td-num perf-col-amount">{formatAmount(row.csj_amount)}</td>
                      <td className="perf-td-num perf-col-amount">{row.sh_num}</td>
                      <td className="perf-td-num perf-col-amount">{formatAmount(row.sh_amount)}</td>
                      <td className="perf-td-num perf-col-amount">{row.pd_num}</td>
                      <td className="perf-td-num perf-col-amount">{formatAmount(row.pd_amount)}</td>
                    </tr>
                  ))}
                </tbody>
                {(sumTotal || sumDedup) && (
                  <tfoot>
                    {sumTotal && (
                      <tr className="perf-table-summary">
                        <td className="perf-col-index" colSpan={2}>合计</td>
                        <td className="perf-td-num perf-col-amount">{sumTotal.csj_num}</td>
                        <td className="perf-td-num perf-col-amount">{formatAmount(sumTotal.csj_amount)}</td>
                        <td className="perf-td-num perf-col-amount">{sumTotal.sh_num}</td>
                        <td className="perf-td-num perf-col-amount">{formatAmount(sumTotal.sh_amount)}</td>
                        <td className="perf-td-num perf-col-amount">{sumTotal.pd_num}</td>
                        <td className="perf-td-num perf-col-amount">{formatAmount(sumTotal.pd_amount)}</td>
                      </tr>
                    )}
                    {sumDedup && (
                      <tr className="perf-table-summary">
                        <td className="perf-col-index" colSpan={2}>合计(去重)</td>
                        <td className="perf-td-num perf-col-amount">{sumDedup.csj_num}</td>
                        <td className="perf-td-num perf-col-amount">{formatAmount(sumDedup.csj_amount)}</td>
                        <td className="perf-td-num perf-col-amount">{sumDedup.sh_num}</td>
                        <td className="perf-td-num perf-col-amount">{formatAmount(sumDedup.sh_amount)}</td>
                        <td className="perf-td-num perf-col-amount">{sumDedup.pd_num}</td>
                        <td className="perf-td-num perf-col-amount">{formatAmount(sumDedup.pd_amount)}</td>
                      </tr>
                    )}
                  </tfoot>
                )}
              </table>
            </div>
            {systemConfig.redirectUrl && (
              <div className="perf-modal-link">
                底层穿透表链接：<a href={systemConfig.redirectUrl} target="_blank" rel="noreferrer">{systemConfig.redirectUrl}</a>
              </div>
            )}
          </div>
        )
      }
      default:
        return <div>暂无数据</div>
    }
  }

  const getModalTitle = () => {
    const typeMap = {
      managerFunds: '在管产品清单',
      investors: `${modal.fund} - 投资人名录`,
      fundPerformance: `${modal.fund} - 基金业绩指标及现金流底表`,
      fundPortfolio: `${modal.fund} - 基金投资组合明细`,
      projectCashflow: `${modal.fund} - 项目现金流及业绩指标`,
      portfolioDetail: modal.modalType === 'directOnly'
        ? '整体基金投资组合明细-直投项目'
        : modal.modalType === 'externalSf'
          ? '整体基金投资组合明细-外部子基金'
          : '整体基金投资组合明细',
      spvDetail: 'SPV投资组合明细',
      underlyingCompanies: `底层企业明细【${modal.modalType === 'cumulative' ? '累计' : '当前'}】`,
      ipoCompanies: `上市企业明细【${modal.modalType === 'cumulative' ? '累计' : '当前'}】`,
      listedEnterprises: ({
        已上市: '已上市企业明细',
        在持上市: '在持上市企业明细',
        已受理: '已受理企业明细',
        辅导备案: '已辅导企业明细',
        其他: '其他企业明细',
      })[modal.modalType] || '已上市企业明细',
      regionCompanies: `区域企业明细【${modal.modalType === 'cumulative' ? '累计' : '当前'}】`,
    }
    return typeMap[modal.type] || ''
  }

  return (
    <div className="perf-app">
      {/* 工具栏 */}
      <div className="perf-toolbar">
        <div className="perf-toolbar-left">
          <Select
            value={selectedDate}
            onChange={(val) => setSelectedDate(val)}
            placeholder="选择日期"
            style={{ width: 150 }}
          >
            {(dates || []).map(date => <Option key={date} value={date}>{date}</Option>)}
          </Select>
          <Select
            value={selectedVersion}
            onChange={(val) => setSelectedVersion(val)}
            placeholder="选择版本"
            style={{ width: 180, marginLeft: 12 }}
          >
            {(versions || []).map(v => <Option key={v.version} value={v.version}>{v.version}</Option>)}
          </Select>
        </div>
        <div className="perf-toolbar-right">
          <Button
            type="text"
            icon={<IconBook />}
            onClick={() => {
              if (systemConfig.manualUrl) window.open(systemConfig.manualUrl, '_blank')
              else Message.warning('未配置操作手册地址')
            }}
          >操作手册</Button>
          <span className="perf-toolbar-desc">
            {systemConfig.dataGenDesc || '每月于每月28日生成或上月28日数据源，于每月28日或最近工作日完成'}
          </span>
          {isPerformanceAdmin() ? (
            <Button type="primary" icon={<IconRefresh />} onClick={() => openModal('versionUpdate')}>
              数据版本更新
            </Button>
          ) : null}
          <Button type="primary" status="danger" icon={<IconShareAlt />} onClick={() => openModal('share')}>
            分享
          </Button>
        </div>
      </div>

      {/* 系统名称（参考设计图：主标题蓝色、副标题截至日期与金额单位） */}
      <div className="perf-system-header">
        <h1 className="perf-system-name">{systemConfig.systemName || '业绩看板'}</h1>
        <div className="perf-system-info">截至{selectedDate} 金额单位：亿元</div>
      </div>

      {loading ? <Spin style={{ display: 'block', margin: '100px auto' }} /> : (
        <>
          {/* 管理人指标卡 */}
          <ManagerCard
            data={managerData}
            config={systemConfig}
            onClick={() => openModal('managerFunds')}
          />

          {/* 基金产品指标块 */}
          <div className="perf-section">
            <div className="perf-section-header-with-export">
              <div className="perf-section-title">基金产品</div>
              <Button
                type="primary"
                className="perf-export-btn"
                icon={<IconDownload />}
                onClick={() => handleExport('fundProducts', null)}
              >
                导出底稿
              </Button>
            </div>
            <div className="perf-fund-table-wrap">
              <table className="perf-fund-table">
                <thead>
                  <tr>
                    <th className="perf-sticky-col">指标</th>
                    {(fundsData.funds || []).map(fund => <th key={fund}>{fund}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {[
                    { label: '投资人认缴', key: 'lp_sub', fmt: formatAmount, click: 'investors', rowGroup: 1, descKey: 'lpSubDesc' },
                    { label: '投资人实缴', key: 'paidin', fmt: formatAmount, click: 'investors', rowGroup: 1, descKey: 'paidinDesc' },
                    { label: '投资人分配', key: 'distribution', fmt: formatAmount, click: 'investors', rowGroup: 1, descKey: 'distributionDesc' },
                    { label: 'TVPI', key: 'tvpi', fmt: formatRatio, click: 'fundPerformance', rowGroup: 2, descKey: 'tvpiDesc' },
                    { label: 'DPI', key: 'dpi', fmt: formatRatio, click: 'fundPerformance', rowGroup: 2, descKey: 'dpiDesc' },
                    { label: 'RVPI', key: 'rvpi', fmt: formatRatio, click: 'fundPerformance', rowGroup: 2, descKey: 'rvpiDesc' },
                    { label: 'NIRR', key: 'nirr', fmt: formatPercent, click: 'fundPerformance', rowGroup: 2, descKey: 'nirrDesc' },
                    { label: '投资金额认缴', key: 'sub_amount', fmt: formatAmount, click: 'fundPortfolio', rowGroup: 3, descKey: 'subAmountInvDesc' },
                    { label: '投资金额实缴', key: 'inv_amount', fmt: formatAmount, click: 'fundPortfolio', rowGroup: 3, descKey: 'invAmountDesc' },
                    { label: '退出金额', key: 'exit_amount', fmt: formatAmount, click: 'fundPortfolio', rowGroup: 3, descKey: 'exitAmountDesc' },
                    { label: 'GIRR', key: 'girr', fmt: formatPercent, click: 'projectCashflow', rowGroup: 4, descKey: 'girrDesc' },
                    { label: 'MOC', key: 'moc', fmt: formatRatio, click: 'projectCashflow', rowGroup: 4, descKey: 'mocDesc' },
                  ].map(row => (
                    <tr key={row.key} className={`perf-indicator-row perf-row-group-${row.rowGroup}`}>
                      <td className="perf-sticky-col">
                        <IndicatorLabel label={row.label} desc={systemConfig?.[row.descKey]} />
                      </td>
                      {(fundsData.funds || []).map(fund => (
                        <td
                          key={fund}
                          className="perf-clickable-cell"
                          onClick={() => openModal(row.click, fund)}
                        >
                          {row.fmt(fundsData.indicators[fund]?.[row.key])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* 投资组合 */}
          <PortfolioSection
            funds={fundsData.funds || []}
            portfolioFunds={portfolioData.funds || []}
            overall={portfolioData.overall}
            config={systemConfig}
            onFundPortfolio={(fund) => openModal('fundPortfolio', fund)}
            onPortfolioDetail={(filterType) => openModal('portfolioDetail', null, filterType || null)}
            onSpvDetail={() => openModal('spvDetail')}
            onIpoProgressDetail={(status) => openModal('listedEnterprises', null, status)}
            onExport={() => handleExport('portfolio', null)}
          />

          {/* 底层资产 */}
          <UnderlyingSection
            data={underlyingData}
            config={systemConfig}
            onCompanies={(type) => openModal('underlyingCompanies', null, type)}
            onIpo={(type) => openModal('ipoCompanies', null, type)}
            onRegion={(type) => openModal('regionCompanies', null, type)}
          />
        </>
      )}

      {/* 数据弹窗 */}
      {modal.type && !['versionUpdate', 'share'].includes(modal.type) && (
        <SheetViewer
          className={[
            'perf-data-modal',
            modal.type === 'listedEnterprises' ? 'perf-data-modal--xl' : '',
            ['managerFunds', 'investors', 'fundPerformance', 'fundPortfolio', 'portfolioDetail', 'spvDetail', 'projectCashflow', 'underlyingCompanies', 'ipoCompanies', 'regionCompanies'].includes(modal.type)
              ? ''
              : 'perf-data-modal--md',
          ].filter(Boolean).join(' ')}
          visible
          title={getModalTitle()}
          onClose={closeModal}
          extra={
            ['underlyingCompanies', 'ipoCompanies', 'regionCompanies'].includes(modal.type) && systemConfig.redirectUrl ? (
              <a
                href={systemConfig.redirectUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-cancel"
                style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}
              >
                详细报表
              </a>
            ) : null
          }
        >
          {renderModalContent()}
        </SheetViewer>
      )}

      {/* 数据版本更新弹窗：选择月份、预览版本、更新数据 */}
      <SheetModal
        visible={modal.type === 'versionUpdate'}
        title="数据版本更新"
        onClose={() => {
          if (versionUpdateSubmitting) {
            Message.info('版本仍在创建中，可稍后在执行明细中查看进度')
          }
          closeModal()
          setVersionUpdateMonths([{ value: new Date() }])
          if (!versionUpdateSubmitting) setVersionUpdateProgress([])
        }}
        className="sheet-modal-narrow"
      >
        <div className="enterprise-form enterprise-form--sheet">
          <div className="modal-body">
            <div style={{ marginBottom: 16 }}>
              <div style={{ marginBottom: 8, color: '#1d2129', fontWeight: 500 }}>选择月份</div>
              {versionUpdateMonths.map((item, index) => (
                <div key={index} style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
                  <MonthYearPicker
                    value={item.value}
                    onChange={(v) => {
                      if (versionUpdateSubmitting) return
                      const next = versionUpdateMonths.map((m, i) =>
                        i === index ? { value: v || null } : m
                      )
                      setVersionUpdateMonths(next)
                    }}
                    placeholder="选择年月"
                    disabled={versionUpdateSubmitting}
                  />
                  {versionUpdateMonths.length > 1 && !versionUpdateSubmitting && (
                    <Button type="text" status="danger" icon={<IconDelete />} onClick={() => setVersionUpdateMonths(versionUpdateMonths.filter((_, i) => i !== index))} />
                  )}
                </div>
              ))}
              {versionUpdateMonths.length < 6 && !versionUpdateSubmitting && (
                <Button type="dashed" long onClick={() => setVersionUpdateMonths([...versionUpdateMonths, { value: null }])}>
                  <IconPlus style={{ marginRight: 6 }} />
                  添加月份
                </Button>
              )}
            </div>
            {(() => {
              const previewList = versionUpdateMonths
                .map((item) => getLastDayOfMonth(item.value))
                .filter(Boolean)
                .map((dateStr) => {
                  const existing = versionUpdateExisting[dateStr]
                  let versionNum = '01'
                  if (existing && existing.maxVersion) {
                    const match = existing.maxVersion.match(/V(\d+)$/)
                    if (match) versionNum = String(parseInt(match[1], 10) + 1).padStart(2, '0')
                  }
                  const version = `${dateStr.replace(/-/g, '')}V${versionNum}`
                  return { date: dateStr, version, existing: !!existing }
                })
              if (previewList.length === 0) return null
              return (
                <div style={{ background: '#f7f8fa', borderRadius: 6, padding: 16, marginBottom: 16 }}>
                  <div style={{ fontWeight: 500, color: '#1d2129', marginBottom: 12 }}>即将生成的版本：</div>
                  {previewList.map((p, i) => (
                    <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '8px 0', borderBottom: i < previewList.length - 1 ? '1px solid #e5e6eb' : 'none' }}>
                      <span style={{ color: '#4e5969', width: 120 }}>{p.date}</span>
                      <span style={{ fontWeight: 500, color: '#165dff' }}>{p.version}</span>
                      {p.existing && <span style={{ color: '#86909c', fontSize: 13 }}>（已有版本，将生成新版本）</span>}
                    </div>
                  ))}
                </div>
              )
            })()}
            {(versionUpdateSubmitting || versionUpdateProgress.length > 0) && (
              <div style={{ background: '#f7f8fa', borderRadius: 6, padding: 16, marginBottom: 8 }}>
                <div style={{ fontWeight: 500, color: '#1d2129', marginBottom: 12 }}>创建进度</div>
                {versionUpdateProgress.map((p) => {
                  const status = String(p.status || '')
                  const failed = status === 'failed' || p.deleted
                  const done = status === 'ready' && !failed
                  const color = failed ? '#f53f3f' : (done ? '#00b42a' : '#165dff')
                  return (
                    <div key={p.version} style={{ marginBottom: 14 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6, gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                          <span style={{ fontWeight: 500, color: '#165dff' }}>{p.version}</span>
                          <span style={{ color: '#4e5969', fontSize: 13 }}>{p.phaseLabel || '处理中'}</span>
                          {p.statusMessage ? (
                            <span style={{ color: '#86909c', fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 220 }}>
                              {p.statusMessage}
                            </span>
                          ) : null}
                        </div>
                        <Button
                          type="text"
                          size="mini"
                          onClick={async () => {
                            try {
                              const res = await performanceApi.getVersionProgress(p.version)
                              const logs = res.data?.data?.logs || []
                              showVersionRunLogs(
                                `版本创建明细（${p.version}）`,
                                Array.isArray(logs) ? logs : []
                              )
                            } catch (e) {
                              Message.error('获取执行明细失败')
                            }
                          }}
                        >
                          明细
                        </Button>
                      </div>
                      <Progress
                        percent={Math.max(0, Math.min(100, Number(p.percent) || 0))}
                        status={failed ? 'error' : (done ? 'success' : 'normal')}
                        color={color}
                        animation={versionUpdateSubmitting && !done && !failed}
                      />
                    </div>
                  )
                })}
              </div>
            )}
          </div>
          <SheetActions
            onCancel={() => {
              closeModal()
              setVersionUpdateMonths([{ value: new Date() }])
              if (!versionUpdateSubmitting) setVersionUpdateProgress([])
            }}
            submitLabel={versionUpdateSubmitting ? '处理中...' : '更新数据'}
            submitType="button"
            submitLoading={versionUpdateSubmitting}
            onSubmitClick={async () => {
              const months = versionUpdateMonths
                .map((item) => getLastDayOfMonth(item.value))
                .filter(Boolean)
              if (months.length === 0) {
                Message.warning('请至少选择一个月份')
                return
              }
              const previewVersions = months.map((dateStr) => {
                const existing = versionUpdateExisting[dateStr]
                let versionNum = '01'
                if (existing && existing.maxVersion) {
                  const match = existing.maxVersion.match(/V(\d+)$/)
                  if (match) versionNum = String(parseInt(match[1], 10) + 1).padStart(2, '0')
                }
                return `${dateStr.replace(/-/g, '')}V${versionNum}`
              })
              setVersionUpdateSubmitting(true)
              setVersionUpdateProgress(
                previewVersions.map((version) => ({
                  version,
                  percent: 1,
                  phaseLabel: '排队中',
                  status: 'pending',
                  statusMessage: null,
                  deleted: false,
                }))
              )

              let pollTimer = null
              const pollProgress = async (versionList) => {
                const next = []
                for (const version of versionList) {
                  try {
                    const res = await performanceApi.getVersionProgress(version)
                    const d = res.data?.data || {}
                    next.push({
                      version,
                      percent: d.percent ?? 0,
                      phaseLabel: d.phaseLabel || '处理中',
                      status: d.status || 'running',
                      statusMessage: d.statusMessage || null,
                      deleted: !!d.deleted,
                    })
                  } catch (_) {
                    next.push({
                      version,
                      percent: 5,
                      phaseLabel: '处理中',
                      status: 'running',
                      statusMessage: null,
                      deleted: false,
                    })
                  }
                }
                setVersionUpdateProgress(next)
              }

              try {
                pollTimer = setInterval(() => {
                  pollProgress(previewVersions)
                }, 1500)
                await pollProgress(previewVersions)

                const res = await performanceApi.createVersion({ date: months[0], months })
                if (pollTimer) clearInterval(pollTimer)

                if (res.data.success) {
                  const versions = res.data.data?.versions || previewVersions
                  const runLogsMap = res.data.data?.runLogs || {}
                  setVersionUpdateProgress(
                    versions.map((version) => ({
                      version,
                      percent: 100,
                      phaseLabel: '已完成',
                      status: 'ready',
                      statusMessage: null,
                      deleted: false,
                    }))
                  )
                  Message.success(`版本创建成功${versions.length ? `：${versions.join('、')}` : ''}`)
                  const flatLogs = versions.flatMap((v) => runLogsMap[v] || [])
                  // 不自动弹出明细；用户点「明细」查看
                  if (!flatLogs.length) {
                    /* keep progress panel */
                  }
                  const dateList = await loadDates()
                  const targetDate = dateList[0] || selectedDate
                  if (targetDate) {
                    const versionList = await loadVersions(targetDate)
                    const latestVer = versionList[0]?.version
                    if (latestVer) {
                      await loadDashboardData(latestVer)
                    }
                  }
                } else {
                  const failVer = res.data.data?.version || previewVersions[0]
                  const failLogs = res.data.data?.runLogs || []
                  setVersionUpdateProgress((prev) =>
                    prev.map((p) => (
                      p.version === failVer
                        ? { ...p, status: 'failed', phaseLabel: '失败', percent: Math.max(p.percent || 0, 10) }
                        : p
                    ))
                  )
                  Message.error(res.data.message || '版本创建失败')
                  showVersionRunLogs('版本创建失败 · 执行明细', Array.isArray(failLogs) ? failLogs : [])
                }
              } catch (e) {
                if (pollTimer) clearInterval(pollTimer)
                console.error(e)
                const failLogs = e?.response?.data?.data?.runLogs || []
                const failVer = e?.response?.data?.data?.version || previewVersions[0]
                setVersionUpdateProgress((prev) =>
                  prev.map((p) => (
                    p.version === failVer || previewVersions.includes(p.version)
                      ? {
                          ...p,
                          status: 'failed',
                          phaseLabel: '失败',
                          percent: Math.max(p.percent || 0, 10),
                          deleted: true,
                        }
                      : p
                  ))
                )
                Message.error(e?.response?.data?.message || '版本创建失败')
                showVersionRunLogs(
                  `版本创建失败 · 执行明细${failVer ? `（${failVer}）` : ''}`,
                  Array.isArray(failLogs) ? failLogs : []
                )
              } finally {
                if (pollTimer) clearInterval(pollTimer)
                setVersionUpdateSubmitting(false)
              }
            }}
          />
        </div>
      </SheetModal>

      <Modal
        title={versionRunLogTitle || '版本创建执行日志'}
        visible={versionRunLogVisible}
        onCancel={() => setVersionRunLogVisible(false)}
        footer={
          <Button type="primary" onClick={() => setVersionRunLogVisible(false)}>关闭</Button>
        }
        style={{ width: 720 }}
      >
        <pre
          style={{
            maxHeight: 420,
            overflow: 'auto',
            margin: 0,
            padding: 12,
            background: '#f7f8fa',
            borderRadius: 6,
            fontSize: 12,
            lineHeight: 1.6,
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-all'
          }}
        >
          {versionRunLogLines.join('\n')}
        </pre>
      </Modal>

      {/* 分享弹窗（简化版） */}
      <SheetModal
        visible={modal.type === 'share'}
        title="分享业绩看板"
        onClose={closeModal}
        className="sheet-modal-narrow"
      >
        <div className="enterprise-form enterprise-form--sheet">
          <div className="modal-body">
            <p>将当前版本 <strong>{selectedVersion}</strong> 的业绩看板分享给第三方查看。</p>
            <p>点击确定将生成分享链接并复制到剪贴板。</p>
          </div>
          <SheetActions
            onCancel={closeModal}
            submitLabel="确定"
            submitType="button"
            onSubmitClick={async () => {
              try {
                const res = await performanceApi.createShare({ version: selectedVersion })
                if (res.data.success) {
                  const shareUrl = window.location.origin + res.data.data.shareUrl
                  navigator.clipboard.writeText(shareUrl)
                  Message.success('分享链接已复制：' + shareUrl)
                  closeModal()
                }
              } catch (error) {
                Message.error('创建分享链接失败')
              }
            }}
          />
        </div>
      </SheetModal>
    </div>
  )
}

export default PerformanceApp
