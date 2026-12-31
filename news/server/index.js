// 全系统默认北京时间（Docker 等环境常为 UTC，避免落库/日志/定时任务偏差）
process.env.TZ = 'Asia/Shanghai';

// 标准输出同时落到宿主机挂载目录，容器重建后仍能按日期找回应用日志。
require('./utils/fileLogTee').installFileLogTee();

// Express/parseurl、axios/follow-redirects 等仍会触发对 legacy url.parse() 的 DEP0169。
// 推荐用 npm scripts（已带 node --disable-warning=DEP0169）；若直接执行 node server/index.js，由此处兜底。
process.on('warning', (w) => {
  if (!w) return;
  if (w.code === 'DEP0169') return;
  if (typeof w.message === 'string' && w.message.includes('url.parse')) return;
  console.warn(w.stack || w);
});

const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const cron = require('node-cron');
const path = require('path');
const fs = require('fs');
const db = require('./db');
const { assertListingSecretKey } = require('./utils/secretBox');
const authRoutes = require('./routes/auth');
const enterpriseRoutes = require('./routes/enterprises');
const companyRoutes = require('./routes/companies');
const systemRoutes = require('./routes/system');
const qichachaRoutes = require('./routes/qichacha');
const newsRoutes = require('./routes/news');
const h5NewsRoutes = require('./routes/h5News');
const h5ListingRoutes = require('./routes/h5Listing');
const h5FinancingRoutes = require('./routes/h5Financing');
const h5ValuationRoutes = require('./routes/h5Valuation');
const h5CompetitorRoutes = require('./routes/h5Competitor');
const h5PerformanceRoutes = require('./routes/h5Performance');
const additionalAccountsRoutes = require('./routes/additionalAccounts');
const aiConfigRoutes = require('./routes/aiConfig');
const aiPromptConfigRoutes = require('./routes/aiPromptConfig');
const newsAnalysisRoutes = require('./routes/newsAnalysis');
const emailRoutes = require('./routes/email');
const scheduledTasksRoutes = require('./routes/scheduledTasks');
const externalDbRoutes = require('./routes/externalDb');
const newsShareRoutes = require('./routes/newsShare');
const newsDetailRoutes = require('./routes/newsDetail');
const performanceRoutes = require('./routes/performance');
const listingRoutes = require('./routes/listing');
const listingShareRoutes = require('./routes/listingShare');
const appPublishRoutes = require('./routes/appPublish');
const { publishAuthMiddleware } = require('./middleware/publishAuth');
const { requireApiSession } = require('./middleware/requireApiSession');
const { sessionAuthMiddleware } = require('./middleware/sessionAuth');
const { requireAppEnabled } = require('./middleware/requireAppEnabled');
const projectSourcingRoutes = require('./routes/project-sourcing');
const weweProbeRoutes = require('./routes/weweProbe');
const { router: weweLiveQrRoutes, liveQrHtml } = require('./routes/weweLiveQr');
const { initializeScheduledTasks } = require('./utils/scheduledEmailTasks');
const { initializeExternalDatabases } = require('./utils/externalDb');
const { initializeEnterpriseSyncTasks } = require('./utils/enterpriseSyncTasks');
const { initializeNewsSyncScheduledTasks } = require('./utils/scheduledNewsSyncTasks');
const { initializeWeweExtractScheduledTasks } = require('./utils/wewe/scheduledWeweExtractTasks');
const { initializeWeweIngestScheduledTasks } = require('./utils/wewe/scheduledWeweIngestTasks');
const { initializeWeweRemindScheduledTasks } = require('./utils/wewe/scheduledWeweRemindTasks');
const { initializeListingScheduledTasks } = require('./utils/listing/scheduledListingTasks');
const { initializeScheduledTaskFromConfig: initializeNewsReanalysisTask } = require('./utils/scheduledNewsReanalysisTasks');
const { ensureUploadsDir } = require('./utils/uploadsPath');
const { clientSafeErrorMessage } = require('./utils/clientSafeError');
const {
  uploadRequestName,
  brandingFilenames,
  isSafeUploadBasename,
} = require('./utils/publicBrandingUpload');

const app = express();
app.disable('x-powered-by');
const PORT = process.env.PORT || 3001;

/** mysql2 等连接错误下 message 可能为空，避免日志只显示「Error」而无原因 */
function formatStartupError(err) {
  if (!err) return String(err);
  const parts = [
    err.code,
    err.errno,
    err.sqlState,
    err.sqlMessage,
    err.syscall,
    err.address != null && err.port != null ? `${err.address}:${err.port}` : null,
    err.message
  ].filter(Boolean);
  return parts.length ? parts.join(' | ') : String(err);
}

// 服务器就绪标志（在服务器完全初始化前为false）
let serverReady = false;

const allowedOrigins = new Set([
  'https://news.gf-dsai.com',
  'https://aileading.gf-dsai.com',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:3001',
  'http://127.0.0.1:3001',
]);

// 中间件
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    return callback(null, false);
  },
  methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Publish-Token', 'X-Publish-Password', 'X-Request-Id', 'share-token', 'x-share-password'],
  maxAge: 600,
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// 发布嵌入：在业务路由之前把 x-publish-token 解析成发布人身份
app.use('/api', publishAuthMiddleware);
app.use('/api', sessionAuthMiddleware);
app.use('/api', requireApiSession);
app.use('/api', requireAppEnabled);
app.use('/api', (req, res, next) => {
  if (!req.mustChangePassword) return next();
  const pathOnly = String(req.originalUrl || req.url || '').split('?')[0];
  const method = String(req.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') return next();
  if (
    pathOnly === '/api/auth/logout'
    || pathOnly === '/api/auth/me'
    || pathOnly === '/api/auth/profile'
    || pathOnly === '/api/auth/change-password'
    || pathOnly === '/api/system/basic-config'
  ) return next();
  return res.status(403).json({
    success: false,
    code: 'MUST_CHANGE_PASSWORD',
    message: '请先修改初始密码',
  });
});

// API 路由禁用 Etag/304 缓存，避免浏览器缓存旧 JSON 响应。
// 请求编号与 Nginx $request_id 对齐；操作者只写给访问日志，不返回给浏览器。
app.use('/api', (req, res, next) => {
  const incoming = String(req.headers['x-request-id'] || '').trim();
  req.requestId = incoming ? incoming.slice(0, 64) : crypto.randomBytes(8).toString('hex');
  res.set('X-Request-Id', req.requestId);
  const uid = String(req.headers['x-user-id'] || '').trim();
  if (uid) res.set('X-Audit-User', uid.slice(0, 32));
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  next();
});

// 服务器就绪检查中间件（健康检查接口除外）
app.use((req, res, next) => {
  // 健康检查接口始终允许访问
  if (req.path === '/api/health' || req.path === '/api/healthz') {
    return next();
  }
  
  // 如果服务器未完全就绪，返回503
  if (!serverReady) {
    return res.status(503).json({
      success: false,
      message: '服务器正在启动中，请稍后重试',
      status: 'starting'
    });
  }
  
  next();
});

// 公开 uploads 只提供当前 Logo / 登录背景。BP 等业务文件走各自下载接口。
const uploadsDir = ensureUploadsDir();

function brandingContentType(filePath) {
  const lower = String(filePath || '').toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  return 'application/octet-stream';
}

app.use('/api/uploads', async (req, res, next) => {
  const method = String(req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return res.status(405).end();
  }
  const name = uploadRequestName(req);
  if (!name || !isSafeUploadBasename(name)) {
    return res.status(404).end();
  }
  try {
    const allowed = await brandingFilenames();
    if (!allowed.has(name)) {
      return res.status(404).end();
    }
    const filePath = path.resolve(uploadsDir, name);
    const root = path.resolve(uploadsDir) + path.sep;
    if (!filePath.startsWith(root) && filePath !== path.resolve(uploadsDir)) {
      return res.status(404).end();
    }
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      res.set('Cache-Control', 'public, max-age=86400');
      res.set('Content-Type', brandingContentType(filePath));
      if (method === 'HEAD') return res.end();
      return res.sendFile(filePath);
    }
    const rows = await db.query(
      'SELECT mime_type, file_data FROM system_file_storage WHERE filename = ? AND file_data IS NOT NULL LIMIT 1',
      [name]
    );
    if (!rows.length) {
      return res.status(404).end();
    }
    const row = rows[0];
    const buf = Buffer.isBuffer(row.file_data) ? row.file_data : Buffer.from(row.file_data);
    try {
      if (!fs.existsSync(filePath)) {
        fs.writeFileSync(filePath, buf);
      }
    } catch (w) {
      console.warn('[uploads] 从数据库恢复文件写入磁盘失败:', name, w.message);
    }
    res.set('Cache-Control', 'public, max-age=86400');
    res.set('Content-Type', row.mime_type || brandingContentType(name));
    if (method === 'HEAD') return res.end();
    return res.send(buf);
  } catch (err) {
    if (err.message?.includes('system_file_storage')) {
      return res.status(404).end();
    }
    return next(err);
  }
});

async function restoreStoredConfigFiles() {
  try {
    const files = await db.query(
      'SELECT config_key, filename, file_data FROM system_file_storage WHERE file_data IS NOT NULL'
    );
    for (const file of files) {
      if (!file.filename || !file.file_data) continue;
      const targetPath = path.join(uploadsDir, file.filename);
      if (!fs.existsSync(targetPath)) {
        try {
          fs.writeFileSync(targetPath, file.file_data);
          console.log(`✓ 已恢复配置文件: ${file.config_key} -> ${file.filename}`);
        } catch (err) {
          console.error(`恢复配置文件 ${file.config_key} 失败:`, err.message);
        }
      }
    }
  } catch (error) {
    if (error.message?.includes('system_file_storage')) {
      console.warn('system_file_storage 表不存在，跳过配置文件恢复');
    } else {
      console.error('恢复配置文件失败：', error.message || error);
    }
  }
}

// 路由
app.use('/api/auth', authRoutes);
app.use('/api/enterprises', enterpriseRoutes);
app.use('/api/companies', companyRoutes);
app.use('/api/system', systemRoutes);
app.use('/api/qichacha', qichachaRoutes);
app.use('/api/news', newsRoutes);
app.use('/api/h5', h5NewsRoutes);
app.use('/api/h5', h5ListingRoutes);
app.use('/api/h5', h5FinancingRoutes);
app.use('/api/h5', h5ValuationRoutes);
app.use('/api/h5', h5CompetitorRoutes);
app.use('/api/h5', h5PerformanceRoutes);
app.use('/api/additional-accounts', additionalAccountsRoutes);
app.use('/api/ai-config', aiConfigRoutes);
app.use('/api/ai-prompt-config', aiPromptConfigRoutes);
app.use('/api/news-analysis', newsAnalysisRoutes);
app.use('/api/email', emailRoutes);
app.use('/api/scheduled-tasks', scheduledTasksRoutes);
app.use('/api/external-db', externalDbRoutes);
app.use('/api/news-share', newsShareRoutes);
app.use('/api/news-detail', newsDetailRoutes);
app.use('/api/performance', performanceRoutes);
app.use('/api/listing', listingRoutes);
app.use('/api/listing-share', listingShareRoutes);
app.use('/api/app-publish', appPublishRoutes);
app.use('/api/project-sourcing', projectSourcingRoutes);
app.use('/api/wewe-probe', weweProbeRoutes);
app.use('/api/wewe-live-qr', weweLiveQrRoutes);
const competitorAnalysisRoutes = require('./routes/competitor-analysis');
app.use('/api/competitor-analysis', competitorAnalysisRoutes);
const valuationRoutes = require('./routes/valuation');
app.use('/api/valuation', valuationRoutes);
const agentRoutes = require('./routes/agent');
app.use('/api/integrations/agent/v1', agentRoutes);
const agentAdminRoutes = require('./routes/agentAdmin');
app.use('/api/system/agent', agentAdminRoutes);

// P5：活码页（免登录 HTML，不依赖前端构建）
app.get(['/wewe/live-qr', '/wewe/live-qr/'], (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(liveQrHtml());
});

// SPA路由支持：对于所有非API路径，返回前端应用的index.html
// 这样前端路由（如 /share/:token）才能正常工作
const clientDistPath = path.join(__dirname, '../client/dist');
const isProduction = fs.existsSync(clientDistPath);

if (isProduction) {
  // 生产环境：提供静态文件服务
  app.use(express.static(clientDistPath));
  
  // 所有非API路径都返回index.html，让前端路由处理
  app.get('*', (req, res, next) => {
    // 排除API路径
    if (req.path.startsWith('/api')) {
      return next();
    }
    
    // 静态资源（assets目录下的文件）应该由express.static处理，这里不需要特殊处理
    // 如果请求的是静态资源文件（有扩展名），让express.static处理
    if (req.path.includes('.') && !req.path.startsWith('/share')) {
      return next();
    }
    
    // 对于其他路径（如 /share/:token），返回index.html
    const indexPath = path.join(clientDistPath, 'index.html');
    if (fs.existsSync(indexPath)) {
      if (req.path.startsWith('/share') || req.path.startsWith('/publish')) {
        res.removeHeader('X-Frame-Options');
        res.setHeader('Content-Security-Policy', 'frame-ancestors *');
      }
      res.sendFile(indexPath);
    } else {
      next();
    }
  });
} else {
  // 开发环境：将前端请求代理到 Vite 开发服务器（localhost:5173）
  const http = require('http');
  const { URL } = require('url');
  
  // 处理所有非API请求
  app.use((req, res, next) => {
    // 排除API路径
    if (req.path.startsWith('/api')) {
      return next();
    }
    
    // 调试日志
    console.log(`[开发环境代理] ${req.method} ${req.originalUrl} -> Vite (localhost:5173)`);
    
    // 代理到 Vite 开发服务器
    const vitePort = 5173;
    const targetUrl = new URL(`http://localhost:${vitePort}${req.originalUrl}`);
    
    const options = {
      hostname: targetUrl.hostname,
      port: targetUrl.port,
      path: targetUrl.pathname + targetUrl.search,
      method: req.method,
      headers: {
        ...req.headers,
        host: `localhost:${vitePort}`
      }
    };
    
    const proxyReq = http.request(options, (proxyRes) => {
      // 复制响应头
      res.statusCode = proxyRes.statusCode;
      Object.keys(proxyRes.headers).forEach(key => {
        // 跳过一些不应该转发的头
        if (key.toLowerCase() !== 'content-encoding' && 
            key.toLowerCase() !== 'transfer-encoding' &&
            key.toLowerCase() !== 'connection') {
          res.setHeader(key, proxyRes.headers[key]);
        }
      });
      
      // 转发响应体
      proxyRes.pipe(res);
    });
    
    proxyReq.on('error', (err) => {
      if (!res.headersSent) {
        console.error(`[开发环境代理] 无法连接到 Vite 开发服务器 (localhost:${vitePort}):`, err.message);
        res.status(503).send(`
          <!DOCTYPE html>
          <html>
            <head>
              <meta charset="UTF-8">
              <title>开发服务器未启动</title>
              <style>
                body { font-family: Arial, sans-serif; padding: 40px; text-align: center; }
                h1 { color: #e53e3e; }
                pre { background: #f5f5f5; padding: 15px; border-radius: 5px; display: inline-block; }
              </style>
            </head>
            <body>
              <h1>无法连接到 Vite 开发服务器</h1>
              <p>请确保前端开发服务器正在运行：</p>
              <pre>cd client && npm run dev</pre>
              <p>或者直接访问 Vite 开发服务器：</p>
              <p><a href="http://localhost:${vitePort}${req.originalUrl}">http://localhost:${vitePort}${req.originalUrl}</a></p>
            </body>
          </html>
        `);
      }
    });
    
    // 处理请求体
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'DELETE') {
      // GET/HEAD/DELETE 请求没有 body，直接结束
      proxyReq.end();
    } else {
      // POST/PUT/PATCH 等有 body 的请求，转发请求体
      req.on('data', (chunk) => {
        proxyReq.write(chunk);
      });
      req.on('end', () => {
        proxyReq.end();
      });
      req.on('error', (err) => {
        proxyReq.destroy();
        if (!res.headersSent) {
          res.status(500).send('Request error');
        }
      });
    }
  });
  
  console.log('✓ 开发环境：前端请求将代理到 Vite 开发服务器 (localhost:5173)');
  console.log('  提示：如果 Vite 未启动，请运行: cd client && npm run dev');
  console.log('  或者直接访问: http://localhost:5173');
}

// 全局错误日志
app.use((err, req, res, next) => {
  console.error(`[Express Error] ${req.method} ${req.originalUrl}:`, err.stack || err);
  if (!res.headersSent) {
    const status = Number(err.status || err.statusCode) || (err.code === 'LIMIT_FILE_SIZE' ? 400 : 500);
    res.status(status).json({
      success: false,
      message: status >= 500 ? '服务器内部错误' : clientSafeErrorMessage(err, '请求失败', status)
    });
  }
});

// 健康检查 - 确保在服务器启动前就可用
async function healthHandler(req, res) {
  try {
    await db.query('SELECT 1');
    if (!serverReady) {
      return res.status(503).json({ status: 'starting' });
    }
    return res.json({ status: 'ok' });
  } catch (error) {
    console.error('[health] 数据库连接失败:', formatStartupError(error));
    return res.status(500).json({ status: 'error' });
  }
}

app.get(['/api/health', '/api/healthz'], healthHandler);

app.use((req, res) => {
  if (String(req.path || '').startsWith('/api')) {
    return res.status(404).json({ success: false, message: '接口不存在' });
  }
  res.status(404).type('text/plain').send('Not Found');
});

// 等待数据库初始化完成后启动服务器
async function startServer() {
  try {
    assertListingSecretKey();
    // 等待数据库初始化（通过执行一个查询来确保数据库已就绪）
    try {
      await db.query('SELECT 1');
      console.log('✓ 数据库连接已就绪');
      console.log('✓ 登录限流已启用：同一来源连续失败会变慢并返回 429，正确密码仍可登录');
      if (typeof db.runPendingMigrations === 'function') {
        await db.runPendingMigrations();
      }
      await restoreStoredConfigFiles();
    } catch (dbError) {
      console.error('✗ 数据库初始化失败:', formatStartupError(dbError));
      console.error('错误堆栈:', dbError.stack);
      console.error('请检查：');
      console.error('1. MySQL 服务是否已启动');
      console.error('2. .env 文件配置是否正确');
      console.error('3. 数据库连接信息是否正确');
      console.error('4. 数据库表结构是否已正确创建');
      throw dbError;
    }
    
    // 启动服务器
    console.log(`正在启动服务器，监听端口 ${PORT}...`);
    const server = app.listen(PORT, '0.0.0.0', async () => {
      console.log(`✓ 上传文件目录: ${uploadsDir}`);
      console.log(`✓ 服务器运行在 http://localhost:${PORT}`);
      console.log(`✓ 服务器正在初始化，健康检查端点已可用`);
      
      // 先标记为就绪，让API可以正常响应（核心功能已可用）
      // 异步初始化任务在后台执行，不阻塞API响应
      serverReady = true;
      console.log(`✓ 服务器核心功能已就绪，可以接收请求`);
      
      // 异步执行非关键初始化任务（不阻塞API响应）
      setImmediate(async () => {
        try {
          // 初始化新闻同步定时任务（根据news_interface_config表中的配置）
          console.log('正在初始化新闻同步定时任务...');
          initializeNewsSyncScheduledTasks().catch(error => {
            console.error('初始化新闻同步定时任务失败:', error);
          });

          console.log('正在初始化 wewe 专队提取定时任务...');
          initializeWeweExtractScheduledTasks().catch((error) => {
            console.error('初始化 wewe 提取定时任务失败:', error);
          });

          console.log('正在初始化 wewe 专队入库定时任务...');
          initializeWeweIngestScheduledTasks().catch((error) => {
            console.error('初始化 wewe 入库定时任务失败:', error);
          });

          console.log('正在初始化 wewe 专队催办定时任务...');
          initializeWeweRemindScheduledTasks().catch((error) => {
            console.error('初始化 wewe 催办定时任务失败:', error);
          });

          try {
            const { getWewePrivateConfig } = require('./utils/wewe/wewePrivateTeam');
            const { applyBaseUrlFromConfig } = require('./utils/wewe/mpClient');
            const cfg = await getWewePrivateConfig();
            if (cfg) await applyBaseUrlFromConfig(cfg);
          } catch (e) {
            console.warn('加载私有公众号采集配置失败:', e.message);
          }

          console.log('正在初始化上市进展定时任务...');
          initializeListingScheduledTasks().catch((error) => {
            console.error('初始化上市进展定时任务失败:', error);
          });
          
          // 初始化空摘要新闻重新分析定时任务
          console.log('正在初始化空摘要新闻重新分析定时任务...');
          initializeNewsReanalysisTask().catch(error => {
            console.error('初始化空摘要新闻重新分析定时任务失败:', error);
          });
          
          // 初始化邮件发送定时任务（异步，不阻塞）
          console.log('正在初始化邮件发送定时任务...');
          initializeScheduledTasks().catch(error => {
            console.error('初始化邮件发送定时任务失败:', error);
          });

          console.log('正在执行竞品数据关联修复（按统一社会信用代码重挂孤儿记录）...');
          const { runCompetitorRelinkOnStartup } = require('./utils/competitor-analysis/competitorRelinkStartup');
          runCompetitorRelinkOnStartup().catch((error) => {
            console.error('竞品数据关联修复失败:', error);
          });

          // 初始化投前→投后竞品迁移定时任务
          console.log('正在初始化竞品迁移定时任务...');
          const { initializeCompetitorMigrationTask } = require('./utils/scheduledCompetitorMigrationTasks');
          initializeCompetitorMigrationTask().catch((error) => {
            console.error('初始化竞品迁移定时任务失败:', error);
          });

          // 初始化投后竞品分析定时任务
          console.log('正在初始化投后竞品分析定时任务...');
          const { initializeCompetitorScheduleTasks } = require('./utils/scheduledCompetitorAnalysisTasks');
          initializeCompetitorScheduleTasks().catch((error) => {
            console.error('初始化投后竞品分析定时任务失败:', error);
          });

          // 初始化外部数据库连接（异步，不阻塞）
          console.log('正在初始化外部数据库连接...');
          db.query('SELECT * FROM external_db_config WHERE F_DeleteMark = 0 AND is_active = 1')
            .then(configs => {
              if (configs && configs.length > 0) {
                return initializeExternalDatabases(configs);
              } else {
                console.log('✓ 没有启用的外部数据库配置');
              }
            })
            .then(() => {
              // 初始化企业同步定时任务
              console.log('正在初始化企业同步定时任务...');
              return initializeEnterpriseSyncTasks();
            })
            .then(() => {
              console.log(`✓ 所有后台初始化任务已完成`);
            })
            .catch(error => {
              console.error('初始化外部数据库连接或企业同步任务失败:', error);
            });
        } catch (error) {
          console.error('后台初始化过程中出错:', error);
        }
      });
    });
    
    // 处理服务器启动错误
    server.on('error', (error) => {
      if (error.code === 'EADDRINUSE') {
        console.error(`✗ 端口 ${PORT} 已被占用，请关闭占用该端口的程序或更改端口号`);
        console.error(`提示：可以使用命令查看占用端口的进程`);
        console.error(`  Windows: netstat -ano | findstr :${PORT}`);
        console.error(`  然后使用 taskkill /F /PID <进程ID> 结束进程`);
      } else {
        console.error('✗ 服务器启动失败:', formatStartupError(error));
        console.error('错误详情:', error);
      }
      process.exit(1);
    });
  } catch (error) {
    console.error('✗ 服务器启动失败:', formatStartupError(error));
    console.error('错误堆栈:', error.stack);
    console.error('请检查：');
    console.error('1. MySQL 服务是否已启动');
    console.error('2. .env 文件配置是否正确');
    console.error('3. 数据库连接信息是否正确');
    console.error('4. 数据库表结构是否已正确创建');
    process.exit(1);
  }
}

startServer();

// 优雅关闭
process.on('SIGINT', async () => {
  try {
    const { closeAllExternalPools } = require('./utils/externalDb');
    await closeAllExternalPools();
    await db.closePool();
    console.log('数据库连接已关闭');
  } catch (error) {
    console.error('关闭数据库连接时出错：', error);
  } finally {
    process.exit(0);
  }
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection:', reason);
});

process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error);
});

