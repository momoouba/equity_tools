'use strict';

const crypto = require('crypto');
const db = require('../../db');
const { generateId } = require('../idGenerator');

const REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;
const BROWSER_MS = 12 * 60 * 60 * 1000;
const SLIDE_GAP_MS = 60 * 60 * 1000;

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function newToken() {
  return crypto.randomBytes(32).toString('hex');
}

async function createSession({ userId, rememberMe, ip, userAgent }) {
  const token = newToken();
  const remember = rememberMe ? 1 : 0;
  const expiresAt = new Date(Date.now() + (remember ? REMEMBER_MS : BROWSER_MS));
  const id = await generateId('user_sessions');
  await db.execute(
    `INSERT INTO user_sessions (
       F_Id, user_id, token_hash, remember_me, expires_at, last_seen_at, request_ip, user_agent
     ) VALUES (?, ?, ?, ?, ?, NOW(), ?, ?)`,
    [
      id,
      String(userId),
      sha256(token),
      remember,
      expiresAt,
      ip ? String(ip).slice(0, 64) : null,
      userAgent ? String(userAgent).slice(0, 255) : null,
    ]
  );
  return { token, expiresAt, rememberMe: !!remember };
}

async function openSession(rawToken) {
  const token = String(rawToken || '').trim();
  if (!token) return null;
  const tokenHash = sha256(token);
  const rows = await db.query(
    `SELECT s.token_hash, s.user_id, s.remember_me, s.expires_at, s.last_seen_at, s.revoked_at,
            u.role, u.account_status, u.must_change_password
     FROM user_sessions s
     INNER JOIN users u ON u.F_Id = s.user_id
     WHERE s.token_hash = ?
     LIMIT 1`,
    [tokenHash]
  );
  const row = rows[0];
  if (!row || row.revoked_at) return null;
  if (String(row.account_status || '') !== 'active') return null;
  const expiresMs = new Date(row.expires_at).getTime();
  if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) return null;

  const lastMs = new Date(row.last_seen_at).getTime();
  let expiresAt = new Date(expiresMs);
  if (!Number.isFinite(lastMs) || Date.now() - lastMs >= SLIDE_GAP_MS) {
    if (Number(row.remember_me) === 1) {
      expiresAt = new Date(Date.now() + REMEMBER_MS);
    }
    await db.execute(
      `UPDATE user_sessions
       SET last_seen_at = NOW(), expires_at = ?
       WHERE token_hash = ? AND revoked_at IS NULL`,
      [expiresAt, tokenHash]
    );
  }

  return {
    tokenHash,
    userId: String(row.user_id),
    role: row.role || 'user',
    mustChangePassword: Number(row.must_change_password) === 1,
    rememberMe: Number(row.remember_me) === 1,
    expiresAt,
  };
}

async function revokeSessionToken(rawToken) {
  const token = String(rawToken || '').trim();
  if (!token) return;
  await db.execute(
    `UPDATE user_sessions SET revoked_at = NOW() WHERE token_hash = ? AND revoked_at IS NULL`,
    [sha256(token)]
  );
}

async function revokeUserSessions(userId) {
  if (!userId) return;
  await db.execute(
    `UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = ? AND revoked_at IS NULL`,
    [String(userId)]
  );
}

function readBearer(req) {
  const header = req.headers.authorization || req.headers.Authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  const alt = req.headers['x-session-token'];
  return alt ? String(alt).trim() : '';
}

module.exports = {
  createSession,
  openSession,
  revokeSessionToken,
  revokeUserSessions,
  readBearer,
};
