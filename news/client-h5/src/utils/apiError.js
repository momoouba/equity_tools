/** 把 axios/代理失败转成可读提示（本地常见：只起了 H5、API 未起或端口不一致） */

function expectedApiPort() {
  return import.meta.env.VITE_DEV_API_PORT || import.meta.env.PORT || '3001'
}

export function apiErrorMessage(err, fallback = '请求失败') {
  const status = err?.response?.status
  const bodyMsg = err?.response?.data?.message
  if (bodyMsg) return String(bodyMsg)

  if (status === 502 || status === 504) {
    return `后端无响应（代理 ${status}）。请先在 news 目录执行 npm run server（端口 ${expectedApiPort()}）`
  }

  const code = err?.code
  const msg = String(err?.message || '')
  if (
    code === 'ERR_NETWORK' ||
    code === 'ECONNREFUSED' ||
    code === 'ECONNABORTED' ||
    /Network Error|ECONNREFUSED|timeout/i.test(msg)
  ) {
    return `无法连接后端 API（${expectedApiPort()}）。请先启动：npm run server`
  }

  return fallback
}
