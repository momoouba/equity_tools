import React, { useState, useEffect, useCallback, useRef } from 'react'
import {
  Button,
  Space,
  Modal,
  Message,
  Form,
  Input,
  Select,
  Switch,
  DatePicker,
} from '@arco-design/web-react'
import dayjs from 'dayjs'
import axios from '../../utils/axios'
import {
  postListingConfigSync,
  postListingConfigCopy,
  postListingConfigInitDefaults,
  fetchListingSyncExecutionLog,
} from '../../api/listing'
import CronGenerator from '../../components/CronGenerator'
import SheetModal, { SheetActions, SheetViewer, sheetPopupContainer } from '../../components/SheetModal'
import AdminListTable, { formatAdminDateTime, AdminOps } from '../../components/AdminListTable'
import './listingTableColumns.css'

const FormItem = Form.Item
const Option = Select.Option
const LISTING_INTERFACE_SUB_TYPES = [
  { value: 'exchange_ipo', label: '交易所IPO主爬虫' },
  { value: 'new_share', label: '打新日历' },
  { value: 'guidance_progress', label: '证监会辅导备案' },
  { value: 'overseas_filing', label: '境外上市备案审核' },
];
const EXCHANGE_IPO_OPTIONS = ['深交所', '上交所', '北交所', '港交所']
const LISTING_REQUEST_URL_HINTS = {
  exchange_ipo: '交易所IPO主爬虫默认走内置抓取/iFinD能力，无需填写请求地址（可留空）。可限定交易所与最早/最晚同步日，便于历史补齐。',
  new_share: '打新日历默认走 AkShare + 港交所网页抓取，无需填写请求地址（可留空）。',
  guidance_progress: '证监会辅导备案为地址型数据源，建议填写官方页面地址（默认已初始化）。',
  overseas_filing: '境外上市备案审核为地址型数据源，请填写线上 Excel/CSV 的 URL。',
};

const parseCrawlExchangesClient = (raw) => {
  if (Array.isArray(raw)) {
    const set = new Set(EXCHANGE_IPO_OPTIONS)
    const out = [...new Set(raw.map((x) => String(x || '').trim()).filter((x) => set.has(x)))]
    return out.length ? out : [...EXCHANGE_IPO_OPTIONS]
  }
  const text = String(raw || '').trim()
  if (!text) return [...EXCHANGE_IPO_OPTIONS]
  return parseCrawlExchangesClient(text.split(/[,，|;]/))
}

const emptyForm = {
  name: '',
  interface_type: 'crawler',
  request_url: '',
  min_sync_date: dayjs('2026-01-01'),
  max_sync_date: null,
  crawl_exchanges: [...EXCHANGE_IPO_OPTIONS],
  cron_expression: '0 0 8 * * ? *',
  status: 'active',
  is_active: true,
  news_interface_type: '',
  skip_holiday: false,
  ifind_enabled: false,
  ifind_username: '',
  ifind_password: '',
  ifind_token: '',
  ifind_dr_code: 'p04920',
  ifind_query_params: 'iv_sfss=0;iv_sqlx=0;iv_sqzt=0',
  ifind_fields:
    'p04920_f001:Y,p04920_f002:Y,p04920_f003:Y,p04920_f004:Y,p04920_f005:Y,p04920_f006:Y,p04920_f037:Y,p04920_f007:Y,p04920_f008:Y,p04920_f021:Y,p04920_f022:Y',
  ifind_format: 'json',
  ifind_fallback_to_hkex: false,
}

const formatYmd = (value, fallback = '-') => {
  if (value == null || value === '') return fallback
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return dayjs(value).format('YYYY-MM-DD')
  }
  const text = String(value).trim()
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10)
  const parsed = dayjs(text)
  if (parsed.isValid()) return parsed.format('YYYY-MM-DD')
  return fallback
}

/** 日历日 YYYY-MM-DD；兼容 dayjs / Date / 字符串，避免 String(Date).slice(0,10) */
const toYmdSafe = (d) => {
  if (d == null || d === '') return ''
  if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d.trim())) return d.trim().slice(0, 10)
  const x = dayjs(d)
  return x.isValid() ? x.format('YYYY-MM-DD') : ''
}

export default function ListingDataConfig() {
  const [loading, setLoading] = useState(false)
  const [data, setData] = useState([])
  const [showModal, setShowModal] = useState(false)
  const [editing, setEditing] = useState(null)
  const [form] = Form.useForm()
  const [syncOpen, setSyncOpen] = useState(false)
  const [syncRow, setSyncRow] = useState(null)
  const [syncRange, setSyncRange] = useState([dayjs().subtract(1, 'day'), dayjs()])
  const [syncSingleDate, setSyncSingleDate] = useState(() => dayjs())
  const [syncExchanges, setSyncExchanges] = useState([...EXCHANGE_IPO_OPTIONS])
  const [syncing, setSyncing] = useState(false)
  const [syncLiveLog, setSyncLiveLog] = useState('')
  const [syncLiveStatus, setSyncLiveStatus] = useState('')
  const [syncLiveStartedAt, setSyncLiveStartedAt] = useState('')
  /** 本次点击「同步」时实际提交的区间，用于与轮询到的执行日志对齐，避免与可编辑日期框错位 */
  const [syncSubmittedRange, setSyncSubmittedRange] = useState(null)
  const syncSubmittedRangeRef = useRef(null)
  const syncPollTimerRef = useRef(null)
  const [logOpen, setLogOpen] = useState(false)
  const [logRecord, setLogRecord] = useState(null)
  const [showCronModal, setShowCronModal] = useState(false)
  const watchNewsSubType = Form.useWatch('news_interface_type', form)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await axios.get('/api/listing/listing-config')
      if (res.data?.success) {
        setData(res.data.data || [])
      } else {
        Message.error(res.data?.message || '加载失败')
      }
    } catch (e) {
      Message.error(e.response?.data?.message || e.message || '加载失败')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const openAdd = () => {
    setEditing(null)
    form.setFieldsValue({ ...emptyForm })
    setShowModal(true)
  }

  const openEdit = (record) => {
    setEditing(record)
    form.setFieldsValue({
      name: record.name,
      interface_type: record.interface_type || 'crawler',
      request_url: record.request_url || '',
      min_sync_date: dayjs(record.min_sync_date || '2026-01-01'),
      max_sync_date: record.max_sync_date ? dayjs(record.max_sync_date) : null,
      crawl_exchanges: parseCrawlExchangesClient(record.crawl_exchanges),
      cron_expression: record.cron_expression || '',
      status: record.status || 'active',
      is_active: record.is_active === 1 || record.is_active === true,
      news_interface_type: record.news_interface_type || '',
      skip_holiday: record.skip_holiday === 1 || record.skip_holiday === true,
      ifind_enabled: record.ifind_enabled === 1 || record.ifind_enabled === true,
      ifind_username: record.ifind_username || '',
      ifind_password: '',
      ifind_token: '',
      ifind_username_configured: !!record.ifind_username,
      ifind_password_configured: !!record.ifind_password,
      ifind_token_configured: !!record.ifind_token,
      ifind_dr_code: record.ifind_dr_code || 'p04920',
      ifind_query_params: record.ifind_query_params || 'iv_sfss=0;iv_sqlx=0;iv_sqzt=0',
      ifind_fields:
        record.ifind_fields ||
        'p04920_f001:Y,p04920_f002:Y,p04920_f003:Y,p04920_f004:Y,p04920_f005:Y,p04920_f006:Y,p04920_f037:Y,p04920_f007:Y,p04920_f008:Y,p04920_f021:Y,p04920_f022:Y',
      ifind_format: record.ifind_format || 'json',
      ifind_fallback_to_hkex: record.ifind_fallback_to_hkex === 1 || record.ifind_fallback_to_hkex === true,
    })
    setShowModal(true)
  }

  const handleSubmit = async () => {
    try {
      const v = await form.validate()
      const isExchangeIpo = v.news_interface_type === 'exchange_ipo'
      const payload = {
        ...v,
        min_sync_date: v.min_sync_date ? dayjs(v.min_sync_date).format('YYYY-MM-DD') : '2026-01-01',
        max_sync_date: v.max_sync_date ? dayjs(v.max_sync_date).format('YYYY-MM-DD') : null,
        crawl_exchanges: isExchangeIpo ? parseCrawlExchangesClient(v.crawl_exchanges) : null,
        is_active: v.is_active ? 1 : 0,
        skip_holiday: v.skip_holiday ? 1 : 0,
        ifind_enabled: v.ifind_enabled ? 1 : 0,
        ifind_fallback_to_hkex: v.ifind_fallback_to_hkex ? 1 : 0,
      }
      if (editing && !v.ifind_username && editing.ifind_username_configured) {
        delete payload.ifind_username
      }
      if (editing && !v.ifind_password && editing.ifind_password_configured) {
        delete payload.ifind_password
      }
      if (editing && !v.ifind_token && editing.ifind_token_configured) {
        delete payload.ifind_token
      }
      if (editing) {
        await axios.put(`/api/listing/listing-config/${editing.id}`, payload)
        Message.success('已保存')
      } else {
        await axios.post('/api/listing/listing-config', payload)
        Message.success('已创建')
      }
      setShowModal(false)
      load()
    } catch (e) {
      if (e?.errors) return
      Message.error(e.response?.data?.message || e.message || '保存失败')
    }
  }

  const openSync = (record) => {
    setSyncRow(record)
    setSyncLiveLog('')
    setSyncLiveStatus('')
    setSyncLiveStartedAt('')
    setSyncSubmittedRange(null)
    syncSubmittedRangeRef.current = null
    setSyncExchanges(parseCrawlExchangesClient(record.crawl_exchanges))
    if (record.news_interface_type === 'new_share') {
      setSyncSingleDate(dayjs())
    } else {
      const minD = record.min_sync_date ? dayjs(record.min_sync_date) : null
      const maxD = record.max_sync_date ? dayjs(record.max_sync_date) : null
      let start = dayjs().subtract(1, 'day')
      let end = dayjs()
      if (minD?.isValid() && start.isBefore(minD, 'day')) start = minD
      if (maxD?.isValid() && end.isAfter(maxD, 'day')) end = maxD
      if (start.isAfter(end, 'day')) start = end
      setSyncRange([start, end])
    }
    setSyncOpen(true)
  }

  const stopSyncPolling = useCallback(() => {
    if (syncPollTimerRef.current) {
      clearInterval(syncPollTimerRef.current)
      syncPollTimerRef.current = null
    }
  }, [])

  const pollLatestSyncLog = useCallback(async (configId) => {
    if (!configId) return
    try {
      const res = await fetchListingSyncExecutionLog({
        configId,
        page: 1,
        pageSize: 1,
      })
      const row = res.data?.data?.list?.[0]
      if (!row) return
      const submitted = syncSubmittedRangeRef.current
      if (submitted?.startDate) {
        const ws = formatYmd(row.window_start, '')
        const we = formatYmd(row.window_end, '')
        // 轮询可能先拿到上一次任务：窗口不一致时忽略，避免「日期框是 1~2 月、日志却是 3 月」
        if (ws && ws !== submitted.startDate) return
        if (submitted.endDate && we && we !== submitted.endDate) return
      }
      setSyncLiveStatus(row.status || '')
      setSyncLiveStartedAt(row.started_at || '')
      setSyncLiveLog(row.progress_log || row.error_message || '')
      if (row.status && row.status !== 'running') {
        stopSyncPolling()
      }
    } catch (_) {
      // ignore polling errors to avoid interrupting manual sync
    }
  }, [stopSyncPolling])

  const startSyncPolling = useCallback((configId) => {
    stopSyncPolling()
    pollLatestSyncLog(configId)
    syncPollTimerRef.current = setInterval(() => {
      pollLatestSyncLog(configId)
    }, 2000)
  }, [pollLatestSyncLog, stopSyncPolling])

  const runSync = async () => {
    if (!syncRow?.id) return
    const isNewShare = syncRow?.news_interface_type === 'new_share'
    let payload
    const confirmAutoAdjustStartDate = (fromDate, minDate) =>
      new Promise((resolve) => {
        Modal.confirm({
          title: '同步区间将按配置自动调整',
          content: `你选择的开始日期 ${fromDate} 早于配置最早同步日期 ${minDate}。确认后将自动按 ${minDate} 继续同步。`,
          onOk: () => resolve(true),
          onCancel: () => resolve(false),
        })
      })
    let latestMinSyncDate = formatYmd(syncRow?.min_sync_date, '')
    let latestMaxSyncDate = formatYmd(syncRow?.max_sync_date, '')
    const isExchangeIpo = syncRow?.news_interface_type === 'exchange_ipo'
    try {
      // 同步前拉一次最新配置，避免使用到表格中的旧缓存
      const cfgRes = await axios.get('/api/listing/listing-config')
      const latestList = cfgRes?.data?.data || []
      const latestRow = latestList.find((x) => String(x.id) === String(syncRow.id))
      if (latestRow?.min_sync_date) latestMinSyncDate = formatYmd(latestRow.min_sync_date, '')
      if (latestRow) {
        latestMaxSyncDate = formatYmd(latestRow.max_sync_date, '')
        setSyncRow((prev) => ({ ...(prev || {}), ...latestRow }))
      }
    } catch (_) {
      // 拉取失败时走现有 syncRow，避免阻断用户手动同步
    }
    if (isExchangeIpo && (!syncExchanges || !syncExchanges.length)) {
      Message.warning('请至少选择一个交易所')
      return
    }
    if (isNewShare) {
      let startDate = toYmdSafe(syncSingleDate)
      if (!startDate) {
        Message.warning('请选择开始日期')
        return
      }
      if (latestMinSyncDate && startDate < latestMinSyncDate) {
        const ok = await confirmAutoAdjustStartDate(startDate, latestMinSyncDate)
        if (!ok) return
        startDate = latestMinSyncDate
      }
      payload = { startDate }
    } else {
      let startDate = toYmdSafe(syncRange?.[0])
      let endDate = toYmdSafe(syncRange?.[1])
      if (!startDate || !endDate) {
        Message.warning('请选择开始与结束日期')
        return
      }
      if (latestMinSyncDate && endDate < latestMinSyncDate) {
        Message.warning(`结束日期早于当前配置最早同步日期（${latestMinSyncDate}），请调整区间`)
        return
      }
      if (latestMaxSyncDate && startDate > latestMaxSyncDate) {
        Message.warning(`开始日期晚于当前配置最晚同步日期（${latestMaxSyncDate}），请调整区间`)
        return
      }
      if (latestMinSyncDate && startDate < latestMinSyncDate) {
        const ok = await confirmAutoAdjustStartDate(startDate, latestMinSyncDate)
        if (!ok) return
        startDate = latestMinSyncDate
      }
      if (latestMaxSyncDate && endDate > latestMaxSyncDate) {
        const ok = await new Promise((resolve) => {
          Modal.confirm({
            title: '同步区间将按配置自动调整',
            content: `你选择的结束日期 ${endDate} 晚于配置最晚同步日期 ${latestMaxSyncDate}。确认后将自动按 ${latestMaxSyncDate} 继续同步。`,
            onOk: () => resolve(true),
            onCancel: () => resolve(false),
          })
        })
        if (!ok) return
        endDate = latestMaxSyncDate
      }
      payload = { startDate, endDate }
      if (isExchangeIpo) {
        payload.exchanges = syncExchanges
      }
    }
    const submitted = {
      startDate: payload.startDate,
      endDate: payload.endDate || null,
      exchanges: payload.exchanges || null,
    }
    syncSubmittedRangeRef.current = submitted
    setSyncSubmittedRange(submitted)
    setSyncing(true)
    setSyncLiveLog(
      `已提交同步，区间=${submitted.startDate}${submitted.endDate ? `~${submitted.endDate}` : '（打新：起日含当日）'}${
        submitted.exchanges?.length ? `，交易所=${submitted.exchanges.join('、')}` : ''
      }，等待执行日志...`
    )
    setSyncLiveStatus('running')
    startSyncPolling(syncRow.id)
    try {
      const res = await postListingConfigSync(syncRow.id, payload)
      await pollLatestSyncLog(syncRow.id)
      if (res.data?.success) {
        Message.success(res.data.message || '同步完成')
        setSyncOpen(false)
        load()
      } else {
        Message.error(res.data?.message || '同步失败')
      }
    } catch (e) {
      const msg = e.response?.data?.message || e.message || '同步失败'
      Message.error(msg)
    } finally {
      stopSyncPolling()
      setSyncing(false)
    }
  }

  useEffect(() => () => stopSyncPolling(), [stopSyncPolling])

  const handleCopy = async (record) => {
    try {
      const res = await postListingConfigCopy(record.id)
      if (res.data?.success) {
        Message.success('已复制配置')
        load()
      } else {
        Message.error(res.data?.message || '复制失败')
      }
    } catch (e) {
      Message.error(e.response?.data?.message || e.message || '复制失败')
    }
  }

  const handleInitDefaults = async () => {
    try {
      const res = await postListingConfigInitDefaults()
      if (res.data?.success) {
        const n = Number(res.data?.data?.createdCount || 0)
        Message.success(n > 0 ? `已初始化 ${n} 条默认接口配置` : '默认接口配置已存在，无需新增')
        load()
      } else {
        Message.error(res.data?.message || '初始化失败')
      }
    } catch (e) {
      Message.error(e.response?.data?.message || e.message || '初始化失败')
    }
  }

  const openLog = (record) => {
    setLogRecord(record)
    setLogOpen(true)
  }

  const handleDelete = (record) => {
    Modal.confirm({
      title: '确认删除',
      content: `确认删除「${record.name}」？`,
      onOk: async () => {
        try {
          await axios.delete(`/api/listing/listing-config/${record.id}`)
          Message.success('已删除')
          load()
        } catch (e) {
          Message.error(e.response?.data?.message || '删除失败')
        }
      },
    })
  }

  const columns = [
    { title: '配置名称', dataIndex: 'name', width: 96 },
    { title: '接口类型', dataIndex: 'interface_type', width: 79 },
    {
      title: '接口子类型',
      dataIndex: 'news_interface_type',
      width: 110,
      render: (v) => LISTING_INTERFACE_SUB_TYPES.find((x) => x.value === v)?.label || v || '-',
    },
    {
      title: 'iFinD',
      width: 79,
      render: (_, record) =>
        record.ifind_enabled === 1 || record.ifind_enabled === true
          ? (record.ifind_username_configured && record.ifind_password_configured) || record.ifind_token_configured
            ? '已启用(已配置)'
            : '已启用(缺凭证)'
          : '未启用',
    },
    { title: '请求地址', dataIndex: 'request_url', className: 'admin-url-col' },
    {
      title: '最早同步',
      dataIndex: 'min_sync_date',
      width: 100,
      className: 'admin-dt-col',
      render: (t) => formatAdminDateTime(t || '2026-01-01'),
    },
    {
      title: '最晚同步',
      dataIndex: 'max_sync_date',
      width: 100,
      className: 'admin-dt-col',
      render: (t) => (t ? formatAdminDateTime(t) : '不限'),
    },
    {
      title: '交易所',
      dataIndex: 'crawl_exchanges',
      width: 120,
      render: (v, record) => {
        if (record.news_interface_type !== 'exchange_ipo') return '—'
        const list = parseCrawlExchangesClient(v)
        return list.length === EXCHANGE_IPO_OPTIONS.length ? '全部' : list.join('、')
      },
    },
    { title: 'Cron', dataIndex: 'cron_expression', width: 114 },
    {
      title: (
        <>
          跳过
          <br />
          节假日
        </>
      ),
      dataIndex: 'skip_holiday',
      width: 79,
      className: 'admin-th-wrap',
      render: (v) => (v === 1 || v === true ? '是' : '否'),
    },
    {
      title: (
        <>
          最后
          <br />
          同步时间
        </>
      ),
      dataIndex: 'last_sync_time',
      width: 96,
      className: 'admin-dt-col admin-th-wrap',
      render: (t) => formatAdminDateTime(t),
    },
    { title: '状态', dataIndex: 'status', width: 74 },
    {
      title: '启用',
      dataIndex: 'is_active',
      width: 58,
      render: (v) => (v === 1 || v === true ? '是' : '否'),
    },
    {
      title: '创建时间',
      dataIndex: 'created_at',
      width: 96,
      className: 'admin-dt-col',
      render: (t) => formatAdminDateTime(t),
    },
    {
      title: '操作',
      width: 158,
      className: 'admin-ops-col admin-ops-wrap-3',
      render: (_, record) => (
        <AdminOps>
          <Button type="outline" size="small" onClick={() => openEdit(record)}>编辑</Button>
          <Button type="outline" size="small" onClick={() => handleCopy(record)}>复制</Button>
          <Button type="outline" size="small" onClick={() => openSync(record)}>同步</Button>
          <Button type="outline" size="small" onClick={() => openLog(record)}>日志</Button>
          <Button type="outline" size="small" status="danger" onClick={() => handleDelete(record)}>删除</Button>
        </AdminOps>
      ),
    },
  ]

  return (
    <div className="listing-data-config" style={{ padding: 8 }}>
      <Space style={{ marginBottom: 12 }}>
        <Button type="primary" onClick={openAdd}>
          新增配置
        </Button>
        <Button onClick={handleInitDefaults}>初始化默认接口</Button>
        <Button onClick={load} loading={loading}>
          刷新
        </Button>
      </Space>
      <AdminListTable
        rowKey="id"
        loading={loading}
        columns={columns}
        data={data}
      />

      <SheetModal
        visible={showModal}
        title={editing ? '编辑配置' : '新增配置'}
        onClose={() => setShowModal(false)}
      >
        <Form form={form} layout="vertical" className="enterprise-form enterprise-form--sheet">
          <div className="modal-body enterprise-form-grid">
          <FormItem label="配置名称" field="name" rules={[{ required: true }]}>
            <Input placeholder="请输入" />
          </FormItem>
          <FormItem label="接口类型" field="interface_type" rules={[{ required: true }]}>
            <Select getPopupContainer={sheetPopupContainer}>
              <Option value="crawler">爬虫</Option>
              <Option value="api">数据接口</Option>
            </Select>
          </FormItem>
          <FormItem label="请求地址" field="request_url" className="form-span-2">
            <Input
              placeholder={
                watchNewsSubType === 'guidance_progress' || watchNewsSubType === 'overseas_filing'
                  ? '地址型数据源请填写 URL'
                  : '当前子类型可留空'
              }
            />
          </FormItem>
          <FormItem
            label="最早同步时间"
            field="min_sync_date"
            rules={[{ required: true, message: '请选择最早同步日期' }]}
            extra="起始日：该日期之前的数据不会同步；建议各上市接口统一。"
          >
            <DatePicker style={{ width: '100%' }} getPopupContainer={sheetPopupContainer} />
          </FormItem>
          <FormItem
            label="最晚同步时间"
            field="max_sync_date"
            extra="截止日：留空表示不限制；手动/定时同步均不会晚于该日（打新日历除外）。"
          >
            <DatePicker
              style={{ width: '100%' }}
              allowClear
              placeholder="不限制"
              getPopupContainer={sheetPopupContainer}
            />
          </FormItem>
          {watchNewsSubType === 'exchange_ipo' ? (
            <FormItem
              label="交易所类型"
              field="crawl_exchanges"
              rules={[{ required: true, message: '请至少选择一个交易所' }]}
              className="form-span-2"
              extra="定时与手动默认同此范围；手动同步时可临时覆盖。用于港股/单所历史补齐。"
            >
              <Select
                mode="multiple"
                allowClear={false}
                placeholder="选择要爬取的交易所"
                getPopupContainer={sheetPopupContainer}
              >
                {EXCHANGE_IPO_OPTIONS.map((x) => (
                  <Option key={x} value={x}>
                    {x}
                  </Option>
                ))}
              </Select>
            </FormItem>
          ) : null}
          {watchNewsSubType ? (
            <div style={{ marginTop: -4, marginBottom: 12, color: 'var(--color-text-2)', fontSize: 12 }}>
              {LISTING_REQUEST_URL_HINTS[watchNewsSubType] || '请按当前接口子类型填写配置。'}
            </div>
          ) : null}
          <FormItem label="Cron 表达式" field="cron_expression" className="form-span-2" extra="与新闻接口、收件管理等共用同一套可视化配置（Quartz 7 段），保存后由服务端转为 node-cron 调度">
            <Input
              placeholder="点击右侧「配置」打开系统 Cron 配置器"
              readOnly
              addAfter={
                <Button type="text" size="small" onClick={() => setShowCronModal(true)}>
                  配置
                </Button>
              }
            />
          </FormItem>
          <FormItem
            label="跳过节假日"
            field="skip_holiday"
            triggerPropName="checked"
            extra="开启后：法定节假日不执行定时任务；下一工作日按「上次同步结束日」补抓至昨日（与新闻同步逻辑一致）"
          >
            <Switch />
          </FormItem>
          <FormItem label="状态" field="status">
            <Input placeholder="如 active" />
          </FormItem>
          <FormItem label="接口子类型（数据接口时）" field="news_interface_type">
            <Select allowClear placeholder="请选择上市进展接口子类型" getPopupContainer={sheetPopupContainer}>
              {LISTING_INTERFACE_SUB_TYPES.map((x) => (
                <Option key={x.value} value={x.value}>
                  {x.label}
                </Option>
              ))}
            </Select>
          </FormItem>
          <FormItem label="启用 iFinD 港交所" field="ifind_enabled" triggerPropName="checked">
            <Switch />
          </FormItem>
          <FormItem
            label="iFinD 用户名"
            field="ifind_username"
            extra="Windows 环境填写用户名密码；留空不修改"
          >
            <Input placeholder="同花顺用户名/手机号" />
          </FormItem>
          <FormItem
            label="iFinD 密码"
            field="ifind_password"
            extra="Windows 环境用；留空不修改"
          >
            <Input.Password placeholder="密码（加密存储）" />
          </FormItem>
          <FormItem
            label="iFinD Token"
            field="ifind_token"
            extra="Linux 生产环境用；留空不修改"
          >
            <Input.Password placeholder="Token（加密存储）" />
          </FormItem>
          <FormItem label="THS_DR 数据集编码" field="ifind_dr_code">
            <Input placeholder="默认 p04920" />
          </FormItem>
          <FormItem label="THS_DR 入参" field="ifind_query_params" className="form-span-2">
            <Input placeholder="iv_sfss=0;iv_sqlx=0;iv_sqzt=0" />
          </FormItem>
          <FormItem label="THS_DR 字段" field="ifind_fields" className="form-span-2">
            <Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} />
          </FormItem>
          <FormItem label="THS_DR 格式" field="ifind_format">
            <Select getPopupContainer={sheetPopupContainer}>
              <Option value="json">json</Option>
              <Option value="dataframe">dataframe</Option>
              <Option value="list">list</Option>
            </Select>
          </FormItem>
          <FormItem
            label="iFinD 失败时回退港交所网页"
            field="ifind_fallback_to_hkex"
            triggerPropName="checked"
            extra="默认关闭：优先使用 iFinD；开启后若 iFinD 无数据或失败，会继续执行港交所网页回退同步。"
          >
            <Switch />
          </FormItem>
          <FormItem label="启用" field="is_active" triggerPropName="checked">
            <Switch />
          </FormItem>
          </div>
          <SheetActions
            onCancel={() => setShowModal(false)}
            submitLabel="保存"
            submitType="button"
            onSubmitClick={handleSubmit}
          />
        </Form>
      </SheetModal>

      <CronGenerator
        visible={showCronModal}
        value={form.getFieldValue('cron_expression')}
        skipHoliday={form.getFieldValue('skip_holiday')}
        onChange={(cron, isSkipHoliday) => {
          form.setFieldValue('cron_expression', cron)
          if (isSkipHoliday !== undefined) {
            form.setFieldValue('skip_holiday', isSkipHoliday)
          }
          setShowCronModal(false)
        }}
        onCancel={() => setShowCronModal(false)}
      />

      <SheetModal
        visible={syncOpen}
        title="上市数据同步 — 时间范围"
        onClose={() => {
          if (syncing) return
          stopSyncPolling()
          setSyncOpen(false)
        }}
      >
        <div className="enterprise-form enterprise-form--sheet">
          <div className="modal-body enterprise-form-grid">
            <p className="form-hint form-span-4">
              {syncRow?.news_interface_type === 'new_share'
                ? '打新日历：只需选择「开始日期」（含当日）。将同步 A 股申购日 / 港股上市日从该日起的数据；已入库记录按字段比对更新。'
                : syncRow?.news_interface_type === 'exchange_ipo'
                  ? '交易所IPO：选择闭区间（起始～截止）与交易所。可只勾港交所做历史补齐；区间会受配置「最早/最晚同步时间」裁剪。'
                  : '选择闭区间日期同步。'}
            </p>
            <p className="form-hint form-span-4">
              配置允许区间：{formatYmd(syncRow?.min_sync_date, '2026-01-01')}
              {' ~ '}
              {formatYmd(syncRow?.max_sync_date, '不限')}
            </p>
            {syncSubmittedRange?.startDate ? (
              <p className="form-hint form-span-4">
                本次已提交区间：{syncSubmittedRange.startDate}
                {syncSubmittedRange.endDate ? ` ~ ${syncSubmittedRange.endDate}` : '（打新：起日含当日）'}
                {syncSubmittedRange.exchanges?.length
                  ? `；交易所=${syncSubmittedRange.exchanges.join('、')}`
                  : ''}
                {syncing ? '（执行中，选择已锁定）' : ''}
              </p>
            ) : null}
            <div className="form-group form-span-2">
              <label>{syncRow?.news_interface_type === 'new_share' ? '开始日期' : '同步区间（起止）'}</label>
              {syncRow?.news_interface_type === 'new_share' ? (
                <DatePicker
                  style={{ width: '100%' }}
                  value={syncSingleDate}
                  disabled={syncing}
                  onChange={(v) => setSyncSingleDate(v ? dayjs(v) : dayjs())}
                  allowClear={false}
                  getPopupContainer={sheetPopupContainer}
                />
              ) : (
                <DatePicker.RangePicker
                  style={{ width: '100%' }}
                  value={syncRange}
                  disabled={syncing}
                  onChange={(dateString, date) => {
                    const start = date?.[0] ?? dateString?.[0]
                    const end = date?.[1] ?? dateString?.[1]
                    if (!start || !end) {
                      setSyncRange([])
                      return
                    }
                    setSyncRange([dayjs(start), dayjs(end)])
                  }}
                  allowClear={false}
                  getPopupContainer={sheetPopupContainer}
                />
              )}
            </div>
            {syncRow?.news_interface_type === 'exchange_ipo' ? (
              <div className="form-group form-span-2">
                <label>交易所类型</label>
                <Select
                  mode="multiple"
                  allowClear={false}
                  disabled={syncing}
                  value={syncExchanges}
                  onChange={(v) => setSyncExchanges(parseCrawlExchangesClient(v))}
                  placeholder="选择本次要爬的交易所"
                  getPopupContainer={sheetPopupContainer}
                  style={{ width: '100%' }}
                >
                  {EXCHANGE_IPO_OPTIONS.map((x) => (
                    <Option key={x} value={x}>
                      {x}
                    </Option>
                  ))}
                </Select>
              </div>
            ) : null}
            <div className="form-group form-span-4">
              <label>
                {syncLiveStartedAt ? `任务开始：${String(syncLiveStartedAt).replace('T', ' ').slice(0, 19)}；` : ''}
                {syncLiveStatus ? `状态：${syncLiveStatus}` : '执行日志'}
              </label>
              <Input.TextArea
                value={syncLiveLog || (syncing ? '正在获取执行日志...' : '点击“同步”后将显示实时执行日志')}
                readOnly
                autoSize={{ minRows: 4, maxRows: 8 }}
              />
            </div>
          </div>
          <SheetActions
            onCancel={() => {
              stopSyncPolling()
              setSyncOpen(false)
            }}
            submitLabel="同步"
            submitType="button"
            onSubmitClick={runSync}
            submitLoading={syncing}
          />
        </div>
      </SheetModal>

      <SheetViewer visible={logOpen} title="同步说明（日志）" onClose={() => setLogOpen(false)}>
        {logRecord && (
          <div style={{ lineHeight: 1.8 }}>
            <p>
              <strong>配置名称：</strong>
              {logRecord.name}
            </p>
            <p>
              <strong>最后同步时间：</strong>
              {logRecord.last_sync_time
                ? String(logRecord.last_sync_time).replace('T', ' ').slice(0, 19)
                : '—'}
            </p>
            <p>
              <strong>上次同步区间结束日：</strong>
              {logRecord.last_sync_range_end || '—'}
            </p>
            <p className="form-hint">
              详细执行日志与新闻侧「同步日志」策略对齐；后续可接入独立执行表。当前可在服务器控制台查看「上市进展定时」关键字日志。
            </p>
          </div>
        )}
      </SheetViewer>
    </div>
  )
}
