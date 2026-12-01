import { TabBar } from 'antd-mobile'
import { AppOutline, UserOutline } from 'antd-mobile-icons'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'

export default function AppShell() {
  const navigate = useNavigate()
  const location = useLocation()

  // 底栏仅首页 / 我的；其它业务页不从底栏进入，点「首页」回到 /
  const tabs = [
    { key: '/', title: '首页', icon: <AppOutline /> },
    { key: '/me', title: '我的', icon: <UserOutline /> }
  ]
  const active =
    location.pathname === '/'
      ? '/'
      : location.pathname.startsWith('/me')
        ? '/me'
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
