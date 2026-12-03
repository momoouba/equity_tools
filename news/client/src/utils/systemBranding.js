/** 未上传系统 Logo 时使用的默认标签图标 */
export const DEFAULT_FAVICON = '/default-favicon.png'

/**
 * 更新浏览器标签 favicon（带 cache-bust，避免换图后仍显示旧图标）
 * @param {string|null|undefined} logoFilename system_config.logo 文件名；空则回退默认图
 */
export function applyFavicon(logoFilename) {
  const href = logoFilename
    ? `/api/uploads/${logoFilename}`
    : DEFAULT_FAVICON

  const bust = `${href}${href.includes('?') ? '&' : '?'}_t=${Date.now()}`

  let link = document.querySelector("link[rel='icon']")
  if (!link) {
    link = document.createElement('link')
    link.setAttribute('rel', 'icon')
    document.head.appendChild(link)
  }
  link.setAttribute('type', 'image/png')
  link.setAttribute('href', bust)

  // 同步 apple-touch-icon，避免部分浏览器仍用旧缓存
  let apple = document.querySelector("link[rel='apple-touch-icon']")
  if (!apple) {
    apple = document.createElement('link')
    apple.setAttribute('rel', 'apple-touch-icon')
    document.head.appendChild(apple)
  }
  apple.setAttribute('href', bust)
}

/**
 * 同步文档标题为系统名称
 */
export function applyDocumentTitle(systemName) {
  const name = (systemName || '').trim()
  document.title = name || '股权投资小工具锦集'
}

/**
 * 一次性应用基础系统品牌（名称 + favicon）
 */
export function applySystemBranding(config = {}) {
  applyDocumentTitle(config.system_name)
  applyFavicon(config.logo)
}
