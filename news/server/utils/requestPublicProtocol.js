'use strict';

/**
 * Nginx 终结 TLS 后转给 Node 的是 HTTP。
 * 对外链接以 X-Forwarded-Proto 为准，避免生成 http 地址后被 https 页面的 iframe 拦截。
 */
function requestPublicProtocol(req) {
  const forwarded = String((req && req.headers && req.headers['x-forwarded-proto']) || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (forwarded === 'https' || forwarded === 'http') return forwarded;
  return (req && req.protocol) || 'http';
}

module.exports = { requestPublicProtocol };
