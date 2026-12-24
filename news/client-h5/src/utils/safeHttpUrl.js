export function safeHttpUrl(raw) {
  const text = String(raw == null ? '' : raw).trim()
  if (!text || text === '无') return ''
  try {
    const parsed = new URL(text)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    if (parsed.username || parsed.password) return ''
    return parsed.href
  } catch {
    return ''
  }
}
