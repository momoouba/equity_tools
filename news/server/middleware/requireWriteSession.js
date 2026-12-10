'use strict';

function userIdOf(req) {
  return String(req.headers['x-user-id'] || '').trim();
}

function requireSession(req, res, next) {
  if (req.publishLink) return next();
  if (!userIdOf(req)) {
    return res.status(401).json({ success: false, message: '请先登录' });
  }
  return next();
}

function requireAdminSession(req, res, next) {
  if (req.publishLink) {
    return res.status(403).json({ success: false, message: '发布链接不能执行此操作' });
  }
  if (!userIdOf(req)) {
    return res.status(401).json({ success: false, message: '请先登录' });
  }
  if (String(req.headers['x-user-role'] || '') !== 'admin') {
    return res.status(403).json({ success: false, message: '只有管理员可以执行此操作' });
  }
  return next();
}

/** 变更请求必须已登录。查询保持原样。 */
function requireMutationSession(req, res, next) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  return requireSession(req, res, next);
}

/** 变更请求必须是管理员会话。 */
function requireMutationAdmin(req, res, next) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  return requireAdminSession(req, res, next);
}

module.exports = {
  requireSession,
  requireAdminSession,
  requireMutationSession,
  requireMutationAdmin,
};
