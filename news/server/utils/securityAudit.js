'use strict';

const db = require('../db');
const { generateId } = require('./idGenerator');

const DRILL_NAME = /pentest|probe|attacker|victim/i;
const BURST_WINDOW_MS = 5 * 60 * 1000;
const BURST_THRESHOLD = 20;
const bursts = new Map();

function isDrillName(value) {
  return DRILL_NAME.test(String(value || ''));
}

function clip(value, max) {
  const text = String(value == null ? '' : value).trim();
  if (!text) return null;
  return text.slice(0, max);
}

function actorId(req) {
  if (!req) return null;
  return clip(req.currentUserId || req.headers?.['x-user-id'], 32);
}

function raiseAlert(kind, fields) {
  const parts = [
    `[安全告警] kind=${kind}`,
    `action=${fields.action || ''}`,
    `user=${fields.userId || ''}`,
    `path=${fields.path || ''}`,
    `target=${fields.target || ''}`,
    `result=${fields.result || ''}`,
    `rid=${fields.requestId || ''}`
  ];
  console.warn(parts.join(' '));
}

/**
 * 关键写入审计。失败只打日志，不打断原请求。
 * 不记录密码、令牌、主机和端口。
 */
async function recordSecurityEvent({ req, action, target, result, httpStatus, alertKind }) {
  const userId = actorId(req);
  const requestId = clip(req?.requestId || req?.headers?.['x-request-id'], 64);
  const method = clip(req?.method, 8);
  const path = clip(req?.originalUrl || req?.path, 255);
  const fields = {
    action: clip(action, 64) || 'unknown',
    userId,
    path,
    target: clip(target, 255),
    result: clip(result, 32) || 'success',
    requestId
  };
  console.log(
    `[安全审计] action=${fields.action} user=${fields.userId || ''} path=${fields.path || ''} target=${fields.target || ''} result=${fields.result} rid=${fields.requestId || ''}`
  );
  if (alertKind) raiseAlert(alertKind, fields);
  try {
    const id = await generateId('security_audit');
    await db.execute(
      `INSERT INTO security_audit
       (F_Id, request_id, user_id, method, path, action, target_name, result, http_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        requestId,
        userId,
        method,
        path,
        fields.action,
        fields.target,
        fields.result,
        httpStatus == null ? null : Number(httpStatus)
      ]
    );
  } catch (err) {
    console.error('[安全审计] 写入失败:', err.message || err);
  }
}

function noteConnectionFailures(names, context) {
  const now = Date.now();
  const list = Array.isArray(names) ? names : [];
  for (const raw of list) {
    const name = String(raw || '').trim() || '(未命名)';
    let bucket = bursts.get(name);
    if (!bucket || now - bucket.start > BURST_WINDOW_MS) {
      bucket = { start: now, count: 0, burstAlerted: false, drillAlerted: false };
    }
    bucket.count += 1;
    bursts.set(name, bucket);
    const req = {
      currentUserId: context?.userId || null,
      requestId: context?.requestId || null,
      method: 'CONNECT',
      originalUrl: '/internal/external-db/connect'
    };
    if (isDrillName(name) && !bucket.drillAlerted) {
      bucket.drillAlerted = true;
      raiseAlert('drill_name', {
        action: 'external_db.connect',
        userId: context?.userId || '',
        path: req.originalUrl,
        target: name,
        result: 'failed',
        requestId: context?.requestId || ''
      });
    }
    if (bucket.count >= BURST_THRESHOLD && !bucket.burstAlerted) {
      bucket.burstAlerted = true;
      raiseAlert('connection_burst', {
        action: 'external_db.connect',
        userId: context?.userId || '',
        path: req.originalUrl,
        target: name,
        result: `failed_${bucket.count}`,
        requestId: context?.requestId || ''
      });
    }
  }
}

module.exports = {
  isDrillName,
  recordSecurityEvent,
  noteConnectionFailures
};
