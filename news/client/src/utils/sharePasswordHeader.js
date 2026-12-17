/** 请求头只能放 ISO-8859-1。访问密码可能含中文，先编码再放进 x-share-password。 */
export function encodeSharePasswordHeader(password) {
  const value = String(password || '')
  if (!value) return ''
  return `b64.${btoa(unescape(encodeURIComponent(value)))}`
}
