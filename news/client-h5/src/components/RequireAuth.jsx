import { Navigate, useLocation } from 'react-router-dom'
import { getUser, isLoggedIn } from '../utils/auth'

export default function RequireAuth({ children }) {
  const location = useLocation()
  if (!isLoggedIn()) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />
  }
  const user = getUser()
  if (Number(user?.must_change_password) === 1 || user?.must_change_password === true) {
    return (
      <div className="h5-login h5-page--no-tab">
        <h1 className="h5-login__title">请先修改密码</h1>
        <p className="h5-login__sub">当前账号仍在使用初始口令。请到电脑端登录并修改密码后再使用手机端。</p>
      </div>
    )
  }
  return children
}
