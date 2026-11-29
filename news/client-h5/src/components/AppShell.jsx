import { TabBar } from 'antd-mobile'
import { AppOutline, FileOutline, UserOutline } from 'antd-mobile-icons'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { getUser, hasNewsPermission } from '../utils/auth'

export default function AppShell() {
  const navigate = useNavigate()
  const location = useLocation()

  // 只有首页、舆情、我的会高亮。其它页面不高亮「首页」，再点底栏「首页」会回到 /
  const canNews = hasNewsPermission(getUser())
  const tabs = [
    { key: '/', title: '首页', icon: <AppOutline /> },
    ...(canNews ? [{ key: '/news', title: '舆情', icon: <FileOutline /> }] : []),
    { key: '/me', title: '我的', icon: <UserOutline /> }
  ]
  const active =
    location.pathname === '/'
      ? '/'
      : location.pathname.startsWith('/me')
        ? '/me'
        : location.pathname.startsWith('/news')
          ? '/news'
          : null

  return (
    <div className="h5-page">
      <Outlet />
      <TabBar
        activeKey={active}
        onChange={(key) => {
          if (key === '/') {
            navigate('/', { replace: true })
            return
          }
          navigate(key)
        }}
        style={{
          position: 'fixed',
          bottom: 0,
          left: 0,
          right: 0,
          borderTop: '1px solid #eee',
          background: '#fff',
          paddingBottom: 'var(--h5-safe-bottom)'
        }}
      >
        {tabs.map((t) => (
          <TabBar.Item key={t.key} icon={t.icon} title={t.title} />
        ))}
      </TabBar>
    </div>
  )
}
