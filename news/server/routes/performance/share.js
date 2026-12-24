/**
 * 业绩看板应用 - 分享路由
 * 复用 news_share_links 表，通过 link_type='performance' 区分
 */
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const db = require('../../db');
const { generateId } = require('../../utils/idGenerator');
const { getCurrentUser } = require('../../middleware/auth');
const { fetchDashboardData } = require('./dashboardQueries');
const { readIndicatorDescribe } = require('./config');
const { resolvePerformanceAccess } = require('../../utils/performance/access');

router.use(getCurrentUser);
router.use((req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  if (req.publishLink) {
    return res.status(403).json({ success: false, message: '发布链接不能执行此操作' });
  }
  const userId = String(req.headers['x-user-id'] || req.currentUserId || '').trim();
  if (!userId) return res.status(401).json({ success: false, message: '请先登录' });
  return next();
});

async function loadUserAccess(userId) {
  if (!userId) return { canView: false, canExport: false, levelName: null };
  const rows = await db.query(
    `SELECT F_Id AS id, account, role, membership_level_id, app_permissions
     FROM users WHERE F_Id = ? LIMIT 1`,
    [userId]
  );
  if (!rows.length) return { canView: false, canExport: false, levelName: null };
  let appPermissions = [];
  if (rows[0].app_permissions) {
    try {
      appPermissions = JSON.parse(rows[0].app_permissions);
    } catch (e) {
      appPermissions = [];
    }
  }
  return resolvePerformanceAccess({
    id: rows[0].id,
    account: rows[0].account,
    role: rows[0].role || 'user',
    membership_level_id: rows[0].membership_level_id || null,
    app_permissions: Array.isArray(appPermissions) ? appPermissions : [],
  });
}

/**
 * 创建/更新分享链接
 * POST /api/performance/share/create
 */
router.post('/create', async (req, res) => {
  try {
    // 使用请求头中的原始 user_id 字符串，避免 19 位 ID 被 parseInt 精度丢失导致与 users.id 不一致
    const userId = req.headers['x-user-id'] != null ? String(req.headers['x-user-id']).trim() : (req.currentUserId != null ? String(req.currentUserId) : null);
    if (!userId) {
      return res.status(401).json({ success: false, message: '请先登录' });
    }
    const {
      version,
      hasExpiry,
      expiryTime,
      hasPassword,
      password,
      canExport
    } = req.body;
    
    if (!version) {
      return res.status(400).json({ success: false, message: '版本号不能为空' });
    }

    if (!req.currentUser) {
      return res.status(401).json({ success: false, message: '请先登录' });
    }
    const access = await resolvePerformanceAccess(req.currentUser);
    if (!access.canView) {
      return res.status(403).json({ success: false, message: '没有业绩看板查看权限' });
    }
    const allowExport = !!(canExport && access.canExport);

    // 外键约束：user_id 必须存在于 users 表
    const userRows = await db.query('SELECT F_Id AS id FROM users WHERE F_Id = ? LIMIT 1', [userId]);
    if (!userRows || userRows.length === 0) {
      return res.status(400).json({
        success: false,
        message: '当前用户未在系统用户表中，无法创建分享链接。请联系管理员在「用户管理」中添加或同步您的账号。'
      });
    }
    
    // 检查是否已有活跃的业绩看板分享链接
    const existingLinks = await db.query(
      `SELECT F_Id AS id, share_token FROM news_share_links
       WHERE user_id = ? AND status = 'active' AND link_type = 'performance'
       ORDER BY F_CreatorTime DESC LIMIT 1`,
      [userId]
    );
    
    // 处理密码
    let passwordHash = null;
    if (hasPassword && password) {
      passwordHash = await bcrypt.hash(password, 10);
    }
    
    // 处理有效期
    let expiryTimeValue = null;
    if (hasExpiry && expiryTime) {
      expiryTimeValue = new Date(expiryTime);
    }
    
    // 生成分享Token
    const shareToken = crypto.randomBytes(32).toString('hex');
    
    if (existingLinks.length > 0) {
      // 更新已有链接
      await db.execute(
        `UPDATE news_share_links 
         SET share_token = ?, has_expiry = ?, expiry_time = ?, 
             has_password = ?, password_hash = ?, performance_version = ?, can_export = ?,
             F_LastModifyTime = CURRENT_TIMESTAMP
         WHERE F_Id = ? AND user_id = ?`,
        [
          shareToken,
          hasExpiry ? 1 : 0,
          expiryTimeValue,
          hasPassword ? 1 : 0,
          passwordHash,
          version,
          allowExport ? 1 : 0,
          existingLinks[0].id,
          userId
        ]
      );
    } else {
      // 创建新链接
      const id = await generateId('news_share_links');
      
      await db.execute(
        `INSERT INTO news_share_links 
         (F_Id, user_id, share_token, status, has_expiry, expiry_time, 
          has_password, password_hash, link_type, performance_version, can_export,
          F_CreatorTime, F_LastModifyTime)
         VALUES (?, ?, ?, 'active', ?, ?, ?, ?, 'performance', ?, ?, NOW(), NOW())`,
        [
          id,
          userId,
          shareToken,
          hasExpiry ? 1 : 0,
          expiryTimeValue,
          hasPassword ? 1 : 0,
          passwordHash,
          version,
          allowExport ? 1 : 0
        ]
      );
    }
    
    // 构建分享URL
    const shareUrl = `/performance/share/${shareToken}`;
    
    res.json({
      success: true,
      message: '分享链接已创建',
      data: {
        shareToken,
        shareUrl,
        version,
        hasExpiry: hasExpiry || false,
        expiryTime: expiryTimeValue,
        hasPassword: hasPassword || false,
        canExport: allowExport
      }
    });
  } catch (error) {
    console.error('创建分享链接失败:', error);
    res.status(500).json({ success: false, message: '创建分享链接失败' });
  }
});

/**
 * 验证分享Token
 * GET /api/performance/share/verify
 */
router.get('/verify', async (req, res) => {
  try {
    const { token, password } = req.query;
    
    if (!token) {
      return res.status(400).json({ success: false, message: 'Token不能为空' });
    }
    
    // 查询分享链接
    const links = await db.query(
      `SELECT *, F_Id AS id FROM news_share_links 
       WHERE share_token = ? AND link_type = 'performance' AND status = 'active'`,
      [token]
    );
    
    if (links.length === 0) {
      return res.json({ success: false, message: '分享链接无效' });
    }
    
    const link = links[0];
    
    // 检查有效期
    if (link.has_expiry && link.expiry_time) {
      if (new Date() > new Date(link.expiry_time)) {
        return res.json({ success: false, message: '分享链接已过期' });
      }
    }
    
    // 检查密码（当 has_password 为 true 时必须验证，即使 password_hash 意外为空也拒绝访问）
    if (link.has_password) {
      if (!link.password_hash) {
        return res.json({ success: false, message: '分享链接密码配置异常，请联系管理员' });
      }
      if (!password) {
        return res.json({ success: false, message: '需要访问密码' });
      }
      const isValid = await bcrypt.compare(password, link.password_hash);
      if (!isValid) {
        return res.json({ success: false, message: '密码错误' });
      }
    }
    
    res.json({
      success: true,
      data: {
        valid: true,
        shareId: link.id,
        version: link.performance_version,
        hasExpiry: link.has_expiry === 1,
        expiryTime: link.expiry_time,
        isExpired: link.has_expiry && new Date() > new Date(link.expiry_time),
        canExport: link.can_export === 1
      }
    });
  } catch (error) {
    console.error('验证分享链接失败:', error);
    res.status(500).json({ success: false, message: '验证分享链接失败' });
  }
});

/**
 * 获取分享页面数据
 * GET /api/performance/share/data
 */
router.get('/data', async (req, res) => {
  try {
    const { token, password } = req.query;
    
    if (!token) {
      return res.status(400).json({ success: false, message: 'Token不能为空' });
    }
    
    // 查询分享链接
    const links = await db.query(
      `SELECT *, F_Id AS id FROM news_share_links 
       WHERE share_token = ? AND link_type = 'performance' AND status = 'active'`,
      [token]
    );
    
    if (links.length === 0) {
      return res.status(404).json({ success: false, message: '分享链接无效' });
    }
    
    const link = links[0];
    const version = link.performance_version;
    
    // 检查有效期
    if (link.has_expiry && link.expiry_time) {
      if (new Date() > new Date(link.expiry_time)) {
        return res.status(403).json({ success: false, message: '分享链接已过期' });
      }
    }

    const ownerAccess = await loadUserAccess(link.user_id);
    if (!ownerAccess.canView) {
      return res.status(403).json({ success: false, message: '分享链接所有者已无业绩看板查看权限' });
    }

    // 密码校验（与 /verify 端点对齐，防止绕过 verify 直接拉数据）
    if (link.has_password) {
      if (!link.password_hash) {
        return res.status(403).json({ success: false, message: '分享链接密码配置异常，请联系管理员' });
      }
      if (!password) {
        return res.status(403).json({ success: false, message: '需要访问密码' });
      }
      const isValid = await bcrypt.compare(password, link.password_hash);
      if (!isValid) {
        return res.status(403).json({ success: false, message: '密码错误' });
      }
    }

    // 实时获取看板四大板块数据。指标说明一并返回，分享页不再直连配置接口。
    const [dashboard, indicatorConfig] = await Promise.all([
      fetchDashboardData(version),
      readIndicatorDescribe(),
    ]);
    
    res.json({
      success: true,
      data: {
        version,
        canExport: link.can_export === 1 && ownerAccess.canExport,
        manager: dashboard.manager,
        funds: dashboard.funds,
        portfolio: dashboard.portfolio,
        underlying: dashboard.underlying,
        config: indicatorConfig || {},
      }
    });
  } catch (error) {
    console.error('获取分享数据失败:', error);
    res.status(500).json({ success: false, message: '获取分享数据失败' });
  }
});

/**
 * 关闭分享链接
 * POST /api/performance/share/close
 */
router.post('/close', async (req, res) => {
  try {
    const userId = req.headers['x-user-id'] != null ? String(req.headers['x-user-id']).trim() : (req.currentUserId != null ? String(req.currentUserId) : null);
    const { shareToken } = req.body;
    
    if (!shareToken) {
      return res.status(400).json({ success: false, message: '分享Token不能为空' });
    }
    
    // 只能关闭自己创建的链接
    await db.execute(
      `UPDATE news_share_links 
       SET status = 'inactive', F_LastModifyTime = CURRENT_TIMESTAMP
       WHERE share_token = ? AND user_id = ? AND link_type = 'performance'`,
      [shareToken, userId]
    );
    
    res.json({ success: true, message: '分享链接已关闭' });
  } catch (error) {
    console.error('关闭分享链接失败:', error);
    res.status(500).json({ success: false, message: '关闭分享链接失败' });
  }
});

module.exports = router;
