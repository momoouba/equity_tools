import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Checkbox, Form, Input, Toast } from 'antd-mobile'
import axios from '../utils/axios'
import { isLoggedIn, setUserSession } from '../utils/auth'

export default function Login() {
  const navigate = useNavigate()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [rememberMe, setRememberMe] = useState(false)
  const [step, setStep] = useState('password')
  const [loginTicket, setLoginTicket] = useState('')
  const [phoneMask, setPhoneMask] = useState('')
  const [resendLeft, setResendLeft] = useState(0)

  useEffect(() => {
    if (isLoggedIn()) navigate('/', { replace: true })
  }, [navigate])

  useEffect(() => {
    if (resendLeft <= 0) return undefined
    const timer = setTimeout(() => setResendLeft((n) => n - 1), 1000)
    return () => clearTimeout(timer)
  }, [resendLeft])

  const onFinish = async (values) => {
    setLoading(true)
    setError('')
    try {
      if (step === 'sms') {
        const res = await axios.post('/api/auth/login/verify', {
          loginTicket,
          code: values.code,
          rememberMe,
        })
        if (res.data?.success) {
          setUserSession({
            ...res.data.user,
            sessionToken: res.data.sessionToken,
          }, rememberMe)
          Toast.show({ content: '登录成功', position: 'bottom' })
          navigate('/', { replace: true })
        } else {
          setError(res.data?.message || '登录失败')
        }
        return
      }
      const res = await axios.post('/api/auth/login', {
        account: values.account,
        password: values.password,
        rememberMe,
      })
      if (res.data?.success && res.data.sessionToken) {
        setUserSession({
          ...res.data.user,
          sessionToken: res.data.sessionToken,
        }, rememberMe)
        Toast.show({ content: res.data.message || '登录成功', position: 'bottom' })
        navigate('/', { replace: true })
        return
      }
      if (res.data?.success && res.data.needSms) {
        setLoginTicket(res.data.loginTicket)
        setPhoneMask(res.data.phoneMask || '')
        setResendLeft(Number(res.data.resendAfter) || 60)
        setStep('sms')
      } else {
        setError(res.data?.message || '登录失败')
      }
    } catch (err) {
      const status = err.response?.status
      let message = err.response?.data?.message || '登录失败，请重试'
      if (status === 401) message = '密码输入错误，请重试'
      if (status === 403) message = err.response?.data?.message || '账号已被禁用'
      setError(message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="h5-login h5-page--no-tab">
      <h1 className="h5-login__title">舆情查看</h1>
      <p className="h5-login__sub">手机端只读 · 与电脑同一账号</p>
      {error ? <div className="h5-login__error">{error}</div> : null}
      <Form
        layout="vertical"
        onFinish={onFinish}
        footer={
          <Button block type="submit" color="primary" loading={loading} size="large">
            {step === 'sms' ? '确认登录' : '登录'}
          </Button>
        }
      >
        {step === 'password' ? (
          <>
            <Form.Item name="account" label="账号" rules={[{ required: true, message: '请输入账号' }]}>
              <Input clearable placeholder="账号" />
            </Form.Item>
            <Form.Item name="password" label="密码" rules={[{ required: true, message: '请输入密码' }]}>
              <Input clearable type="password" placeholder="密码" />
            </Form.Item>
          </>
        ) : (
          <>
            <div className="h5-login__sub">验证码已发送至 {phoneMask}</div>
            <Form.Item name="code" label="验证码" rules={[{ required: true, message: '请输入验证码' }]}>
              <Input clearable placeholder="6位数字验证码" maxLength={6} />
            </Form.Item>
          </>
        )}
      </Form>
      <div style={{ marginTop: 12 }}>
        <Checkbox checked={rememberMe} onChange={setRememberMe} disabled={step === 'sms'}>
          记住我 30 天（使用中自动顺延）
        </Checkbox>
      </div>
      {step === 'sms' ? (
        <div style={{ marginTop: 12, display: 'flex', gap: 12 }}>
          <Button
            fill="none"
            disabled={loading}
            onClick={() => {
              setStep('password')
              setError('')
              setLoginTicket('')
            }}
          >
            返回
          </Button>
          <Button
            fill="none"
            disabled={loading || resendLeft > 0}
            onClick={async () => {
              setError('')
              try {
                const res = await axios.post('/api/auth/login/sms', { loginTicket })
                setResendLeft(Number(res.data?.resendAfter) || 60)
                if (res.data?.phoneMask) setPhoneMask(res.data.phoneMask)
                Toast.show({ content: '验证码已重新发送', position: 'bottom' })
              } catch (err) {
                setError(err.response?.data?.message || '验证码发送失败')
              }
            }}
          >
            {resendLeft > 0 ? `${resendLeft}秒后可重发` : '重新获取验证码'}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
