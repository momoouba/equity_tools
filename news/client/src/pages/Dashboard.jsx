import React, { useEffect, useState, useRef } from 'react'
import { useNavigate, Routes, Route, useLocation, Navigate } from 'react-router-dom'
import { Layout, Button, Spin, Message } from '@arco-design/web-react'
import { IconCommon, IconApps, IconSettings, IconFolder, IconBulb, IconMindMapping, IconSafe } from '@arco-design/web-react/icon'
import axios from '../utils/axios'
import { clearUser, getUser, updateStoredUser, isAppEnabled } from '../utils/auth'
import { redirectToH5IfMobile } from '../utils/mobileH5Redirect'
import EnterpriseManagement from './EnterpriseManagement'
import CompanyManagement from './CompanyManagement'
import SystemConfig from './SystemConfig'
import NewsInfo from './NewsInfo'
import EmailManagement from './EmailManagement'
import UserManagement from './UserManagement'
import ScheduledTaskManagement from './ScheduledTaskManagement'
import PerformanceDashboardPage from './performance/PerformanceDashboardPage'
import PerformanceSettingsPage from './performance/PerformanceSettingsPage'
import ListingProjectProgressPage from './listing/ListingProjectProgressPage'
import ListingIpoProjectPage from './listing/ListingIpoProjectPage'
import ListingIpoProgressPage from './listing/ListingIpoProgressPage'
import ListingNewSharePage from './listing/ListingNewSharePage'
import ProjectSourcingPage from './project-sourcing/ProjectSourcingPage'
import CompetitorAnalysisPostPage from './competitor-analysis/CompetitorAnalysisPostPage'
import ProjectSourcingIpoProjectsPage from './competitor-analysis/ProjectSourcingIpoProjectsPage'
import ProjectSourcingPreInvestmentPage from './competitor-analysis/ProjectSourcingPreInvestmentPage'
import ValuationHubPage from './valuation/ValuationHubPage'
import ValuationWorkbenchPage from './valuation/ValuationWorkbenchPage'
import ValuationDbConfigPage from './valuation/ValuationDbConfigPage'
import FinancingEventsPage from './project-sourcing/FinancingEventsPage'
import TrackConfigPage from './project-sourcing/TrackConfigPage'
import UserProfileModal from '../components/UserProfileModal'
import './Dashboard.css'

const { Header, Content } = Layout

/** 竞品分析子菜单 key → 实际路由段（须与 Route path 一致，不能用连字符拼成单段） */
const COMPETITOR_MENU_ROUTES = {
  'competitor-analysis-ipo-projects': 'competitor-analysis/ipo-projects',
  'competitor-analysis-analysis': 'competitor-analysis/analysis',
  'competitor-analysis-pre-investment': 'competitor-analysis/pre-investment',
}

const VALUATION_MENU_ROUTES = {
  valuation: 'valuation',
  'valuation-system-db': 'valuation/system-db',
}

function Dashboard() {
  const [user, setUser] = useState(null)
  const [selectedKeys, setSelectedKeys] = useState(['enterprises'])
  const [isAdmin, setIsAdmin] = useState(false)
  const [hasNewsPermission, setHasNewsPermission] = useState(false)
  const [hasPerformancePermission, setHasPerformancePermission] = useState(false)
  const [hasListingPermission, setHasListingPermission] = useState(false)
  const [hasProjectSourcingPermission, setHasProjectSourcingPermission] = useState(false)
  const [hasCompetitorAnalysisPermission, setHasCompetitorAnalysisPermission] = useState(false)
  const [hasProjectValuationPermission, setHasProjectValuationPermission] = useState(false)
  const [systemConfig, setSystemConfig] = useState({
    system_name: '',
    logo: ''
  })
  const [showUserProfileModal, setShowUserProfileModal] = useState(false)
  const mustChangePassword = Number(user?.must_change_password) === 1 || user?.must_change_password === true
  const [activeAppKey, setActiveAppKey] = useState('news-app')
  const [openAppKey, setOpenAppKey] = useState(null)
  const [loading, setLoading] = useState(true)
  const navigate = useNavigate()
  const location = useLocation()
  const headerRef = useRef(null)

  const applyUserInfo = (userInfo) => {
    setUser(userInfo)
    const isAdminUser = userInfo.role === 'admin'
    setIsAdmin(isAdminUser)

    const appPermissions = userInfo.app_permissions || []
    
    // 新闻舆情权限：只要存在 app_permissions 中 app_name='新闻舆情' 的记录即可
    const hasNewsPerm = appPermissions.some(
      perm => perm.app_name === '新闻舆情'
    )
    
    // 业绩看板权限：必须有会员等级。兼容标准名「业绩看板」和历史名「业绩看板应用」
    const hasPerfPerm = appPermissions.some(
      perm => (perm.app_name === '业绩看板' || perm.app_name === '业绩看板应用') && perm.membership_level_id
    )

    const hasListingPerm = appPermissions.some(
      (perm) => perm.app_name === '上市进展' && perm.membership_level_id
    )

    const hasPsPerm = appPermissions.some(
      (perm) => perm.app_name === '项目挖掘' && perm.membership_level_id
    )
    const hasCaPerm = appPermissions.some(
      (perm) => perm.app_name === '竞品分析' && perm.membership_level_id
    )
    const hasValPerm = appPermissions.some(
      (perm) => perm.app_name === '项目估值' && perm.membership_level_id
    )

    const newsEnabled = (hasNewsPerm || isAdminUser) && isAppEnabled('news', userInfo)
    const perfEnabled = (hasPerfPerm || isAdminUser) && isAppEnabled('performance', userInfo)
    const listingEnabled = (hasListingPerm || isAdminUser) && isAppEnabled('listing', userInfo)
    const projectSourcingEnabled = (hasPsPerm || isAdminUser) && isAppEnabled('projectSourcing', userInfo)
    const competitorAnalysisEnabled = (hasCaPerm || isAdminUser) && isAppEnabled('competitor', userInfo)
    const projectValuationEnabled = (hasValPerm || isAdminUser) && isAppEnabled('valuation', userInfo)
    setHasNewsPermission(newsEnabled)
    setHasPerformancePermission(perfEnabled)
    setHasListingPermission(listingEnabled)
    setHasProjectSourcingPermission(projectSourcingEnabled)
    setHasCompetitorAnalysisPermission(competitorAnalysisEnabled)
    setHasProjectValuationPermission(projectValuationEnabled)

    // 优先保持与当前路由一致，避免刷新用户信息后顶栏高亮跳回新闻舆情
    const p = location.pathname
    if (p.includes('valuation')) {
      setActiveAppKey('valuation-app')
    } else if (p.includes('competitor-analysis')) {
      setActiveAppKey('competitor-analysis-app')
    } else if (p.includes('project-sourcing')) {
      setActiveAppKey('project-sourcing-app')
    } else if (
      p.includes('listing-project-progress') ||
      p.includes('listing-ipo-project') ||
      p.includes('listing-ipo-progress') ||
      p.includes('listing-new-share')
    ) {
      setActiveAppKey('listing-app')
    } else if (p.includes('performance-settings') || p.includes('performance')) {
      setActiveAppKey('performance-app')
    } else if (
      p.includes('users') ||
      p.includes('system') ||
      p.includes('companies') ||
      p.includes('email') ||
      p.includes('scheduled-tasks')
    ) {
      setActiveAppKey('admin')
    } else if (projectSourcingEnabled) {
      setActiveAppKey('project-sourcing-app')
    } else if (competitorAnalysisEnabled) {
      setActiveAppKey('competitor-analysis-app')
    } else if (projectValuationEnabled) {
      setActiveAppKey('valuation-app')
    } else if (newsEnabled) {
      setActiveAppKey('news-app')
    } else if (listingEnabled) {
      setActiveAppKey('listing-app')
    } else if (perfEnabled) {
      setActiveAppKey('performance-app')
    } else if (isAdminUser) {
      setActiveAppKey('admin')
    }
  }

  useEffect(() => {
    const onSwitches = () => {
      refreshCurrentUser()
    }
    window.addEventListener('systemAppSwitchesUpdated', onSwitches)
    return () => window.removeEventListener('systemAppSwitchesUpdated', onSwitches)
  }, [])

  // 刷新当前用户信息（从后端获取最新 app_permissions）
  const refreshCurrentUser = async () => {
    try {
      const res = await axios.get('/api/auth/me')
      if (res.data?.success && res.data.user) {
        const freshUser = res.data.user
        applyUserInfo(freshUser)
        updateStoredUser(freshUser)
      }
    } catch (error) {
      console.error('刷新当前用户信息失败:', error)
    }
  }

  useEffect(() => {
    if (mustChangePassword) setShowUserProfileModal(true)
  }, [mustChangePassword])

  useEffect(() => {
    // 手机访问 Dashboard 同址跳 H5（?pc=1 可留在电脑版）
    if (redirectToH5IfMobile()) return
    const userInfo = getUser()
    if (!userInfo) {
      navigate('/login')
      return
    }
    applyUserInfo(userInfo)

    // 后台再刷新一次，拿到最新会员配置
    refreshCurrentUser()
    fetchSystemConfig()
    setLoading(false)
  }, [navigate])

  useEffect(() => {
    const p = location.pathname
    if (p.includes('/valuation')) {
      if (p.includes('system-db')) {
        setSelectedKeys(['valuation-system-db'])
      } else {
        setSelectedKeys(['valuation'])
      }
      setActiveAppKey('valuation-app')
    } else if (p.includes('competitor-analysis/')) {
      if (p.includes('invested-enterprises')) {
        // 旧「被投企业」路由已并入「投后-竞品分析」标签页
        setSelectedKeys(['competitor-analysis-analysis'])
        setActiveAppKey('competitor-analysis-app')
      } else if (p.includes('ipo-projects')) {
        setSelectedKeys(['competitor-analysis-ipo-projects'])
        setActiveAppKey('competitor-analysis-app')
      } else if (p.includes('competitor-analysis/analysis')) {
        setSelectedKeys(['competitor-analysis-analysis'])
        setActiveAppKey('competitor-analysis-app')
      } else if (p.includes('pre-investment')) {
        setSelectedKeys(['competitor-analysis-pre-investment'])
        setActiveAppKey('competitor-analysis-app')
      }
    } else if (p.includes('enterprises')) {
      setSelectedKeys(['enterprises'])
      setActiveAppKey('news-app')
    } else if (p.includes('news')) {
      setSelectedKeys(['news'])
      setActiveAppKey('news-app')
    } else if (location.pathname.includes('system-db')) {
      setSelectedKeys(['system-db'])
    } else if (location.pathname.includes('system')) {
      setSelectedKeys(['system'])
      // system 在不同 APP 下都可见，这里不切换 activeAppKey
    } else if (location.pathname.includes('performance-settings')) {
      setSelectedKeys(['performance-settings'])
      setActiveAppKey('performance-app')
    } else if (location.pathname.includes('performance')) {
      setSelectedKeys(['performance'])
      setActiveAppKey('performance-app')
    } else if (location.pathname.includes('listing-project-progress')) {
      setSelectedKeys(['listing-project-progress'])
      setActiveAppKey('listing-app')
    } else if (location.pathname.includes('listing-ipo-project')) {
      setSelectedKeys(['listing-ipo-project'])
      setActiveAppKey('listing-app')
    } else if (location.pathname.includes('listing-ipo-progress')) {
      setSelectedKeys(['listing-ipo-progress'])
      setActiveAppKey('listing-app')
    } else if (location.pathname.includes('listing-new-share')) {
      setSelectedKeys(['listing-new-share'])
      setActiveAppKey('listing-app')
    } else if (p.includes('project-sourcing-financing-events')) {
      setSelectedKeys(['project-sourcing-financing-events'])
      setActiveAppKey('project-sourcing-app')
    } else if (location.pathname.includes('project-sourcing-track-config')) {
      setSelectedKeys(['project-sourcing-track-config'])
      setActiveAppKey('project-sourcing-app')
    } else if (location.pathname.includes('project-sourcing')) {
      setSelectedKeys(['project-sourcing'])
      setActiveAppKey('project-sourcing-app')
    } else if (location.pathname.includes('companies')) {
      setSelectedKeys(['companies'])
      setActiveAppKey('admin')
    } else if (location.pathname.includes('email')) {
      setSelectedKeys(['email'])
      setActiveAppKey('admin')
    } else if (location.pathname.includes('users')) {
      setSelectedKeys(['users'])
      setActiveAppKey('admin')
    } else if (location.pathname.includes('scheduled-tasks')) {
      setSelectedKeys(['scheduled-tasks'])
      setActiveAppKey('admin')
    }
  }, [location])

  // 点击页面其他区域时收起下拉
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (headerRef.current && !headerRef.current.contains(e.target)) {
        setOpenAppKey(null)
      }
    }
    document.addEventListener('click', handleClickOutside)
    return () => {
      document.removeEventListener('click', handleClickOutside)
    }
  }, [])

  const fetchSystemConfig = async () => {
    try {
      const response = await axios.get('/api/system/basic-config', {
        params: { _t: Date.now() }
      })
      if (response.data.success) {
        setSystemConfig(response.data.data || { system_name: '', logo: '' })
      }
    } catch (error) {
      console.error('获取系统配置失败:', error)
    }
  }

  useEffect(() => {
    const handleConfigUpdate = (event) => {
      const updatedConfig = event?.detail
      if (updatedConfig && typeof updatedConfig === 'object') {
        setSystemConfig(prev => ({
          ...prev,
          ...updatedConfig
        }))
      } else {
        fetchSystemConfig()
      }
    }
    window.addEventListener('systemConfigUpdated', handleConfigUpdate)
    return () => {
      window.removeEventListener('systemConfigUpdated', handleConfigUpdate)
    }
  }, [])

  const handleLogout = async () => {
    try {
      await axios.post('/api/auth/logout')
    } catch {
      /* 本地会话仍会清掉 */
    }
    clearUser()
    Message.success('已退出登录')
    navigate('/login')
  }

  const handleUpdateUser = (updatedUser) => {
    setUser(updatedUser)
    updateStoredUser(updatedUser)
  }

  const handleMenuClick = (key) => {
    setSelectedKeys([key])
    if (key === 'system-db') {
      navigate('/dashboard/system-db')
    } else if (VALUATION_MENU_ROUTES[key]) {
      navigate(`/dashboard/${VALUATION_MENU_ROUTES[key]}`)
    } else if (COMPETITOR_MENU_ROUTES[key]) {
      navigate(`/dashboard/${COMPETITOR_MENU_ROUTES[key]}`)
    } else {
      navigate(`/dashboard/${key}`)
    }
  }

  if (loading || !user) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh' }}>
        <Spin size="large" />
      </div>
    )
  }

  const menuGroups = [
    {
      key: 'project-sourcing-app',
      title: '项目挖掘',
      icon: <IconBulb />,
      visible: hasProjectSourcingPermission,
      children: [
        { key: 'project-sourcing', title: '融资与市场概览' },
        { key: 'project-sourcing-financing-events', title: '融资事件列表' },
        { key: 'project-sourcing-track-config', title: '赛道配置' },
        { key: 'system-db', title: '数据库连接配置' }
      ]
    },
    {
      key: 'competitor-analysis-app',
      title: '竞品分析',
      icon: <IconMindMapping />,
      visible: hasCompetitorAnalysisPermission,
      children: [
        { key: 'competitor-analysis-pre-investment', title: '投前-竞品分析' },
        { key: 'competitor-analysis-analysis', title: '投后-竞品分析' },
        { key: 'competitor-analysis-ipo-projects', title: '底层项目' },
        { key: 'system-db', title: '数据库连接配置' }
      ]
    },
    {
      key: 'valuation-app',
      title: '项目估值',
      icon: <IconSafe />,
      visible: hasProjectValuationPermission,
      children: [
        { key: 'valuation', title: '项目估值' },
        { key: 'valuation-system-db', title: '数据库连接配置' }
      ]
    },
    {
      key: 'news-app',
      title: '新闻舆情',
      icon: <IconCommon />,
      visible: hasNewsPermission,
      children: [
        { key: 'news',        title: '舆情信息' },
        { key: 'enterprises', title: '舆情监控对象' },
        { key: 'system-db',   title: '数据库连接配置' }
      ]
    },
    {
      key: 'listing-app',
      title: '上市进展',
      icon: <IconFolder />,
      visible: hasListingPermission,
      children: [
        { key: 'listing-project-progress', title: '底层项目上市进展' },
        { key: 'listing-ipo-project', title: '底层项目表' },
        { key: 'listing-ipo-progress', title: '上市信息表' },
        { key: 'listing-new-share', title: '打新日历' },
        { key: 'system-db', title: '数据库连接配置' }
      ]
    },
    {
      key: 'performance-app',
      title: '业绩看板',
      icon: <IconApps />,
      visible: hasPerformancePermission,
      children: [
        { key: 'performance',          title: '业绩看板' },
        { key: 'performance-settings', title: '业绩看板设置' },
        { key: 'system-db',            title: '数据库连接配置' }
      ]
    },
    {
      key: 'admin',
      title: '管理员设置',
      icon: <IconSettings />,
      visible: isAdmin,
      children: [
        { key: 'users',          title: '用户管理' },
        { key: 'system',         title: '系统配置' },
        { key: 'companies',      title: '企业列表' },
        { key: 'email',          title: '邮件收发' },
        { key: 'scheduled-tasks', title: '定时任务' }
      ]
    }
  ].filter(group => group.visible)

  return (
    <Layout className="dashboard-layout">
      <Header className="dashboard-header" ref={headerRef}>
        <div className="header-main">
          <div className="header-left">
            {systemConfig.logo && (
              <img 
                src={`/api/uploads/${systemConfig.logo}`} 
                alt="Logo" 
                className="header-logo"
              />
            )}
            <h1 className="header-title">{systemConfig.system_name || '股权投资小工具锦集'}</h1>
            <div className="app-nav">
              <div className="app-trigger-row">
                {menuGroups.map(group => {
                  const isActive = group.key === activeAppKey
                  return (
                    <div
                      key={group.key}
                      className={`app-trigger${isActive ? ' active' : ''}`}
                      onMouseEnter={() => setOpenAppKey(group.key)}
                      onMouseLeave={() => setOpenAppKey(null)}
                      onClick={(e) => {
                        e.stopPropagation()
                        const nextOpen = openAppKey === group.key ? null : group.key
                        setOpenAppKey(nextOpen)
                        setActiveAppKey(group.key)
                      }}
                    >
                      <span className="app-trigger-icon">{group.icon}</span>
                      <span className="app-trigger-text">{group.title}</span>
                      {openAppKey === group.key && (
                        <div className="app-dropdown">
                          {group.children.map(item => (
                            <button
                              key={item.key}
                              className={
                                'app-dropdown-item' +
                                (selectedKeys[0] === item.key ? ' selected' : '')
                              }
                              onClick={(e) => {
                                e.stopPropagation()
                                setSelectedKeys([item.key])
                                setActiveAppKey(group.key)
                                handleMenuClick(item.key)
                                setOpenAppKey(null)
                              }}
                            >
                              <span className="app-dropdown-item-title">
                                {item.title}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
          <div className="header-right">
            <span className="welcome-text">
              欢迎，<span 
                className="user-account-link" 
                onClick={() => setShowUserProfileModal(true)}
              >
                {user.account}
              </span>
            </span>
            <Button 
              type="primary" 
              status="danger" 
              size="small"
              onClick={handleLogout}
            >
              退出登录
            </Button>
          </div>
        </div>
      </Header>
      <Layout>
        <Content className="dashboard-content">
          <Routes>
            <Route path="/enterprises" element={
              hasNewsPermission ? <EnterpriseManagement viewportBoundTable /> : <div>您没有访问权限</div>
            } />
            <Route path="/news" element={
              hasNewsPermission ? <NewsInfo /> : <div>您没有访问权限</div>
            } />
            <Route path="/companies" element={
              isAdmin ? <CompanyManagement /> : <div>您没有访问权限</div>
            } />
            <Route path="/email" element={
              isAdmin ? <EmailManagement /> : <div>您没有访问权限</div>
            } />
            <Route path="/users" element={<UserManagement />} />
            <Route path="/scheduled-tasks" element={<ScheduledTaskManagement />} />
            <Route path="/system" element={<SystemConfig isAdmin={isAdmin} />} />
            <Route
              path="/system-db"
              element={
                <SystemConfig
                  isAdmin={false}
                />
              }
            />
            <Route
              path="/performance"
              element={
                hasPerformancePermission
                  ? <PerformanceDashboardPage />
                  : <div>您没有访问权限</div>
              }
            />
            <Route
              path="/performance-settings"
              element={
                hasPerformancePermission
                  ? <PerformanceSettingsPage />
                  : <div>您没有访问权限</div>
              }
            />
            <Route
              path="/listing-project-progress"
              element={
                hasListingPermission
                  ? <ListingProjectProgressPage />
                  : <div>您没有访问权限</div>
              }
            />
            <Route
              path="/listing-ipo-project"
              element={
                hasListingPermission
                  ? <ListingIpoProjectPage />
                  : <div>您没有访问权限</div>
              }
            />
            <Route
              path="/listing-ipo-progress"
              element={
                hasListingPermission
                  ? <ListingIpoProgressPage />
                  : <div>您没有访问权限</div>
              }
            />
            <Route
              path="/listing-new-share"
              element={
                hasListingPermission
                  ? <ListingNewSharePage />
                  : <div>您没有访问权限</div>
              }
            />
            <Route
              path="/competitor-analysis/ipo-projects"
              element={
                hasCompetitorAnalysisPermission
                  ? <ProjectSourcingIpoProjectsPage />
                  : <div>您没有访问权限</div>
              }
            />
            <Route
              path="/competitor-analysis/analysis"
              element={
                hasCompetitorAnalysisPermission
                  ? <CompetitorAnalysisPostPage />
                  : <div>您没有访问权限</div>
              }
            />
            <Route path="/competitor-analysis/invested-enterprises" element={<Navigate to="/dashboard/competitor-analysis/analysis" replace />} />
            <Route
              path="/competitor-analysis/pre-investment"
              element={
                hasCompetitorAnalysisPermission
                  ? <ProjectSourcingPreInvestmentPage />
                  : <div>您没有访问权限</div>
              }
            />
            <Route
              path="/valuation"
              element={
                hasProjectValuationPermission
                  ? <ValuationHubPage />
                  : <div>您没有访问权限</div>
              }
            />
            <Route path="/valuation/pre-projects" element={<Navigate to="/dashboard/valuation?tab=pre" replace />} />
            <Route path="/valuation/post-cases" element={<Navigate to="/dashboard/valuation?tab=post" replace />} />
            <Route path="/valuation/invested-enterprises" element={<Navigate to="/dashboard/valuation?tab=invested" replace />} />
            <Route
              path="/valuation/workbench/:caseId"
              element={
                hasProjectValuationPermission
                  ? <ValuationWorkbenchPage />
                  : <div>您没有访问权限</div>
              }
            />
            <Route
              path="/valuation/system-db"
              element={
                hasProjectValuationPermission
                  ? <ValuationDbConfigPage />
                  : <div>您没有访问权限</div>
              }
            />
            <Route path="/competitor-analysis-invested-enterprises" element={<Navigate to="/dashboard/competitor-analysis/analysis" replace />} />
            <Route path="/competitor-analysis-ipo-projects" element={<Navigate to="competitor-analysis/ipo-projects" replace />} />
            <Route path="/competitor-analysis-analysis" element={<Navigate to="competitor-analysis/analysis" replace />} />
            <Route path="/competitor-analysis-pre-investment" element={<Navigate to="competitor-analysis/pre-investment" replace />} />
            <Route path="/project-sourcing-invested-enterprises" element={<Navigate to="/dashboard/competitor-analysis/analysis" replace />} />
            <Route path="/project-sourcing-ipo-projects" element={<Navigate to="/dashboard/competitor-analysis/ipo-projects" replace />} />
            <Route path="/project-sourcing-competitor-analysis" element={<Navigate to="/dashboard/competitor-analysis/analysis" replace />} />
            <Route path="/project-sourcing-pre-investment" element={<Navigate to="/dashboard/competitor-analysis/pre-investment" replace />} />
            <Route
              path="/project-sourcing-financing-events"
              element={
                hasProjectSourcingPermission
                  ? <FinancingEventsPage />
                  : <div>您没有访问权限</div>
              }
            />
            <Route
              path="/project-sourcing-track-config"
              element={
                hasProjectSourcingPermission
                  ? <TrackConfigPage />
                  : <div>您没有访问权限</div>
              }
            />
            <Route
              path="/project-sourcing"
              element={
                hasProjectSourcingPermission
                  ? <ProjectSourcingPage />
                  : <div>您没有访问权限</div>
              }
            />
            <Route path="/" element={
              hasNewsPermission ? <EnterpriseManagement viewportBoundTable />
                : hasListingPermission ? <Navigate to="/dashboard/listing-project-progress" replace />
                : hasProjectSourcingPermission ? <Navigate to="/dashboard/project-sourcing" replace />
                : hasCompetitorAnalysisPermission ? <Navigate to="/dashboard/competitor-analysis/analysis" replace />
                : hasProjectValuationPermission ? <Navigate to="/dashboard/valuation" replace />
                : hasPerformancePermission ? <Navigate to="/dashboard/performance" replace />
                : isAdmin ? <Navigate to="/dashboard/system" replace />
                : <div>您没有访问权限</div>
            } />
          </Routes>
        </Content>
      </Layout>

      <UserProfileModal
        isOpen={showUserProfileModal || mustChangePassword}
        forcePasswordChange={mustChangePassword}
        onClose={() => {
          if (!mustChangePassword) setShowUserProfileModal(false)
        }}
        onUpdateUser={handleUpdateUser}
      />
    </Layout>
  )
}

export default Dashboard

