'use strict';

const crypto = require('crypto');
const db = require('../../db');
const { generateId } = require('../idGenerator');
const { sendLoginVerifyCode } = require('../sms/smsNotifyService');

const CODE_TTL_MS = 5 * 60 * 1000;
const RESEND_GAP_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;
const MAX_SENDS_PER_TICKET = 5;
const MAX_SENDS_PER_HOUR = 5;
const MAX_SENDS_PER_IP_HOUR = 20;

function fail(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function smsHmacSecret() {
  const secret = String(
    process.env.LOGIN_SMS_SECRET
    || process.env.APP_SECRET
    || process.env.JWT_SECRET
    || process.env.WEWE_LIVE_QR_SECRET
    || process.env.DB_PASSWORD
    || ''
  ).trim();
  if (!secret) {
    throw fail(503, '登录验证码暂不可用');
  }
  return secret;
}

function hashCode(code) {
  return crypto.createHmac('sha256', smsHmacSecret()).update(String(code)).digest('hex');
}

function codesMatch(given, storedHash) {
  const givenHash = hashCode(given);
  const left = Buffer.from(givenHash, 'hex');
  const right = Buffer.from(String(storedHash || ''), 'hex');
  if (left.length !== 32 || right.length !== 32) return false;
  return crypto.timingSafeEqual(left, right);
}

function randomCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

function maskPhone(phone) {
  const s = String(phone || '');
  if (s.length < 7) return '****';
  return `${s.slice(0, 3)}****${s.slice(-4)}`;
}

function assertMobile(phone) {
  const value = String(phone || '').trim();
  if (!/^1[3-9]\d{9}$/.test(value)) {
    throw fail(403, '该账号未绑定可用手机号，请联系管理员');
  }
  return value;
}

async function assertSendQuota(userId, ip) {
  const userRows = await db.query(
    `SELECT COUNT(*) AS n
     FROM login_sms_challenges
     WHERE user_id = ? AND F_CreatorTime > DATE_SUB(NOW(), INTERVAL 1 HOUR)`,
    [userId]
  );
  if (Number(userRows[0]?.n || 0) >= MAX_SENDS_PER_HOUR) {
    throw fail(429, '验证码发送过于频繁，请一小时后再试');
  }
  if (!ip) return;
  const ipRows = await db.query(
    `SELECT COUNT(*) AS n
     FROM login_sms_challenges
     WHERE request_ip = ? AND F_CreatorTime > DATE_SUB(NOW(), INTERVAL 1 HOUR)`,
    [ip]
  );
  if (Number(ipRows[0]?.n || 0) >= MAX_SENDS_PER_IP_HOUR) {
    throw fail(429, '验证码发送过于频繁，请一小时后再试');
  }
}

async function insertChallenge({ userId, phone, ip, code, ticket }) {
  const id = await generateId('login_sms_challenges');
  const expiresAt = new Date(Date.now() + CODE_TTL_MS);
  await db.execute(
    `INSERT INTO login_sms_challenges (
       F_Id, user_id, ticket_hash, code_hash, expires_at, attempts, send_count, last_sent_at, request_ip
     ) VALUES (?, ?, ?, ?, ?, 0, 1, NOW(), ?)`,
    [id, String(userId), sha256(ticket), hashCode(code), expiresAt, ip || null]
  );
  return id;
}

async function beginLoginSms(user, { ip } = {}) {
  smsHmacSecret();
  const phone = assertMobile(user.phone);
  const requestIp = ip ? String(ip).slice(0, 64) : '';
  await assertSendQuota(user.id, requestIp);
  const ticket = crypto.randomBytes(32).toString('hex');
  const code = randomCode();
  const id = await insertChallenge({
    userId: user.id,
    phone,
    ip: requestIp,
    code,
    ticket,
  });
  try {
    await sendLoginVerifyCode({ phone, code, userId: user.id });
  } catch (err) {
    await db.execute('DELETE FROM login_sms_challenges WHERE F_Id = ?', [id]);
    if (err.statusCode) throw err;
    console.error('[loginSms] 发送失败', err.message);
    throw fail(503, `验证码发送失败：${String(err.message || '请稍后重试').slice(0, 80)}`);
  }
  return {
    loginTicket: ticket,
    phoneMask: maskPhone(phone),
    expiresIn: Math.floor(CODE_TTL_MS / 1000),
    resendAfter: Math.floor(RESEND_GAP_MS / 1000),
  };
}

async function loadTicket(loginTicket) {
  const ticket = String(loginTicket || '').trim();
  if (!ticket) throw fail(400, '验证码已失效，请重新登录');
  const rows = await db.query(
    `SELECT F_Id, user_id, code_hash, expires_at, attempts, send_count, last_sent_at, consumed_at
     FROM login_sms_challenges
     WHERE ticket_hash = ?
     LIMIT 1`,
    [sha256(ticket)]
  );
  const row = rows[0];
  if (!row || row.consumed_at) throw fail(400, '验证码已失效，请重新登录');
  return row;
}

async function resendLoginSms(loginTicket) {
  smsHmacSecret();
  const row = await loadTicket(loginTicket);
  if (new Date(row.expires_at).getTime() <= Date.now() && Number(row.send_count) >= MAX_SENDS_PER_TICKET) {
    throw fail(400, '验证码已失效，请重新登录');
  }
  const lastMs = new Date(row.last_sent_at).getTime();
  const waitMs = RESEND_GAP_MS - (Date.now() - lastMs);
  if (Number.isFinite(lastMs) && waitMs > 0) {
    throw fail(429, `请${Math.ceil(waitMs / 1000)}秒后再获取验证码`);
  }
  if (Number(row.send_count) >= MAX_SENDS_PER_TICKET) {
    throw fail(429, '验证码发送过于频繁，请重新登录');
  }
  const sentRows = await db.query(
    `SELECT COALESCE(SUM(send_count), 0) AS n
     FROM login_sms_challenges
     WHERE user_id = ? AND last_sent_at > DATE_SUB(NOW(), INTERVAL 1 HOUR)`,
    [row.user_id]
  );
  if (Number(sentRows[0]?.n || 0) >= MAX_SENDS_PER_HOUR) {
    throw fail(429, '验证码发送过于频繁，请一小时后再试');
  }
  const users = await db.query('SELECT F_Id AS id, phone, account_status FROM users WHERE F_Id = ? LIMIT 1', [row.user_id]);
  const user = users[0];
  if (!user || user.account_status !== 'active') throw fail(403, '账号已被禁用');
  const phone = assertMobile(user.phone);
  const code = randomCode();
  try {
    await sendLoginVerifyCode({ phone, code, userId: user.id });
  } catch (err) {
    if (err.statusCode) throw err;
    console.error('[loginSms] 重发失败', err.message);
    throw fail(503, `验证码发送失败：${String(err.message || '请稍后重试').slice(0, 80)}`);
  }
  const expiresAt = new Date(Date.now() + CODE_TTL_MS);
  await db.execute(
    `UPDATE login_sms_challenges
     SET code_hash = ?, expires_at = ?, attempts = 0, send_count = send_count + 1, last_sent_at = NOW()
     WHERE F_Id = ? AND consumed_at IS NULL`,
    [hashCode(code), expiresAt, row.F_Id]
  );
  return {
    phoneMask: maskPhone(phone),
    expiresIn: Math.floor(CODE_TTL_MS / 1000),
    resendAfter: Math.floor(RESEND_GAP_MS / 1000),
  };
}

async function consumeLoginSms(loginTicket, code) {
  const row = await loadTicket(loginTicket);
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    await db.execute('UPDATE login_sms_challenges SET consumed_at = NOW() WHERE F_Id = ?', [row.F_Id]);
    throw fail(400, '验证码已过期，请重新获取');
  }
  if (Number(row.attempts) >= MAX_ATTEMPTS) {
    await db.execute('UPDATE login_sms_challenges SET consumed_at = NOW() WHERE F_Id = ?', [row.F_Id]);
    throw fail(400, '验证码错误次数过多，请重新获取');
  }
  const given = String(code || '').trim();
  const matched = /^[0-9]{6}$/.test(given) && codesMatch(given, row.code_hash);
  if (!matched) {
    await db.execute(
      'UPDATE login_sms_challenges SET attempts = attempts + 1 WHERE F_Id = ? AND consumed_at IS NULL',
      [row.F_Id]
    );
    if (Number(row.attempts) + 1 >= MAX_ATTEMPTS) {
      await db.execute('UPDATE login_sms_challenges SET consumed_at = NOW() WHERE F_Id = ?', [row.F_Id]);
      throw fail(400, '验证码错误次数过多，请重新获取');
    }
    throw fail(400, '验证码错误');
  }
  const result = await db.execute(
    `UPDATE login_sms_challenges
     SET consumed_at = NOW()
     WHERE F_Id = ? AND consumed_at IS NULL AND attempts < ? AND expires_at > NOW()`,
    [row.F_Id, MAX_ATTEMPTS]
  );
  if (!result || !result.affectedRows) throw fail(400, '验证码已失效，请重新登录');
  return String(row.user_id);
}

module.exports = {
  beginLoginSms,
  resendLoginSms,
  consumeLoginSms,
  maskPhone,
  randomCode,
};
