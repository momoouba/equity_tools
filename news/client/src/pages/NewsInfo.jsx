import React, { useState, useEffect, useMemo, useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Table, Button, Space, Pagination, Modal, Message, Skeleton, Card, Tabs, Input, Select, Tag, Progress, Checkbox, Radio, Divider, Icon, Switch } from '@arco-design/web-react'
import axios from '../utils/axios'
import { getUser } from '../utils/auth'
import { formatNewsSentiment } from '../utils/newsSentiment'
import { NEWS_RANGE_LABEL, applyNewsListQuery, readNewsListQuery } from '../utils/newsListQuery'
import { safeHttpUrl } from '../utils/safeHttpUrl'
import { sanitizeNewsHtml } from '../utils/sanitizeNewsHtml'
import AdditionalAccounts from './AdditionalAccounts'
import RecipientManagement from './RecipientManagement'
import UserEmailRecords from './UserEmailRecords'
import SheetModal, { SheetActions, SheetViewer } from '../components/SheetModal'
import { ListOpButton, ListOps } from '../components/listTableOps'
import '../styles/listTable.css'
import './NewsInfo.css'

const Option = Select.Option
const TabPane = Tabs.TabPane
const InputSearch = Input.Search
const RadioGroup = Radio.Group

function hasArticleUrl(url) {
  return Boolean(safeHttpUrl(url))
}

function SentimentTag({ news }) {
  const { text, tone } = formatNewsSentiment(news)
  return <span className={`news-senti news-senti--${tone}`}>{text}</span>
}

function NewsInfo() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [newsList, setNewsList] = useState([])
  const [loading, setLoading] = useState(false)
  const [currentPage, setCurrentPage] = useState(() => readNewsListQuery(searchParams).page)
  const [total, setTotal] = useState(0)
  const [search, setSearch] = useState('')
  const [searchTags, setSearchTags] = useState(() => readNewsListQuery(searchParams).tags)
  const [searchInputValue, setSearchInputValue] = useState('')  // 搜索输入框值
  const [user, setUser] = useState(null)
  const [isAdmin, setIsAdmin] = useState(false)
  const [selectedNews, setSelectedNews] = useState(null)
  const [showDetailModal, setShowDetailModal] = useState(false)
  const [showContentModal, setShowContentModal] = useState(false)
  const [userStats, setUserStats] = useState(null)
  const [activeTab, setActiveTab] = useState(() => readNewsListQuery(searchParams).range)
  const [showExportModal, setShowExportModal] = useState(false)
  const [exportLoading, setExportLoading] = useState(false)
  const [adminActiveTab, setAdminActiveTab] = useState('news')
  const [recipientTab, setRecipientTab] = useState('recipients')
  const [selectedNewsIds, setSelectedNewsIds] = useState([])
  const [batchAnalysisLoading, setBatchAnalysisLoading] = useState(false)
  const [pageSize, setPageSize] = useState(() => readNewsListQuery(searchParams).pageSize)
  const [analysisStatus, setAnalysisStatus] = useState(null)
  const [analysisProgress, setAnalysisProgress] = useState(null)
  const [currentTaskId, setCurrentTaskId] = useState(null)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [enterpriseFilter, setEnterpriseFilter] = useState(() => readNewsListQuery(searchParams).entity)
  const [showShareModal, setShowShareModal] = useState(false)
  const [shareConfig, setShareConfig] = useState({
    enabled: false,
    hasExpiry: false,
    expiryTime: '',
    hasPassword: false,
    password: ''
  })
  const [shareLink, setShareLink] = useState(null)
  const [shareLoading, setShareLoading] = useState(false)
  const [currentShareLinkId, setCurrentShareLinkId] = useState(null)

  useEffect(() => {
    const userInfo = getUser()
    if (userInfo) {
      setUser(userInfo)
      setIsAdmin(userInfo.role === 'admin')
    }
  }, [])

  const listQueryKey = searchParams.toString()
  useEffect(() => {
    const query = readNewsListQuery(searchParams)
    setActiveTab((prev) => (prev === query.range ? prev : query.range))
    setEnterpriseFilter((prev) => (prev === query.entity ? prev : query.entity))
    setCurrentPage((prev) => (prev === query.page ? prev : query.page))
    setPageSize((prev) => (prev === query.pageSize ? prev : query.pageSize))
    setSearchTags((prev) => (
      prev.length === query.tags.length && prev.every((tag, index) => tag === query.tags[index])
        ? prev
        : query.tags
    ))
  }, [listQueryKey, searchParams])

  const writeQuery = useCallback((partial) => {
    setSearchParams((prev) => applyNewsListQuery(prev, partial), { replace: true })
  }, [setSearchParams])

  const fetchUserStats = async () => {
    if (!isAdmin) {
      try {
        const response = await axios.get('/api/news/user-stats')
        if (response.data.success) {
          setUserStats(response.data.data)
        }
      } catch (error) {
        console.error('获取统计信息失败:', error)
      }
    }
  }

  useEffect(() => {
    if (user !== null && !isAdmin) {
      fetchUserStats()
    }
  }, [user, isAdmin])

  // 当模态框打开时，加载已有分享链接
  useEffect(() => {
    if (showShareModal) {
      loadCurrentShareLink()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showShareModal])

  const fetchNews = async () => {
    if (isAdmin && adminActiveTab !== 'news') {
      return
    }
    
    if (user === null) {
      return
    }
    
    setLoading(true)
    try {
      // 使用服务端分页，根据currentPage查询对应页的数据
      const params = {
        page: currentPage,
        pageSize: pageSize,
        timeRange: activeTab,
        enterpriseFilter: enterpriseFilter // 传递企业过滤参数到后端
      }
      if (searchTags.length > 0) {
        params.searchTags = searchTags.join(',')
      } else if (search) {
        params.search = search
      }
      
      const endpoint = isAdmin ? '/api/news/' : '/api/news/user-news'
      const response = await axios.get(endpoint, { params })
      
      if (response.data.success) {
        let newsData = response.data.data || []
        const totalCount = response.data.total || 0
        
        console.log('[获取新闻] 返回数据:', {
          dataCount: newsData.length,
          total: totalCount,
          currentPage,
          pageSize,
          totalPages: Math.ceil(totalCount / pageSize)
        })
        
        // 处理关键词数据
        newsData = newsData.map(news => {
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
        
        // 后端已经根据enterpriseFilter过滤和排序，直接使用返回的数据
        setNewsList(newsData)
        setTotal(totalCount)
      } else {
        console.error('获取舆情信息失败:', response.data.message)
        setNewsList([])
        setTotal(0)
        throw new Error(response.data.message || '获取舆情信息失败')
      }
    } catch (error) {
      if (error.code === 'ECONNREFUSED' || error.message?.includes('ECONNREFUSED')) {
        console.warn('后端服务器连接被拒绝，可能正在启动中...')
        setNewsList([])
        setTotal(0)
        throw error
      }
      console.error('获取舆情信息失败:', error)
      setNewsList([])
      setTotal(0)
      if (currentPage === 1 && !search) {
        throw new Error('获取舆情信息失败：' + (error.response?.data?.message || error.message || '未知错误'))
      }
      throw error
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let isMounted = true
    
    const loadData = async () => {
      try {
        await fetchNews()
      } catch (error) {
        if (isMounted && currentPage === 1 && !search && searchTags.length === 0) {
          if (error.message && !error.message.includes('ECONNREFUSED')) {
            Message.error(error.message)
          }
        }
      }
    }
    
    if (isAdmin && adminActiveTab !== 'news') {
      return
    }
    
    if (user === null) {
      return
    }
    
    loadData()
    
    return () => {
      isMounted = false
    }
  }, [search, searchTags, isAdmin, user, activeTab, pageSize, adminActiveTab, enterpriseFilter, currentPage])

  const shouldShowCheckbox = () => {
    return ['yesterday', 'thisWeek', 'lastWeek', 'thisMonth', 'all'].includes(activeTab)
  }

  const handleTabChange = (tab) => {
    setActiveTab(tab)
    setCurrentPage(1)
    setSelectedNewsIds([])
    writeQuery({ range: tab, page: 1 })
  }


  const handlePageSizeChange = (newPageSize) => {
    setPageSize(newPageSize)
    setCurrentPage(1)
    setSelectedNewsIds([])
    writeQuery({ pageSize: newPageSize, page: 1 })
  }

  const checkAnalysisStatus = async () => {
    try {
      const response = await axios.get('/api/news-analysis/analysis-status')
      if (response.data.success) {
        setAnalysisStatus(response.data.data)
        if (response.data.data.isProcessing) {
          setTimeout(checkAnalysisStatus, 3000)
        }
      }
    } catch (error) {
      console.error('检查分析状态失败:', error)
    }
  }

  const checkAnalysisProgress = async (taskId) => {
    try {
      const response = await axios.get(`/api/news-analysis/analysis-progress/${taskId}`)
      if (response.data.success) {
        const progressData = response.data.data
        setAnalysisProgress(progressData)
        
        if (progressData.status === 'processing') {
          setTimeout(() => checkAnalysisProgress(taskId), 2000)
        } else if (progressData.status === 'completed') {
          setTimeout(() => {
            setAnalysisProgress(null)
            setCurrentTaskId(null)
            fetchNews()
          }, 3000)
        } else if (progressData.status === 'not_found') {
          setAnalysisProgress(null)
          setCurrentTaskId(null)
        }
      }
    } catch (error) {
      console.error('检查分析进度失败:', error)
      setAnalysisProgress(null)
      setCurrentTaskId(null)
    }
  }

  const cleanInvalidAssociations = async () => {
    // 检查是否有选中的数据
    if (selectedNewsIds.length === 0) {
      Message.warning('请先选择要清理的新闻')
      return
    }

    Modal.confirm({
      title: '确认清理',
      content: `此操作将清理选中 ${selectedNewsIds.length} 条新闻的企业关联信息（被投企业全称、企业类型、关联基金、关联子基金都将设置为空）。\n\n是否继续？`,
      onOk: async () => {
        try {
          const response = await axios.post('/api/news-analysis/clean-invalid-associations-selected', {
            newsIds: selectedNewsIds
          })
          if (response.data.success) {
            const result = response.data.data
            let resultMessage = `清理完成！检查了 ${result.totalChecked} 条新闻，清理了 ${result.cleanedCount} 个无效企业关联`

            if (result.cleanedNews && result.cleanedNews.length > 0) {
              resultMessage += `。清理示例：`
              result.cleanedNews.slice(0, 3).forEach(item => {
                if (item.enterprise && item.enterprise !== '(无)') {
                  resultMessage += `【${item.enterprise}】`
                }
              })
            }
            Message.success(resultMessage)
            setSelectedNewsIds([])
            fetchNews()
          } else {
            Message.error('清理失败：' + response.data.message)
          }
        } catch (error) {
          console.error('清理无效关联失败:', error)
          Message.error('清理失败：' + (error.response?.data?.message || error.message))
        }
      }
    })
  }

  const cancelAnalysis = () => {
    Modal.confirm({
      title: '确认取消',
      content: '确定要取消当前的AI分析吗？\n\n已处理的数据不会回滚。',
      onOk: () => {
        setAnalysisProgress(null)
        setCurrentTaskId(null)
        Message.info('已取消AI分析监控\n\n注意：后台分析可能仍在继续，但不再显示进度。')
      }
    })
  }

  const handleRefreshList = async () => {
    if (isRefreshing || loading) return
    
    setIsRefreshing(true)
    try {
      await fetchNews()
    } catch (error) {
      console.error('刷新新闻列表失败:', error)
      Message.error('刷新失败，请稍后重试')
    } finally {
      setTimeout(() => {
        setIsRefreshing(false)
      }, 800)
    }
  }

  const handleSearch = () => {
    setCurrentPage(1)
  }

  // 处理搜索标签输入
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
    setSearch('')
    setCurrentPage(1)
    writeQuery({ tags: nextTags, page: 1 })
  }

  const handleSearchInputKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      commitSearchTag()
    }
  }

  // 删除搜索标签
  const handleRemoveSearchTag = (tagToRemove) => {
    const nextTags = searchTags.filter(tag => tag !== tagToRemove)
    setSearchTags(nextTags)
    setCurrentPage(1)
    writeQuery({ tags: nextTags, page: 1 })
  }

  // 清空所有搜索标签
  const handleClearSearchTags = () => {
    setSearchTags([])
    setSearchInputValue('')
    setCurrentPage(1)
    writeQuery({ tags: [], page: 1 })
  }

  const totalPages = Math.ceil(total / pageSize)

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

  const handleViewDetail = (news) => {
    setSelectedNews(news)
    setShowDetailModal(true)
  }

  const handleViewContent = (news) => {
    setSelectedNews(news)
    setShowContentModal(true)
  }

  const handleDelete = async (newsId) => {
    Modal.confirm({
      title: '确认删除',
      content: '确定要删除这条新闻记录吗？此操作不可恢复。',
      onOk: async () => {
        try {
          const response = await axios.delete(`/api/news/${newsId}`, {
            headers: {
              'user-id': user?.id,
              'user-role': user?.role
            }
          })
          if (response.data.success) {
            Message.success('删除成功')
            setShowDetailModal(false)
            setSelectedNews(null)
            fetchNews()
          } else {
            Message.error('删除失败：' + (response.data.message || '未知错误'))
          }
        } catch (error) {
          console.error('删除新闻失败:', error)
          Message.error('删除失败：' + (error.response?.data?.message || '网络错误'))
        }
      }
    })
  }

  const closeModal = () => {
    setShowDetailModal(false)
    setShowContentModal(false)
    setSelectedNews(null)
  }

  const handleExport = useCallback(async (exportTimeRange = null, timeRange = null) => {
    setExportLoading(true)
    try {
      const response = await axios.post('/api/news/export', {
        timeRange: timeRange || activeTab,
        exportTimeRange: exportTimeRange
      }, {
        responseType: 'blob'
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
      
      setShowExportModal(false)
      Message.success('导出成功')
    } catch (error) {
      console.error('导出失败:', error)
      Message.error('导出失败，请重试')
    } finally {
      setExportLoading(false)
    }
  }, [activeTab])

  const handleSelectNews = (newsId) => {
    setSelectedNewsIds(prev => {
      if (prev.includes(newsId)) {
        return prev.filter(id => id !== newsId)
      } else {
        return [...prev, newsId]
      }
    })
  }

  const handleSelectAll = (checked) => {
    const pageIds = newsList.map(news => news.id).filter(Boolean)
    setSelectedNewsIds((prev) => {
      if (checked) return Array.from(new Set([...prev, ...pageIds]))
      const drop = new Set(pageIds)
      return prev.filter((id) => !drop.has(id))
    })
  }

  const pageIds = newsList.map((news) => news.id).filter(Boolean)
  const selectedOnPage = pageIds.filter((id) => selectedNewsIds.includes(id)).length
  const allPageSelected = pageIds.length > 0 && selectedOnPage === pageIds.length
  const pageSelectionIndeterminate = selectedOnPage > 0 && !allPageSelected

  // 加载当前用户的分享链接
  const loadCurrentShareLink = async () => {
    try {
      const response = await axios.get('/api/news-share/current')
      if (response.data.success && response.data.data) {
        const link = response.data.data
        setShareLink(link)
        setCurrentShareLinkId(link.id)
        // 恢复配置状态
        setShareConfig({
          enabled: true,
          hasExpiry: link.hasExpiry,
          expiryTime: link.expiryTime ? new Date(link.expiryTime).toISOString().slice(0, 16) : '',
          hasPassword: link.hasPassword,
          password: '' // 密码不显示，每次需要重新生成
        })
      } else {
        // 没有已有链接，重置状态
        setShareLink(null)
        setCurrentShareLinkId(null)
        setShareConfig({
          enabled: false,
          hasExpiry: false,
          expiryTime: '',
          hasPassword: false,
          password: ''
        })
      }
    } catch (error) {
      console.error('加载分享链接失败:', error)
      // 加载失败时重置状态
      setShareLink(null)
      setCurrentShareLinkId(null)
    }
  }

  useEffect(() => {
    if (user) loadCurrentShareLink()
  }, [user])

  // 创建或更新分享链接
  const handleCreateShareLink = async () => {
    if (!shareConfig.enabled) {
      Message.warning('请先开启公共链接分享')
      return
    }

    if (shareConfig.hasExpiry && !shareConfig.expiryTime) {
      Message.warning('请设置有效期时间')
      return
    }

    // 如果启用密码保护，每次都需要重新生成密码
    let finalPassword = shareConfig.password
    if (shareConfig.hasPassword) {
      // 如果已有链接，或者密码为空，都重新生成密码
      if (currentShareLinkId || !finalPassword) {
        // 生成随机密码
        const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*'
        finalPassword = ''
        for (let i = 0; i < 10; i++) {
          finalPassword += chars.charAt(Math.floor(Math.random() * chars.length))
        }
        setShareConfig({
          ...shareConfig,
          password: finalPassword
        })
      }
    }

    setShareLoading(true)
    try {
      const response = await axios.post('/api/news-share/create', {
        hasExpiry: shareConfig.hasExpiry,
        expiryTime: shareConfig.hasExpiry ? shareConfig.expiryTime : null,
        hasPassword: shareConfig.hasPassword,
        password: shareConfig.hasPassword ? finalPassword : null
      })

      if (response.data.success) {
        setShareLink(response.data.data)
        setCurrentShareLinkId(response.data.data.id)
        const textToCopy = shareConfig.hasPassword
          ? `链接：${response.data.data.shareUrl}\n密码：${finalPassword}`
          : response.data.data.shareUrl
        navigator.clipboard.writeText(textToCopy)
        const actionText = currentShareLinkId ? '更新' : '创建'
        Message.success(`分享链接${actionText}成功！链接和密码已复制到剪贴板`)
      } else {
        Message.error('创建/更新分享链接失败：' + response.data.message)
      }
    } catch (error) {
      console.error('创建/更新分享链接失败:', error)
      Message.error('创建/更新分享链接失败：' + (error.response?.data?.message || error.message))
    } finally {
      setShareLoading(false)
    }
  }

  // 复制链接和密码
  const handleCopyLinkAndPassword = () => {
    if (shareLink) {
      const textToCopy = shareConfig.hasPassword
        ? `链接：${shareLink.shareUrl}\n密码：${shareConfig.password}`
        : shareLink.shareUrl
      navigator.clipboard.writeText(textToCopy)
      Message.success('链接和密码已复制到剪贴板')
    }
  }

  const handleBatchAnalysis = async () => {
    if (selectedNewsIds.length === 0) {
      Message.warning('请先选择要分析的新闻')
      return
    }

    if (!user || !user.id) {
      Message.warning('用户信息未加载，请刷新页面重试')
      return
    }

    Modal.confirm({
      title: '确认AI分析',
      content: `确定要对选中的 ${selectedNewsIds.length} 条新闻进行AI重新分析吗？\n\n分析过程可能需要一些时间，请耐心等待。`,
      onOk: async () => {
        setBatchAnalysisLoading(true)
        try {
          const response = await axios.post('/api/news-analysis/batch-analyze-selected', {
            newsIds: selectedNewsIds
          })
          
          if (response.data.success) {
            if (response.data.status === 'processing') {
              const taskId = response.data.taskId
              setCurrentTaskId(taskId)
              
              setAnalysisProgress({
                status: 'processing',
                total: response.data.data.total,
                processed: 0,
                successCount: 0,
                errorCount: 0,
                percentage: 0,
                currentItem: null,
                estimatedTimeLeft: null
              })
              
              Message.success(`AI分析已开始！正在后台处理 ${response.data.data.total} 条新闻`)
              
              setSelectedNewsIds([])
              
              setTimeout(() => checkAnalysisProgress(taskId), 1000)
            } else {
              Message.success(`AI分析完成！处理了 ${response.data.processed || selectedNewsIds.length} 条新闻，成功: ${response.data.successCount || 0} 条，失败: ${response.data.errorCount || 0} 条`)
              fetchNews()
              setSelectedNewsIds([])
            }
          } else {
            Message.error('分析失败：' + (response.data.message || '未知错误'))
          }
        } catch (error) {
          console.error('批量分析失败:', error)
          let errorMessage = '分析失败：'
          if (error.code === 'ECONNABORTED') {
            errorMessage += '请求超时。如果您看到此消息，AI分析可能仍在后台进行中，请等待几分钟后刷新页面查看结果'
          } else if (error.response) {
            errorMessage += `服务器错误 (${error.response.status}): ${error.response.data?.message || error.response.statusText}`
          } else if (error.request) {
            errorMessage += '网络连接超时或服务器无响应。分析可能仍在后台进行，请稍后刷新页面查看结果'
          } else {
            errorMessage += error.message || '未知错误'
          }
          Message.error(errorMessage)
        } finally {
          setBatchAnalysisLoading(false)
        }
      }
    })
  }

  const columns = [
    ...(shouldShowCheckbox() ? [{
      title: (
        <Checkbox
          checked={allPageSelected}
          indeterminate={pageSelectionIndeterminate}
          onChange={handleSelectAll}
        />
      ),
      width: 60,
      render: (_, record) => (
        <Checkbox
          checked={selectedNewsIds.includes(record.id)}
          onChange={() => handleSelectNews(record.id)}
        />
      )
    }] : []),
    {
      title: '序号',
      width: 60,
      align: 'center',
      render: (_, record, index) => (currentPage - 1) * pageSize + index + 1
    },
    {
      title: '企业类型',
      dataIndex: 'entity_type',
      width: 84,
      ellipsis: false,
      tooltip: true,
      render: (text) => (
        <div style={{ whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: '1.5' }}>
          {text || '-'}
        </div>
      )
    },
    {
      title: '被投企业简称',
      dataIndex: 'enterprise_abbreviation',
      width: 120,
      ellipsis: false,
      tooltip: true,
      render: (text) => (
        <div style={{ whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: '1.5' }}>
          {text || '-'}
        </div>
      )
    },
    {
      title: '关键词',
      dataIndex: 'keywords',
      width: 80,
      align: 'center',
      ellipsis: true,
      tooltip: true,
      render: (keywords) => {
        if (keywords && Array.isArray(keywords) && keywords.length > 0) {
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'center', whiteSpace: 'nowrap' }}>
              {keywords.map((keyword, idx) => (
                <Tag key={idx} size="small" style={{ margin: 0 }}>
                  {keyword}
                </Tag>
              ))}
            </div>
          )
        }
        return '-'
      }
    },
    {
      title: '发布时间',
      dataIndex: 'public_time',
      width: 100,
      ellipsis: true,
      tooltip: true,
      render: (text) => formatDate(text)
    },
    {
      title: '标题',
      dataIndex: 'title',
      width: 250,
      ellipsis: false,
      render: (text) => (
        <div style={{ whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: '1.5' }}>
          {text || '-'}
        </div>
      )
    },
    {
      title: '新闻摘要',
      dataIndex: 'news_abstract',
      width: 400,
      ellipsis: false,
      render: (text) => (
        <div style={{ whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: '1.5' }}>
          {text || '-'}
        </div>
      )
    },
    {
      title: '文章链接',
      dataIndex: 'source_url',
      width: 120,
      ellipsis: true,
      tooltip: true,
      render: (text) => (
        hasArticleUrl(text) ? (
          <Button type="text" size="small" onClick={() => window.open(safeHttpUrl(text), '_blank', 'noopener,noreferrer')}>
            查看文章
          </Button>
        ) : '-'
      )
    },
    {
      title: '基金相关主体',
      dataIndex: 'fund',
      width: 150,
      ellipsis: true,
      tooltip: true,
      render: (text) => text || '-'
    },
    {
      title: '关联子基金',
      dataIndex: 'sub_fund',
      width: 150,
      ellipsis: true,
      tooltip: true,
      render: (text) => text || '-'
    },
    {
      title: '被投企业全称',
      dataIndex: 'enterprise_full_name',
      width: 200,
      ellipsis: false,
      render: (text) => (
        <div style={{ whiteSpace: 'normal', wordBreak: 'break-word', lineHeight: '1.5' }}>
          {text || '-'}
        </div>
      )
    },
    {
      title: '公众号名称',
      dataIndex: 'account_name',
      width: 150,
      ellipsis: true,
      tooltip: true,
      render: (text) => text || '-'
    },
    {
      title: '微信账号',
      dataIndex: 'wechat_account',
      width: 150,
      ellipsis: true,
      tooltip: true,
      render: (text) => text || '-'
    },
    ...(isAdmin ? [{
      title: '创建时间',
      dataIndex: 'created_at',
      width: 180,
      ellipsis: true,
      tooltip: true,
      render: (text) => formatDate(text)
    }, {
      title: '操作',
      width: 168,
      fixed: 'right',
      className: 'list-ops-col',
      align: 'left',
      render: (_, record) => (
        <ListOps>
          <ListOpButton name="详情" onClick={() => handleViewDetail(record)} />
          {record.content ? (
            <ListOpButton name="正文" onClick={() => handleViewContent(record)} />
          ) : null}
          <ListOpButton name="删除" onClick={() => handleDelete(record.id)} />
        </ListOps>
      )
    }] : [])
  ]

  return (
    <div className="news-info list-table-page" style={{ '--list-ops-col-width': isAdmin ? '168px' : undefined }}>
      <Tabs
        activeTab={adminActiveTab}
        onChange={setAdminActiveTab}
        type="line"
        className="admin-tabs"
      >
        <TabPane key="news" title="舆情信息">
          <Card className="news-card" bordered={false}>
            <div className="news-header management-header">
              <h2>
                舆情信息
                {isAdmin && <Tag color="orange" style={{ marginLeft: '8px' }}>（管理员 - 全部数据）</Tag>}
                {!isAdmin && <Tag color="blue" style={{ marginLeft: '8px' }}>（我的企业相关）</Tag>}
              </h2>
              <Space align="start">
                <div className="news-search">
                  <div className="news-search-box">
                    {searchTags.map((tag, index) => (
                      <Tag
                        key={index}
                        closable
                        onClose={() => handleRemoveSearchTag(tag)}
                        style={{ margin: '2px' }}
                      >
                        {tag}
                      </Tag>
                    ))}
                    <Input
                      value={searchInputValue}
                      onChange={(value) => setSearchInputValue(value)}
                      onKeyDown={handleSearchInputKeyDown}
                      placeholder={searchTags.length === 0 ? '搜索标题、企业或公众号…' : '继续输入…'}
                      aria-label="搜索舆情"
                      style={{
                        flex: 1,
                        minWidth: '120px',
                        border: 'none',
                        boxShadow: 'none'
                      }}
                    />
                    <Button type="text" size="small" onClick={commitSearchTag}>
                      添加
                    </Button>
                    {searchTags.length > 0 && (
                      <Button
                        type="text"
                        size="small"
                        onClick={handleClearSearchTags}
                        style={{ padding: '0 4px' }}
                      >
                        清空
                      </Button>
                    )}
                  </div>
                  <div className="news-search-hint">多个关键词匹配任一结果</div>
                </div>
                <Button
                  type="outline"
                  onClick={() => {
                    setShowShareModal(true)
                  }}
                >
                  分享链接{currentShareLinkId ? ' · 已开启' : ''}
                </Button>
              </Space>
            </div>

            {isAdmin && (
              <Card className="stats-card" style={{ marginBottom: '16px' }}>
                <Space size="large">
                  <div>
                    <div className="stats-label">总舆情数量</div>
                    <div className="stats-value">{total.toLocaleString()}</div>
                  </div>
                  <div>
                    <div className="stats-label">当前页显示</div>
                    <div className="stats-value">{newsList.length}</div>
                  </div>
                  <div>
                    <div className="stats-label">总页数</div>
                    <div className="stats-value">{totalPages}</div>
                  </div>
                </Space>
              </Card>
            )}

            {!isAdmin && userStats && (
              <Card className="stats-card" style={{ marginBottom: '16px' }}>
                <Space size="large">
                  <div>
                    <div className="stats-label">昨日发布新闻企业个数</div>
                    <div className="stats-value highlight">{userStats.yesterdayAccountsCount || 0}</div>
                  </div>
                  <div>
                    <div className="stats-label">昨日累计新闻条数</div>
                    <div className="stats-value highlight">{userStats.yesterdayCount || 0}</div>
                  </div>
                  <div>
                    <div className="stats-label">当前总关注被投企业个数</div>
                    <div className="stats-value highlight-blue">{userStats.totalEnterprises || 0}</div>
                  </div>
                </Space>
              </Card>
            )}

            <Tabs
              activeTab={activeTab}
              onChange={handleTabChange}
              type="line"
              className="time-range-tabs"
            >
              <TabPane
                key="today"
                title="今日舆情"
              />
              <TabPane 
                key="yesterday" 
                title="昨日舆情"
              />
              <TabPane 
                key="thisWeek" 
                title="本周舆情"
              />
              <TabPane 
                key="lastWeek" 
                title="上周舆情"
              />
              <TabPane 
                key="thisMonth" 
                title="本月舆情"
              />
              <TabPane 
                key="all" 
                title="全部舆情"
              />
            </Tabs>

            <div className="toolbar">
              <Space>
                {activeTab === 'all' ? (
                  <Button
                    type="outline"
                    onClick={() => setShowExportModal(true)}
                    loading={exportLoading}
                  >
                    导出
                  </Button>
                ) : (
                  <Button
                    type="outline"
                    onClick={() => handleExport()}
                    loading={exportLoading}
                  >
                    导出
                  </Button>
                )}
                
                {shouldShowCheckbox() && selectedNewsIds.length > 0 && (
                  <Button
                    type="outline"
                    status="warning"
                    onClick={handleBatchAnalysis}
                    loading={batchAnalysisLoading}
                  >
                    AI分析({selectedNewsIds.length})
                  </Button>
                )}

                {isAdmin && (
                  <Button
                    type="outline"
                    status="warning"
                    onClick={cleanInvalidAssociations}
                    disabled={selectedNewsIds.length === 0}
                  >
                    清理无效关联{selectedNewsIds.length > 0 ? `(${selectedNewsIds.length})` : ''}
                  </Button>
                )}

                <Button
                  onClick={handleRefreshList}
                  loading={isRefreshing}
                >
                  刷新
                </Button>
              </Space>
            </div>

            {analysisProgress && analysisProgress.status === 'processing' && (
              <Card className="progress-card" style={{ padding: '12px', marginBottom: '16px' }}>
                <div style={{ marginBottom: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 600 }}>AI分析进行中</span>
                  <span style={{ fontSize: '14px', color: '#4e5969' }}>
                    {analysisProgress?.processed || 0}/{analysisProgress?.total || 0} ({analysisProgress?.percentage || 0}%)
                  </span>
                </div>
                <Progress
                  percent={analysisProgress?.percentage || 0}
                  status="normal"
                  style={{ marginBottom: '8px' }}
                />
                <div style={{ fontSize: '12px', color: '#86909c', display: 'flex', justifyContent: 'space-between' }}>
                  <span>成功: {analysisProgress?.successCount || 0} 失败: {analysisProgress?.errorCount || 0}</span>
                  <Button type="text" size="mini" onClick={cancelAnalysis}>取消</Button>
                </div>
              </Card>
            )}

            {analysisProgress && analysisProgress.status === 'completed' && (
              <Card className="completed-card" style={{ padding: '12px', marginBottom: '16px' }}>
                <span>
                  分析完成。处理了 {analysisProgress.total} 条新闻，成功 {analysisProgress.successCount} 条，失败 {analysisProgress.errorCount} 条
                </span>
              </Card>
            )}

            <RadioGroup
              value={enterpriseFilter}
              onChange={(value) => {
                setEnterpriseFilter(value)
                setCurrentPage(1)
                setSelectedNewsIds([])
                writeQuery({ entity: value, page: 1 })
              }}
              type="button"
              style={{ marginBottom: '16px' }}
            >
              <Radio value="enterprise">企业相关</Radio>
              <Radio value="fund">基金相关主体</Radio>
              <Radio value="sub_fund">子基金</Radio>
              <Radio value="third_party">第三方公众号</Radio>
              <Radio value="all">全部</Radio>
            </RadioGroup>

            <div className="table-container">
              {loading && newsList.length === 0 ? (
                <Skeleton
                  loading={true}
                  animation={true}
                  text={{ rows: 8, width: ['100%'] }}
                />
              ) : (
                <Table
                  columns={columns}
                  data={newsList}
                  loading={loading}
                  pagination={false}
                  rowKey="id"
                  className="list-table"
                  border={{
                    wrapper: true,
                    cell: true
                  }}
                  stripe
                  noDataElement={(
                    <div className="news-empty">
                      <div>
                        {searchTags.length > 0
                          ? `${NEWS_RANGE_LABEL[activeTab] || ''}没有匹配这些关键词的舆情`
                          : `${NEWS_RANGE_LABEL[activeTab] || ''}暂无舆情`}
                      </div>
                      {activeTab !== 'thisWeek' && activeTab !== 'all' ? (
                        <Button type="text" onClick={() => handleTabChange('thisWeek')}>查看本周</Button>
                      ) : null}
                    </div>
                  )}
                  scroll={{
                    x: 'max-content'
                  }}
                />
              )}
            </div>

            {total > 0 && (
              <div className="pagination-wrapper">
                <div className="page-size-selector">
                  <span className="page-size-label">每页显示：</span>
                  <Select
                    value={pageSize}
                    onChange={handlePageSizeChange}
                    style={{ width: 100 }}
                  >
                    <Option value={10}>10</Option>
                    <Option value={20}>20</Option>
                    <Option value={30}>30</Option>
                    <Option value={50}>50</Option>
                    <Option value={100}>100</Option>
                  </Select>
                  <span className="page-size-unit">条</span>
                </div>
                <Pagination
                  current={currentPage}
                  total={Number(total)}
                  pageSize={Number(pageSize)}
                  onChange={(page) => {
                    const nextPage = Number(page)
                    setCurrentPage(nextPage)
                    writeQuery({ page: nextPage })
                  }}
                  showTotal={(totalCount, range) => `共 ${totalCount} 条，显示 ${range[0]}-${range[1]} 条`}
                  showJumper
                  sizeCanChange={false}
                  simple={false}
                />
              </div>
            )}
          </Card>
        </TabPane>

        <TabPane key="accounts" title="公众号管理">
          <AdditionalAccounts />
        </TabPane>

        <TabPane key="recipients" title="收件管理">
          {!isAdmin ? (
            <Tabs
              activeTab={recipientTab}
              onChange={setRecipientTab}
              type="line"
            >
              <TabPane key="recipients" title="收件管理">
                <RecipientManagement />
              </TabPane>
              <TabPane key="records" title="收发记录">
                <UserEmailRecords activeTab="records" />
              </TabPane>
              <TabPane key="logs" title="邮件日志">
                <UserEmailRecords activeTab="logs" />
              </TabPane>
            </Tabs>
          ) : (
            <RecipientManagement />
          )}
        </TabPane>
      </Tabs>

      {/* 分享链接对话框 */}
      <SheetModal
        visible={showShareModal}
        title="公共链接分享"
        onClose={() => {
          setShowShareModal(false)
          loadCurrentShareLink()
        }}
      >
        <div className="enterprise-form enterprise-form--sheet">
          <div className="modal-body enterprise-form-grid">
          {/* 开启/关闭开关 */}
          <div style={{ marginBottom: '24px', paddingBottom: '20px', borderBottom: '1px solid #e0e0e0' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
              <span style={{ fontSize: '16px', fontWeight: 500 }}>分享这份舆情</span>
              <Switch
                checked={shareConfig.enabled}
                onChange={(checked) => {
                  setShareConfig({
                    ...shareConfig,
                    enabled: checked
                  })
                }}
              />
            </div>
            <div style={{ fontSize: '14px', color: '#666', marginTop: '8px' }}>
              开启后，他人可以通过该链接查看这份舆情。
            </div>
          </div>

          {/* 分享链接显示 */}
          {shareLink && (
            <div style={{ marginBottom: '24px', paddingBottom: '20px', borderBottom: '1px solid #e0e0e0' }}>
              <div style={{ fontSize: '14px', fontWeight: 500, marginBottom: '8px' }}>分享链接：</div>
              <Space style={{ width: '100%' }}>
                <Input
                  value={shareLink.shareUrl}
                  readOnly
                  style={{ flex: 1, backgroundColor: '#f5f5f5' }}
                />
                <Button onClick={() => {
                  navigator.clipboard.writeText(shareLink.shareUrl)
                  Message.success('链接已复制到剪贴板')
                }}>
                  复制链接
                </Button>
              </Space>
            </div>
          )}

          {/* 有效期设置 */}
          {shareConfig.enabled && (
            <>
              <div style={{ marginBottom: '20px' }}>
                <Checkbox
                  checked={shareConfig.hasExpiry}
                  onChange={(checked) => {
                    setShareConfig({
                      ...shareConfig,
                      hasExpiry: checked,
                      expiryTime: checked ? shareConfig.expiryTime : ''
                    })
                  }}
                >
                  有效期
                </Checkbox>
                {shareConfig.hasExpiry && (
                  <div style={{ marginTop: '12px' }}>
                    <Input
                      type="datetime-local"
                      value={shareConfig.expiryTime}
                      onChange={(value) => {
                        setShareConfig({
                          ...shareConfig,
                          expiryTime: value
                        })
                      }}
                      style={{ width: '100%' }}
                    />
                  </div>
                )}
              </div>

              {/* 密码保护设置 */}
              <div style={{ marginBottom: '20px' }}>
                <Checkbox
                  checked={shareConfig.hasPassword}
                  onChange={(checked) => {
                    setShareConfig({
                      ...shareConfig,
                      hasPassword: checked,
                      password: checked ? shareConfig.password : ''
                    })
                  }}
                >
                  密码保护
                </Checkbox>
                {shareConfig.hasPassword && (
                  <Space style={{ width: '100%', marginTop: '12px' }}>
                    <Input
                      value={shareConfig.password}
                      onChange={(value) => {
                        setShareConfig({
                          ...shareConfig,
                          password: value
                        })
                      }}
                      placeholder={currentShareLinkId ? "密码已隐藏，点击更新链接将自动生成新密码" : "留空将自动生成密码，或手动输入"}
                      style={{ flex: 1 }}
                      readOnly={!!currentShareLinkId}
                    />
                    {!currentShareLinkId && (
                      <Button
                        onClick={() => {
                          // 生成随机密码
                          const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*'
                          let newPassword = ''
                          for (let i = 0; i < 10; i++) {
                            newPassword += chars.charAt(Math.floor(Math.random() * chars.length))
                          }
                          setShareConfig({
                            ...shareConfig,
                            password: newPassword
                          })
                        }}
                      >
                        重新生成
                      </Button>
                    )}
                  </Space>
                )}
              </div>
            </>
          )}

          {/* 操作按钮 */}
          </div>
          <SheetActions
            onCancel={() => {
              setShowShareModal(false)
              loadCurrentShareLink()
            }}
            submitLabel={shareConfig.enabled ? (currentShareLinkId ? '更新链接' : '创建链接') : ''}
            submitType="button"
            onSubmitClick={handleCreateShareLink}
            submitLoading={shareLoading}
          />
        </div>
      </SheetModal>

      {/* 详情模态框 */}
      <SheetViewer
        visible={showDetailModal}
        title="舆情详情"
        onClose={closeModal}
      >
        {selectedNews && (
          <div className="detail-content">
            <div className="detail-row">
              <label>情绪：</label>
              <span><SentimentTag news={selectedNews} /></span>
            </div>
            <div className="detail-row">
              <label>企业：</label>
              <span>
                {selectedNews.enterprise_abbreviation || '-'}
                {selectedNews.enterprise_full_name ? ` · ${selectedNews.enterprise_full_name}` : ''}
              </span>
            </div>
            <div className="detail-row">
              <label>企业类型：</label>
              <span>{selectedNews.entity_type || '-'}</span>
            </div>
            <div className="detail-row">
              <label>发布时间：</label>
              <span>{formatDate(selectedNews.public_time)}</span>
            </div>
            {selectedNews.created_at ? (
              <div className="detail-row">
                <label>创建时间：</label>
                <span>{formatDate(selectedNews.created_at)}</span>
              </div>
            ) : null}
            <div className="detail-row">
              <label>标题：</label>
              <span>{selectedNews.title || '-'}</span>
            </div>
            <div className="detail-row">
              <label>摘要：</label>
              <span>{String(selectedNews.news_abstract || selectedNews.summary || '').trim() || '-'}</span>
            </div>
            <div className="detail-row">
              <label>基金相关主体：</label>
              <span>{selectedNews.fund || '-'}</span>
            </div>
            <div className="detail-row">
              <label>关联子基金：</label>
              <span>{selectedNews.sub_fund || '-'}</span>
            </div>
            <div className="detail-row">
              <label>公众号：</label>
              <span>{selectedNews.account_name || '-'}</span>
            </div>
            <div className="detail-row">
              <label>微信账号：</label>
              <span>{selectedNews.wechat_account || '-'}</span>
            </div>
            <div className="detail-row">
              <label>原文：</label>
              <span>
                {hasArticleUrl(selectedNews.source_url) ? (
                  <a href={safeHttpUrl(selectedNews.source_url)} target="_blank" rel="noopener noreferrer">
                    查看原文
                  </a>
                ) : '-'}
              </span>
            </div>
            {selectedNews.keywords && selectedNews.keywords.length > 0 && (
              <div className="detail-row">
                <label>关键词：</label>
                <Space wrap>
                  {selectedNews.keywords.map((keyword, idx) => (
                    <Tag key={idx}>{keyword}</Tag>
                  ))}
                </Space>
              </div>
            )}
            {selectedNews.content ? (
              <div className="detail-row">
                <label>正文：</label>
                <div dangerouslySetInnerHTML={{ __html: sanitizeNewsHtml(selectedNews.content) }} />
              </div>
            ) : null}
            {isAdmin ? (
              <div className="detail-row">
                <label>操作：</label>
                <Button status="danger" onClick={() => handleDelete(selectedNews.id)}>删除</Button>
              </div>
            ) : null}
          </div>
        )}
      </SheetViewer>

      <SheetViewer
        visible={showContentModal}
        title="文章正文"
        onClose={closeModal}
      >
        {selectedNews && (
          <div>
            <div style={{ marginBottom: '16px' }}>
              <h3>{selectedNews.title}</h3>
              <p style={{ color: '#86909c', fontSize: '14px' }}>
                {selectedNews.account_name} · {formatDate(selectedNews.public_time)}
              </p>
            </div>
            <Divider />
            <div>
              {selectedNews.content ? (
                <div dangerouslySetInnerHTML={{ __html: sanitizeNewsHtml(selectedNews.content) }} />
              ) : (
                <p>暂无正文内容</p>
              )}
            </div>
          </div>
        )}
      </SheetViewer>

      {/* 导出选择模态框 */}
      <SheetViewer
        visible={showExportModal}
        title="选择导出范围"
        onClose={() => setShowExportModal(false)}
      >
        <div className="export-options">
          <Space direction="vertical" size="large" style={{ width: '100%' }}>
            <Button
              type="outline"
              long
              onClick={() => handleExport('today')}
              loading={exportLoading}
            >
              <div style={{ textAlign: 'left' }}>
                <div style={{ fontWeight: 600, marginBottom: '4px' }}>今日舆情</div>
                <div style={{ fontSize: '12px', color: '#86909c' }}>导出今天发布的舆情信息</div>
              </div>
            </Button>
            <Button
              type="outline"
              long
              onClick={() => handleExport('thisWeek')}
              loading={exportLoading}
            >
              <div style={{ textAlign: 'left' }}>
                <div style={{ fontWeight: 600, marginBottom: '4px' }}>本周舆情</div>
                <div style={{ fontSize: '12px', color: '#86909c' }}>导出本周一至今的舆情信息</div>
              </div>
            </Button>
            <Button
              type="outline"
              long
              onClick={() => handleExport('thisMonth')}
              loading={exportLoading}
            >
              <div style={{ textAlign: 'left' }}>
                <div style={{ fontWeight: 600, marginBottom: '4px' }}>本月舆情</div>
                <div style={{ fontSize: '12px', color: '#86909c' }}>导出本月1日至今的舆情信息</div>
              </div>
            </Button>
            <Button
              type="outline"
              long
              onClick={() => handleExport('lastMonth')}
              loading={exportLoading}
            >
              <div style={{ textAlign: 'left' }}>
                <div style={{ fontWeight: 600, marginBottom: '4px' }}>上月舆情</div>
                <div style={{ fontSize: '12px', color: '#86909c' }}>导出上个月的舆情信息</div>
              </div>
            </Button>
            <Button
              type="outline"
              long
              onClick={() => handleExport('all')}
              loading={exportLoading}
            >
              <div style={{ textAlign: 'left' }}>
                <div style={{ fontWeight: 600, marginBottom: '4px' }}>全部舆情</div>
                <div style={{ fontSize: '12px', color: '#86909c' }}>导出所有舆情信息</div>
              </div>
            </Button>
          </Space>
        </div>
      </SheetViewer>
    </div>
  )
}

export default NewsInfo

