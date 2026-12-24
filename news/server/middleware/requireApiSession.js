'use strict';

/**
 * /api 默认要有服务器会话或已校验的发布链接。
 * 只有登录、健康检查、登录页品牌、分享令牌和对外令牌接口可以匿名进入，其余由各路由自己的校验接住。
 */
function isPublicApi(req) {
  const path = String(req.originalUrl || req.url || '').split('?')[0];
  const method = String(req.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') return true;
  if (path === '/api/health' || path === '/api/healthz') return true;
  if (method === 'POST' && (
    path === '/api/auth/login'
    || path === '/api/auth/login/sms'
    || path === '/api/auth/login/verify'
  )) return true;
  if ((method === 'GET' || method === 'HEAD') && path === '/api/system/basic-config') return true;
  // 发布页打开时还没有会话，令牌在查询参数里。创建、关闭、查看当前发布仍要登录。
  if ((method === 'GET' || method === 'HEAD') && path === '/api/app-publish/verify') return true;
  if (path.startsWith('/api/news-share/verify/')
    || path.startsWith('/api/news-share/verify-password/')
    || path.startsWith('/api/news-share/news/')) return true;
  if (path.startsWith('/api/listing-share/verify/')
    || path.startsWith('/api/listing-share/verify-password/')
    || path.startsWith('/api/listing-share/data/')
    || path.startsWith('/api/listing-share/project-progress-export/')
    || path.startsWith('/api/listing-share/ipo-progress-')) return true;
  if ((method === 'GET' || method === 'HEAD') && (
    path === '/api/performance/share/verify'
    || path === '/api/performance/share/data'
  )) return true;
  if (path === '/api/news-detail' || path.startsWith('/api/news-detail/')) return true;
  if (path.startsWith('/api/integrations/agent/')) return true;
  // 催登活码页没有新闻站登录态，接口自己校验短时 token。
  if (path.startsWith('/api/wewe-live-qr/')) return true;
  return false;
}

async function requireApiSession(req, res, next) {
  try {
    if (isPublicApi(req)) return next();
    const { isPublicBrandingUpload } = require('../utils/publicBrandingUpload');
    if (await isPublicBrandingUpload(req)) return next();
    const userId = String(req.headers['x-user-id'] || '').trim();
    if (!userId) {
      return res.status(401).json({ success: false, message: '请先登录' });
    }
    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = { isPublicApi, requireApiSession };
