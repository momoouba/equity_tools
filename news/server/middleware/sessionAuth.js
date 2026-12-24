'use strict';

const { openSession, readBearer } = require('../utils/auth/sessionStore');

/**
 * 业务接口只认服务端会话。客户端自带的 x-user-id / x-user-role 一律丢掉。
 * 发布链接已在 publishAuth 中换成发布人身份，这里不再覆盖。
 */
async function sessionAuthMiddleware(req, res, next) {
  try {
    delete req.headers['user-role'];
    delete req.headers['user-id'];
    if (req.publishLink) return next();
    const raw = readBearer(req);
    if (raw) {
      const session = await openSession(raw);
      if (session) {
        req.authSession = session;
        req.mustChangePassword = !!session.mustChangePassword;
        req.headers['x-user-id'] = session.userId;
        req.headers['x-user-role'] = session.role || 'user';
        if (session.expiresAt) {
          res.set('X-Session-Expires-At', new Date(session.expiresAt).toISOString());
        }
        return next();
      }
    }
    delete req.headers['x-user-id'];
    delete req.headers['x-user-role'];
    return next();
  } catch (err) {
    console.error('sessionAuth', err);
    return res.status(500).json({ success: false, message: '登录状态校验失败' });
  }
}

module.exports = { sessionAuthMiddleware };
