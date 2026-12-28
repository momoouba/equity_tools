const { clientSafeErrorMessage } = require('../../utils/clientSafeError');
/**
 * 投后竞品分析 — 定时任务 CRUD / 立即执行 / 企业列表 / 执行日志
 */
const {
  EXIT_STATUS_OPTIONS,
  DEFAULT_EMAIL_BODY,
  listScheduleTasks,
  getScheduleTask,
  createScheduleTask,
  updateScheduleTask,
  deleteScheduleTask,
  listEnterprisesByProjectStatus,
  listScheduleRuns,
  runScheduleTask,
  enterpriseScopeForTask,
} = require('../../utils/scheduledCompetitorAnalysisTasks');
const {
  requireCompetitorAnalysisAccess,
  requireAdmin,
  isAdminUser,
} = require('../../utils/competitor-analysis/competitorAnalysisRouteAuth');
const { stripScheduleTaskForViewer } = require('../../utils/competitor-analysis/stripCompetitorOps');

function rejectPublishLink(req, res) {
  if (!req.publishLink) return false;
  res.status(403).json({ success: false, message: '发布链接不能执行此操作' });
  return true;
}

function scheduleScope(req) {
  return {
    userId: req.caUser?.id || req.psUser?.id || null,
    isAdmin: isAdminUser(req.caUser || req.psUser),
  };
}

function canAccessTask(req, task) {
  if (!task) return false;
  const scope = scheduleScope(req);
  if (scope.isAdmin) return true;
  return String(task.creator_user_id || '') === String(scope.userId || '');
}

function registerCompetitorScheduleRoutes(router) {
  router.get('/competitor-schedule/status-options', requireCompetitorAnalysisAccess, async (_req, res) => {
    res.json({
      success: true,
      data: { options: EXIT_STATUS_OPTIONS, default_email_body: DEFAULT_EMAIL_BODY },
    });
  });

  router.get('/competitor-schedule/tasks', requireCompetitorAnalysisAccess, async (req, res) => {
    try {
      const admin = scheduleScope(req).isAdmin;
      const list = (await listScheduleTasks(scheduleScope(req))).map((row) => stripScheduleTaskForViewer(row, admin));
      res.json({ success: true, data: { list } });
    } catch (e) {
      console.error('[competitor-schedule/tasks GET]', e);
      res.status(500).json({ success: false, message: clientSafeErrorMessage(e, '查询失败') });
    }
  });

  router.get('/competitor-schedule/tasks/:id', requireCompetitorAnalysisAccess, async (req, res) => {
    try {
      const task = await getScheduleTask(req.params.id);
      if (!task) return res.status(404).json({ success: false, message: '任务不存在' });
      if (!canAccessTask(req, task)) {
        return res.status(403).json({ success: false, message: '无权查看该定时任务' });
      }
      res.json({ success: true, data: stripScheduleTaskForViewer(task, scheduleScope(req).isAdmin) });
    } catch (e) {
      res.status(500).json({ success: false, message: clientSafeErrorMessage(e, '查询失败') });
    }
  });

  router.post('/competitor-schedule/tasks', requireCompetitorAnalysisAccess, async (req, res) => {
    try {
      if (rejectPublishLink(req, res)) return;
      const task = await createScheduleTask(req.body || {}, req.psUser?.id || null);
      res.status(201).json({ success: true, message: '已创建', data: task });
    } catch (e) {
      const code = e.statusCode || 500;
      res.status(code).json({ success: false, message: clientSafeErrorMessage(e, '创建失败') });
    }
  });

  router.put('/competitor-schedule/tasks/:id', requireCompetitorAnalysisAccess, async (req, res) => {
    try {
      if (rejectPublishLink(req, res)) return;
      const existing = await getScheduleTask(req.params.id);
      if (!existing) return res.status(404).json({ success: false, message: '任务不存在' });
      if (!canAccessTask(req, existing)) {
        return res.status(403).json({ success: false, message: '无权修改该定时任务' });
      }
      const task = await updateScheduleTask(req.params.id, req.body || {}, req.psUser?.id || null);
      res.json({ success: true, message: '已保存', data: task });
    } catch (e) {
      const code = e.statusCode || 500;
      res.status(code).json({ success: false, message: clientSafeErrorMessage(e, '保存失败') });
    }
  });

  router.delete('/competitor-schedule/tasks/:id', requireCompetitorAnalysisAccess, async (req, res) => {
    try {
      if (rejectPublishLink(req, res)) return;
      const existing = await getScheduleTask(req.params.id);
      if (!existing) return res.status(404).json({ success: false, message: '任务不存在' });
      if (!canAccessTask(req, existing)) {
        return res.status(403).json({ success: false, message: '无权删除该定时任务' });
      }
      const ok = await deleteScheduleTask(req.params.id);
      if (!ok) return res.status(404).json({ success: false, message: '任务不存在' });
      res.json({ success: true, message: '已删除' });
    } catch (e) {
      res.status(500).json({ success: false, message: clientSafeErrorMessage(e, '删除失败') });
    }
  });

  router.get('/competitor-schedule/enterprises', requireCompetitorAnalysisAccess, async (req, res) => {
    try {
      const status = String(req.query.project_status || req.query.status || '').trim();
      if (!status) {
        return res.status(400).json({ success: false, message: '请提供 project_status' });
      }
      let scope = scheduleScope(req);
      const taskId = String(req.query.task_id || '').trim();
      if (taskId) {
        const task = await getScheduleTask(taskId);
        if (!task) return res.status(404).json({ success: false, message: '任务不存在' });
        if (!canAccessTask(req, task)) {
          return res.status(403).json({ success: false, message: '无权查看该定时任务' });
        }
        scope = await enterpriseScopeForTask(task);
      }
      const list = await listEnterprisesByProjectStatus(status, req.query.search || '', scope);
      res.json({ success: true, data: { list } });
    } catch (e) {
      res.status(500).json({ success: false, message: clientSafeErrorMessage(e, '查询失败') });
    }
  });

  router.get('/competitor-schedule/tasks/:id/runs', requireAdmin, async (req, res) => {
    try {
      const task = await getScheduleTask(req.params.id);
      if (!task) return res.status(404).json({ success: false, message: '任务不存在' });
      if (!canAccessTask(req, task)) {
        return res.status(403).json({ success: false, message: '无权查看该定时任务日志' });
      }
      const list = await listScheduleRuns(req.params.id, { limit: req.query.limit });
      res.json({ success: true, data: { list } });
    } catch (e) {
      res.status(500).json({ success: false, message: clientSafeErrorMessage(e, '查询失败') });
    }
  });

  router.post('/competitor-schedule/tasks/:id/run', requireCompetitorAnalysisAccess, async (req, res) => {
    try {
      if (rejectPublishLink(req, res)) return;
      const task = await getScheduleTask(req.params.id);
      if (!task) return res.status(404).json({ success: false, message: '任务不存在' });
      if (!canAccessTask(req, task)) {
        return res.status(403).json({ success: false, message: '无权执行该定时任务' });
      }
      // 异步执行，立即返回，避免 HTTP 超时
      setImmediate(() => {
        runScheduleTask(req.params.id, {
          triggerType: 'manual',
          userId: req.psUser?.id || null,
          publishVisitor: false,
        }).catch((err) => {
          console.error('[competitor-schedule/run]', err);
        });
      });
      res.status(202).json({
        success: true,
        message: '已开始执行，完成后将发送邮件；可在执行日志中查看进度',
      });
    } catch (e) {
      res.status(500).json({ success: false, message: clientSafeErrorMessage(e, '触发失败') });
    }
  });
}

module.exports = { registerCompetitorScheduleRoutes };
