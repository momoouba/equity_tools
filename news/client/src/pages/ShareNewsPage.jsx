import React, { useState, useEffect, useCallback, useRef } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import axios from '../utils/axios'
import { encodeSharePasswordHeader } from '../utils/sharePasswordHeader'
import { formatNewsSentiment } from '../utils/newsSentiment'
import { NEWS_RANGE_LABEL, applyNewsListQuery, readNewsListQuery } from '../utils/newsListQuery'
import { DEV_API_PORT } from '../config/devApiPort'
import { safeHttpUrl } from '../utils/safeHttpUrl'
import Pagination from '../components/Pagination'
import './ShareNewsPage.css'

// 版本标识：简化版本，已移除所有循环逻辑 - 2026-01-15
const VERSION = '2.0.0-simplified'

// 强制清除控制台并显示版本信息（在模块加载时立即执行）
if (typeof window !== 'undefined') {
  // 立即清除控制台
  console.clear()
  
  // 显示醒目的版本信息
  console.log('%c═══════════════════════════════════════════════════════', 'color: green; font-size: 16px; font-weight: bold')
  console.log('%c[ShareNewsPage] 版本: ' + VERSION, 'color: green; font-size: 18px; font-weight: bold')
  console.log('%c已移除所有循环逻辑（MutationObserver、setInterval等）', 'color: green; font-size: 14px')
  console.log('%c═══════════════════════════════════════════════════════', 'color: green; font-size: 16px; font-weight: bold')
  
  // 标记新版本已加载
  window.__SHARE_NEWS_PAGE_VERSION__ = VERSION
  window.__SHARE_NEWS_PAGE_LOADED_AT__ = Date.now()
  
  // 监听控制台输出，如果检测到旧代码的日志，立即警告
  const originalLog = console.log
  const originalWarn = console.warn
  const originalError = console.error
  
  let oldCodeDetected = false
  
  const checkForOldCode = (args) => {
    const message = args.join(' ')
    if (message.includes('MutationObserver 触发') || 
        message.includes('找到') && message.includes('个表头元素') ||
        message.includes('已为') && message.includes('个表头单元格设置样式')) {
      if (!oldCodeDetected) {
        oldCodeDetected = true
        console.error('%c⚠️ 检测到旧代码的日志！浏览器可能在使用缓存！', 'color: red; font-size: 16px; font-weight: bold')
        console.error('%c请立即按 Ctrl+Shift+R 硬刷新，或使用无痕模式', 'color: red; font-size: 14px')
        console.error('%c如果问题持续，请清除浏览器缓存', 'color: orange; font-size: 14px')
      }
    }
  }
  
  console.log = (...args) => {
    checkForOldCode(args)
    originalLog.apply(console, args)
  }
  
  console.warn = (...args) => {
    checkForOldCode(args)
    originalWarn.apply(console, args)
  }
  
  console.error = (...args) => {
    checkForOldCode(args)
    originalError.apply(console, args)
  }
}

const SHARE_QUERY_OPTIONS = { pageSizeDefault: 10 }

function hasArticleUrl(url) {
  return Boolean(safeHttpUrl(url))
}

function ShareNewsPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  // 调试信息：确保组件已加载
  useEffect(() => {
    console.log('[ShareNewsPage] 组件已加载，当前路径:', window.location.pathname)
    console.log('[ShareNewsPage] 版本:', VERSION)
  }, [])
  
  const { token } = useParams()
  const [newsList, setNewsList] = useState([])
  const [allFilteredNews, setAllFilteredNews] = useState([])
  const [loading, setLoading] = useState(false)
  const [currentPage, setCurrentPage] = useState(() => readNewsListQuery(searchParams, SHARE_QUERY_OPTIONS).page)
  const [total, setTotal] = useState(0)
  const [search, setSearch] = useState('')
  const [searchTags, setSearchTags] = useState(() => readNewsListQuery(searchParams, SHARE_QUERY_OPTIONS).tags)
  const [searchInputValue, setSearchInputValue] = useState('')
  const [activeTab, setActiveTab] = useState(() => readNewsListQuery(searchParams, SHARE_QUERY_OPTIONS).range)
  const [pageSize, setPageSize] = useState(() => readNewsListQuery(searchParams, SHARE_QUERY_OPTIONS).pageSize)
  const [enterpriseFilter, setEnterpriseFilter] = useState(() => readNewsListQuery(searchParams, SHARE_QUERY_OPTIONS).entity)
  const [notice, setNotice] = useState('')
  const [detailNews, setDetailNews] = useState(null)
  const [showPasswordModal, setShowPasswordModal] = useState(false)
  const [password, setPassword] = useState('')
  const sharePasswordRef = useRef('')
  sharePasswordRef.current = password
  const [passwordError, setPasswordError] = useState('')
  const [verifying, setVerifying] = useState(true)
  const [verified, setVerified] = useState(false)
  const [error, setError] = useState('')
  const [exportLoading, setExportLoading] = useState(false)
  const [isRefreshing, setIsRefreshing] = useState(false)

  // 验证token
  useEffect(() => {
    let isMounted = true
    
    const verifyToken = async () => {
      console.log('[ShareNewsPage] 开始验证token:', token)
      try {
        const response = await axios.get(`/api/news-share/verify/${token}`, {
          timeout: 10000
        })
        
        console.log('[ShareNewsPage] Token验证响应:', response.data)
        
        if (!isMounted) return
        
        if (response.data?.success) {
          if (response.data.data?.hasPassword) {
            console.log('[ShareNewsPage] 需要密码验证')
            setShowPasswordModal(true)
            setVerifying(false)
          } else {
            console.log('[ShareNewsPage] Token验证成功，无需密码')
            setVerified(true)
            setVerifying(false)
          }
        } else {
          console.error('[ShareNewsPage] Token验证失败:', response.data?.message)
          setVerifying(false)
          setError(response.data?.message || '分享链接验证失败')
        }
      } catch (error) {
        if (!isMounted) return
        
        console.error('[ShareNewsPage] Token验证错误:', error)
        console.error('[ShareNewsPage] 错误详情:', {
          message: error.message,
          response: error.response?.data,
          status: error.response?.status,
          code: error.code
        })
        
        setVerifying(false)
        if (error.response) {
          setError(error.response.data?.message || `服务器错误 (${error.response.status})`)
        } else if (error.code === 'ECONNREFUSED' || error.message?.includes('ECONNREFUSED')) {
          setError(`无法连接到服务器，请确保后端服务正在运行 (localhost:${DEV_API_PORT})`)
        } else {
          setError(error.message || '分享链接无效或已过期')
        }
      }
    }

    if (token) {
      verifyToken()
    } else {
      console.error('[ShareNewsPage] 缺少token')
      setVerifying(false)
      setError('缺少分享链接token')
    }
    
    return () => {
      isMounted = false
    }
  }, [token])

  // 验证密码
  const handlePasswordSubmit = async (e) => {
    e.preventDefault()
    setPasswordError('')
    
    if (!password) {
      setPasswordError('请输入密码')
      return
    }

    try {
      const response = await axios.post(`/api/news-share/verify-password/${token}`, {
        password
      })
      if (response.data.success) {
        setVerified(true)
        setShowPasswordModal(false)
      }
    } catch (error) {
      setPasswordError(error.response?.data?.message || '密码错误')
    }
  }

  // 获取舆情信息 - 使用当前最新的searchTags
  const listQueryKey = searchParams.toString()
  useEffect(() => {
    const query = readNewsListQuery(searchParams, SHARE_QUERY_OPTIONS)
    setActiveTab((prev) => (prev === query.range ? prev : query.range))
    setEnterpriseFilter((prev) => (prev === query.entity ? prev : query.entity))
    setCurrentPage((prev) => (prev === query.page ? prev : query.page))
    setPageSize((prev) => (prev === query.pageSize ? prev : query.pageSize))
    setSearchTags((prev) => (
      prev.length === query.tags.length && prev.every((tag, index) => tag === query.tags[index])
        ? prev
        : query.tags
    ))
  }, [listQueryKey, searchParams, SHARE_QUERY_OPTIONS])

  const writeQuery = useCallback((partial) => {
    setSearchParams((prev) => applyNewsListQuery(prev, partial, SHARE_QUERY_OPTIONS), { replace: true })
  }, [setSearchParams, SHARE_QUERY_OPTIONS])

  const fetchNews = useCallback(async () => {
    setLoading(true)
    try {
      const params = {
        page: 1,
        pageSize: 100000,
        timeRange: activeTab,
        enterpriseFilter
      }
      if (searchTags.length > 0) {
        params.searchTags = searchTags.join(',')
      } else if (search) {
        params.search = search
      }

      const headers = {}
      const encodedPassword = encodeSharePasswordHeader(sharePasswordRef.current)
      if (encodedPassword) headers['x-share-password'] = encodedPassword
      const response = await axios.get(`/api/news-share/news/${token}`, { params, headers })

      if (response.data.success) {
        let allNewsData = response.data.data || []

        // 处理关键词数据
        allNewsData = allNewsData.map(news => {
          let keywords = []
          if (news.keywords) {
            if (Array.isArray(news.keywords)) {
              keywords = news.keywords
            } else if (typeof news.keywords === 'string') {
              try {
                keywords = JSON.parse(news.keywords)
              } catch (e) {
                keywords = [news.keywords]
              }
            }
          }
          return {
            ...news,
            keywords: Array.isArray(keywords) ? keywords : []
          }
        })

        // 客户端过滤
        if (enterpriseFilter === 'enterprise') {
          // 企业相关：只显示企业类型为被投企业的数据
          allNewsData = allNewsData.filter(news => 
            news.entity_type === '被投企业'
          )
        } else if (enterpriseFilter === 'fund') {
          // 基金相关主体：只显示企业类型为基金相关主体的数据
          allNewsData = allNewsData.filter(news => 
            news.entity_type === '基金相关主体'
          )
        } else if (enterpriseFilter === 'sub_fund') {
          // 子基金：只显示企业类型为子基金、子基金管理人、子基金GP的数据
          allNewsData = allNewsData.filter(news => 
            news.entity_type === '子基金' || news.entity_type === '子基金管理人' || news.entity_type === '子基金GP'
          )
        } else if (enterpriseFilter === 'third_party') {
          // 第三方公众号：只显示企业类型为第三方公众号的数据
          allNewsData = allNewsData.filter(news => news.entity_type === '第三方公众号')
        }

        // 排序
        allNewsData.sort((a, b) => {
          const aHasEnterprise = a.enterprise_full_name && a.enterprise_full_name.trim() !== ''
          const bHasEnterprise = b.enterprise_full_name && b.enterprise_full_name.trim() !== ''

          if (aHasEnterprise && !bHasEnterprise) return -1
          if (!aHasEnterprise && bHasEnterprise) return 1

          const timeA = a.public_time ? new Date(a.public_time).getTime() : 0
          const timeB = b.public_time ? new Date(b.public_time).getTime() : 0
          return timeB - timeA
        })

        setAllFilteredNews(allNewsData)
        setTotal(allNewsData.length)
      } else {
        setError(response.data.message || '获取舆情信息失败')
      }
    } catch (error) {
      setError(error.response?.data?.message || '获取舆情信息失败')
    } finally {
      setLoading(false)
    }
  }, [token, activeTab, search, enterpriseFilter, searchTags])

  // 当verified为true时获取数据
  useEffect(() => {
    if (verified && !showPasswordModal) {
      fetchNews()
    }
  }, [verified, showPasswordModal, fetchNews])

  // 客户端分页
  useEffect(() => {
    if (allFilteredNews.length === 0) {
      setNewsList([])
      return
    }

    const startIndex = (currentPage - 1) * pageSize
    const endIndex = startIndex + pageSize
    const paginatedData = allFilteredNews.slice(startIndex, endIndex)
    setNewsList(paginatedData)
  }, [currentPage, pageSize, allFilteredNews])

  const commitSearchTag = () => {
    const value = searchInputValue.trim()
    if (!value) return
    if (searchTags.includes(value)) {
      setSearchInputValue('')
      return
    }
    const nextTags = [...searchTags, value]
    setSearchTags(nextTags)
    setSearchInputValue('')
    setCurrentPage(1)
    writeQuery({ tags: nextTags, page: 1 })
  }

  const handleSearchInputKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      commitSearchTag()
    }
  }

  const handleRemoveSearchTag = (tagToRemove) => {
    const nextTags = searchTags.filter(tag => tag !== tagToRemove)
    setSearchTags(nextTags)
    setCurrentPage(1)
    writeQuery({ tags: nextTags, page: 1 })
  }

  const handleClearSearchTags = () => {
    setSearchTags([])
    setSearchInputValue('')
    setCurrentPage(1)
    writeQuery({ tags: [], page: 1 })
  }

  const handleTabChange = (tab) => {
    setActiveTab(tab)
    setCurrentPage(1)
    writeQuery({ range: tab, page: 1 })
  }

  // 分页计算
  const totalPages = Math.ceil(total / pageSize) || 1

  // 格式化日期
  const formatDate = (dateString) => {
    if (!dateString) return '-'
    try {
      const date = new Date(dateString)
      return date.toLocaleString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      })
    } catch (e) {
      return dateString
    }
  }

  const formatDateWithLineBreak = (dateString) => {
    if (!dateString) return '-'
    try {
      const date = new Date(dateString)
      const dateStr = date.toLocaleDateString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      })
      const timeStr = date.toLocaleTimeString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit'
      })
      return `${dateStr}\n${timeStr}`
    } catch (e) {
      return dateString
    }
  }

  // 导出功能
  const handleExport = async () => {
    setExportLoading(true)
    try {
      const response = await axios.post('/api/news/export', {
        timeRange: activeTab,
        exportTimeRange: activeTab === 'all' ? null : activeTab
      }, {
        responseType: 'blob',
        headers: {
          'share-token': token,
          ...(encodeSharePasswordHeader(sharePasswordRef.current)
            ? { 'x-share-password': encodeSharePasswordHeader(sharePasswordRef.current) }
            : {}),
        }
      })

      const blob = new Blob([response.data], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      })
      
      const url = window.URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      
      const contentDisposition = response.headers['content-disposition']
      let filename = '舆情信息.xlsx'
      if (contentDisposition) {
        const filenameMatch = contentDisposition.match(/filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/)
        if (filenameMatch && filenameMatch[1]) {
          filename = decodeURIComponent(filenameMatch[1].replace(/['"]/g, ''))
        }
      }
      
      link.download = filename
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      window.URL.revokeObjectURL(url)
      
      setNotice('导出成功')
    } catch (error) {
      console.error('导出失败:', error)
      setNotice('导出失败：' + (error.response?.data?.message || '请稍后重试'))
    } finally {
      setExportLoading(false)
    }
  }


  // 刷新功能
  const handleRefresh = async () => {
    if (isRefreshing || loading) return
    
    setIsRefreshing(true)
    try {
      await fetchNews()
    } catch (error) {
      console.error('刷新新闻列表失败:', error)
      setNotice('刷新失败，请稍后重试')
    } finally {
      setTimeout(() => {
        setIsRefreshing(false)
      }, 800)
    }
  }


  // 调试信息：显示当前状态
  useEffect(() => {
    console.log('[ShareNewsPage] 当前状态:', {
      verifying,
      verified,
      error,
      showPasswordModal,
      token,
      hasToken: !!token
    })
  }, [verifying, verified, error, showPasswordModal, token])

  if (verifying) {
    return (
      <div className="share-news-page">
        <div className="loading-container">
          <div className="loading">验证分享链接中...</div>
          <div style={{ marginTop: '10px', fontSize: '12px', color: '#86909c' }}>
            {`如果长时间无响应，请检查后端服务是否运行 (localhost:${DEV_API_PORT})`}
          </div>
        </div>
      </div>
    )
  }

  if (error && !verified) {
    return (
      <div className="share-news-page">
        <div className="error-container">
          <div className="error-message">{error}</div>
          <div style={{ marginTop: '20px', fontSize: '14px', color: '#86909c' }}>
            <p>调试信息：</p>
            <ul style={{ textAlign: 'left', display: 'inline-block' }}>
              <li>Token: {token || '未提供'}</li>
              <li>当前URL: {window.location.href}</li>
              <li>API地址: {axios.defaults.baseURL || window.location.origin}/api/news-share/verify/{token}</li>
            </ul>
            <p style={{ marginTop: '10px' }}>
              请检查：
              <br />1. {`后端服务是否正在运行 (localhost:${DEV_API_PORT})`}
              <br />2. 分享链接是否有效
              <br />3. 浏览器控制台是否有错误信息
            </p>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="share-news-page">
      {/* 密码验证模态框 */}
      {showPasswordModal && (
        <div className="modal-overlay">
          <div className="modal-content password-modal">
            <div className="modal-header">
              <h3>密码验证</h3>
            </div>
            <div className="modal-body">
              <form onSubmit={handlePasswordSubmit}>
                <div className="form-group">
                  <label>请输入访问密码：</label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value)
                      setPasswordError('')
                    }}
                    className={passwordError ? 'error' : ''}
                    placeholder="请输入密码"
                    autoFocus
                  />
                  {passwordError && (
                    <div className="error-message">{passwordError}</div>
                  )}
                </div>
                <div className="modal-actions">
                  <button type="submit" className="btn-primary">
                    确认
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* 主要内容 */}
      <div className="share-header">
        <h2>舆情信息</h2>
        <div className="search-form">
          <div className="multi-search-container">
            {searchTags.map((tag, index) => (
              <span key={index} className="search-tag">
                {tag}
                <button
                  type="button"
                  className="tag-remove-btn"
                  onClick={() => handleRemoveSearchTag(tag)}
                  title="删除"
                >
                  ×
                </button>
              </span>
            ))}
            <input
              type="text"
              placeholder={searchTags.length === 0 ? '搜索标题、企业或公众号…' : '继续输入…'}
              aria-label="搜索舆情"
              value={searchInputValue}
              onChange={(e) => setSearchInputValue(e.target.value)}
              onKeyDown={handleSearchInputKeyDown}
              className="multi-search-input"
            />
            {searchTags.length > 0 && (
              <button
                type="button"
                className="clear-tags-btn"
                onClick={handleClearSearchTags}
              >
                清空
              </button>
            )}
          </div>
          <button
            type="button"
            className="search-button"
            onClick={commitSearchTag}
          >
            添加
          </button>
        </div>
        <div className="search-hint">多个关键词匹配任一结果</div>
      </div>

      {/* 统计信息 */}
      <div className="share-stats" style={{ 
        display: 'flex', 
        gap: '24px', 
        marginBottom: '16px', 
        padding: '16px', 
        background: '#f7f8fa', 
        borderRadius: '4px' 
      }}>
        <div>
          <div style={{ fontSize: '12px', color: '#86909c', marginBottom: '4px' }}>总舆情数量</div>
          <div style={{ fontSize: '20px', fontWeight: 600, color: '#165dff' }}>{total}</div>
        </div>
        <div>
          <div style={{ fontSize: '12px', color: '#86909c', marginBottom: '4px' }}>当前页显示</div>
          <div style={{ fontSize: '20px', fontWeight: 600, color: '#165dff' }}>{newsList.length}</div>
        </div>
        <div>
          <div style={{ fontSize: '12px', color: '#86909c', marginBottom: '4px' }}>总页数</div>
          <div style={{ fontSize: '20px', fontWeight: 600, color: '#165dff' }}>{Math.ceil(total / pageSize) || 0}</div>
        </div>
      </div>

      {/* Tab页签 */}
      <div className="news-tabs">
        <div className="tabs-left">
          <button
            className={`tab-button ${activeTab === 'today' ? 'active' : ''}`}
            onClick={() => handleTabChange('today')}
          >
            今日舆情
          </button>
          <button
            className={`tab-button ${activeTab === 'yesterday' ? 'active' : ''}`}
            onClick={() => handleTabChange('yesterday')}
          >
            昨日舆情
          </button>
          <button
            className={`tab-button ${activeTab === 'thisWeek' ? 'active' : ''}`}
            onClick={() => handleTabChange('thisWeek')}
          >
            本周舆情
          </button>
          <button
            className={`tab-button ${activeTab === 'lastWeek' ? 'active' : ''}`}
            onClick={() => handleTabChange('lastWeek')}
          >
            上周舆情
          </button>
          <button
            className={`tab-button ${activeTab === 'thisMonth' ? 'active' : ''}`}
            onClick={() => handleTabChange('thisMonth')}
          >
            本月舆情
          </button>
          <button
            className={`tab-button ${activeTab === 'all' ? 'active' : ''}`}
            onClick={() => handleTabChange('all')}
          >
            全部舆情
          </button>
        </div>
      </div>

      {/* 操作按钮组 */}
      <div className="action-buttons">
        <button
          className="action-btn export-btn"
          onClick={handleExport}
          disabled={exportLoading}
        >
          {exportLoading ? '导出中…' : '导出'}
        </button>
        <button
          className="action-btn refresh-btn"
          onClick={handleRefresh}
          disabled={isRefreshing}
        >
          {isRefreshing ? '刷新中…' : '刷新'}
        </button>
      </div>
      {notice ? (
        <div className="share-notice" role="status">{notice}</div>
      ) : null}

      {/* 企业相关/全部过滤按钮 */}
      <div className="enterprise-filter-buttons">
        <button
          className={`enterprise-filter-btn ${enterpriseFilter === 'enterprise' ? 'active' : ''}`}
          onClick={() => {
            setEnterpriseFilter('enterprise')
            setCurrentPage(1)
            writeQuery({ entity: 'enterprise', page: 1 })
          }}
        >
          企业相关
        </button>
        <button
          className={`enterprise-filter-btn ${enterpriseFilter === 'fund' ? 'active' : ''}`}
          onClick={() => {
            setEnterpriseFilter('fund')
            setCurrentPage(1)
            writeQuery({ entity: 'fund', page: 1 })
          }}
        >
          基金相关主体
        </button>
        <button
          className={`enterprise-filter-btn ${enterpriseFilter === 'sub_fund' ? 'active' : ''}`}
          onClick={() => {
            setEnterpriseFilter('sub_fund')
            setCurrentPage(1)
            writeQuery({ entity: 'sub_fund', page: 1 })
          }}
        >
          子基金
        </button>
        <button
          className={`enterprise-filter-btn ${enterpriseFilter === 'third_party' ? 'active' : ''}`}
          onClick={() => {
            setEnterpriseFilter('third_party')
            setCurrentPage(1)
            writeQuery({ entity: 'third_party', page: 1 })
          }}
        >
          第三方公众号
        </button>
        <button
          className={`enterprise-filter-btn ${enterpriseFilter === 'all' ? 'active' : ''}`}
          onClick={() => {
            setEnterpriseFilter('all')
            setCurrentPage(1)
            writeQuery({ entity: 'all', page: 1 })
          }}
        >
          全部
        </button>
      </div>

      <div className="table-container">
        {loading ? (
          <div className="loading">加载中...</div>
        ) : (
          <table className="news-table" style={{ borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th>情绪</th>
                <th>企业</th>
                <th>发布时间</th>
                <th>标题</th>
                <th className="abstract-cell">新闻摘要</th>
                <th>原文</th>
              </tr>
            </thead>
            <tbody>
              {newsList.length === 0 ? (
                <tr>
                  <td colSpan="6" className="empty-data">
                    <div>
                      {searchTags.length > 0
                        ? `${NEWS_RANGE_LABEL[activeTab] || ''}没有匹配这些关键词的舆情`
                        : `${NEWS_RANGE_LABEL[activeTab] || ''}暂无舆情`}
                    </div>
                    {activeTab !== 'thisWeek' && activeTab !== 'all' ? (
                      <button type="button" className="link-button" onClick={() => handleTabChange('thisWeek')}>
                        查看本周
                      </button>
                    ) : null}
                  </td>
                </tr>
              ) : (
                newsList.map((news, index) => {
                  const sentiment = formatNewsSentiment(news)
                  return (
                    <tr key={news.id || index}>
                      <td>
                        <span className={`news-senti news-senti--${sentiment.tone}`}>{sentiment.text}</span>
                      </td>
                      <td>{news.enterprise_abbreviation || news.enterprise_full_name || news.account_name || '-'}</td>
                      <td className="publish-time-cell">{formatDateWithLineBreak(news.public_time)}</td>
                      <td className="title-cell">
                        <button type="button" className="title-link" onClick={() => setDetailNews(news)}>
                          {news.title || '无标题'}
                        </button>
                      </td>
                      <td className="abstract-cell">
                        <div className="abstract-clamp">{news.news_abstract || '-'}</div>
                      </td>
                      <td className="article-link-cell">
                        {hasArticleUrl(news.source_url) ? (
                          <a href={safeHttpUrl(news.source_url)} target="_blank" rel="noopener noreferrer">查看原文</a>
                        ) : '-'}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* 分页控件 */}
      <div className="pagination-container">
        <div className="page-size-selector">
          <span>每页显示：</span>
          <select
            value={pageSize}
            onChange={(e) => {
              const nextSize = Number(e.target.value)
              setPageSize(nextSize)
              setCurrentPage(1)
              writeQuery({ pageSize: nextSize, page: 1 })
            }}
          >
            <option value={10}>10条</option>
            <option value={20}>20条</option>
            <option value={30}>30条</option>
            <option value={50}>50条</option>
            <option value={100}>100条</option>
          </select>
        </div>

        <Pagination
          currentPage={currentPage}
          totalPages={totalPages}
          onPageChange={(page) => {
            setCurrentPage(page)
            writeQuery({ page })
          }}
        />

        <div className="total-info">
          共 {total} 条记录
        </div>
      </div>

      {detailNews ? (
        <div className="modal-overlay" role="presentation" onMouseDown={() => setDetailNews(null)}>
          <div
            className="modal-content detail-modal"
            role="dialog"
            aria-modal="true"
            aria-label="舆情详情"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h3>舆情详情</h3>
              <button type="button" className="close-button" aria-label="关闭" onClick={() => setDetailNews(null)}>
                ×
              </button>
            </div>
            <div className="modal-body detail-body">
              <p><strong>情绪：</strong>{formatNewsSentiment(detailNews).text}</p>
              <p><strong>企业：</strong>{detailNews.enterprise_abbreviation || '-'}{detailNews.enterprise_full_name ? ` · ${detailNews.enterprise_full_name}` : ''}</p>
              <p><strong>类型：</strong>{detailNews.entity_type || '-'}</p>
              <p><strong>时间：</strong>{formatDate(detailNews.public_time)}</p>
              <p><strong>标题：</strong>{detailNews.title || '-'}</p>
              <p><strong>摘要：</strong>{detailNews.news_abstract || '-'}</p>
              <p><strong>基金：</strong>{detailNews.fund || '-'}</p>
              <p><strong>子基金：</strong>{detailNews.sub_fund || '-'}</p>
              <p><strong>公众号：</strong>{detailNews.account_name || '-'}</p>
              <p><strong>微信账号：</strong>{detailNews.wechat_account || '-'}</p>
              <p>
                <strong>原文：</strong>
                {hasArticleUrl(detailNews.source_url) ? (
                  <a href={safeHttpUrl(detailNews.source_url)} target="_blank" rel="noopener noreferrer">查看原文</a>
                ) : '-'}
              </p>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

export default ShareNewsPage
