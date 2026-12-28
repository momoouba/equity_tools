'use strict';

function isAdminUser(user) {
  if (!user || user.publishVisitor) return false;
  if (String(user.role || '').trim().toLowerCase() === 'admin') return true;
  return String(user.account || '').trim().toLowerCase() === 'admin';
}

function stripRunList(list) {
  if (!Array.isArray(list)) return [];
  return list.map((row) => ({
    id: row.id,
    created_at: row.created_at,
    finished_at: row.finished_at,
    relation_count: row.relation_count,
    ai_relation_count: row.ai_relation_count,
    version_label: row.version_label,
  }));
}

function stripSummaryForViewer(summary, admin) {
  if (admin || !summary || typeof summary !== 'object') return summary;
  const why = summary.why_text || '';
  return {
    ...summary,
    run_status: null,
    run_message: null,
    progress: null,
    process_text: '',
    steps: [],
    full_text: why,
  };
}

function viewerHasAnalysis(row) {
  const label = String(row?.analysis_status_label || '');
  if (/已完成|已分析|成功/.test(label)) return true;
  if (Number(row?.relation_count) > 0 || Number(row?.ai_relation_count) > 0) return true;
  return false;
}

function stripH5ProgressRow(row) {
  if (!row || typeof row !== 'object') return row;
  const next = { ...row };
  delete next.progress_percent;
  delete next.is_running;
  delete next.current_step_label;
  delete next.analysis_status;
  delete next.pipeline_error;
  delete next.latest_run_id;
  next.analysis_status_clickable = false;
  next.analysis_status_label = viewerHasAnalysis(next) ? '已分析' : '未分析';
  return next;
}

function stripPreInvestmentListForViewer(list, admin) {
  if (admin || !Array.isArray(list)) return list;
  return list.map((row) => stripH5ProgressRow(row));
}

function stripScheduleTaskForViewer(task, admin) {
  if (admin || !task || typeof task !== 'object') return task;
  const next = { ...task };
  delete next.last_run_at;
  delete next.last_run_status;
  delete next.last_run_summary;
  return next;
}

module.exports = {
  isAdminUser,
  stripRunList,
  stripSummaryForViewer,
  stripH5ProgressRow,
  stripPreInvestmentListForViewer,
  stripScheduleTaskForViewer,
};
