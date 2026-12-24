import DOMPurify from 'dompurify'
import { safeHttpUrl } from './safeHttpUrl'

const PURIFY_CONFIG = {
  FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'link', 'meta', 'base', 'style', 'svg', 'math'],
  FORBID_ATTR: ['style'],
  ALLOW_DATA_ATTR: false,
}

export function sanitizeNewsHtml(raw) {
  const html = String(raw == null ? '' : raw)
  if (!html) return ''
  const clean = DOMPurify.sanitize(html, PURIFY_CONFIG)
  const template = document.createElement('template')
  template.innerHTML = clean
  template.content.querySelectorAll('a[href]').forEach((node) => {
    const href = safeHttpUrl(node.getAttribute('href'))
    if (!href) {
      node.replaceWith(document.createTextNode(node.textContent || ''))
      return
    }
    node.setAttribute('href', href)
    node.setAttribute('rel', 'noopener noreferrer')
    node.setAttribute('target', '_blank')
  })
  template.content.querySelectorAll('img[src]').forEach((node) => {
    const src = safeHttpUrl(node.getAttribute('src'))
    if (!src) {
      node.remove()
      return
    }
    node.setAttribute('src', src)
  })
  return template.innerHTML
}
