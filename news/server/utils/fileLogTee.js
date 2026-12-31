'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_RETENTION_DAYS = 90;
const FILE_MODE = 0o640;
const DIR_MODE = 0o750;
const LOG_NAME_RE = /^app-\d{4}-\d{2}-\d{2}\.log$/;

let installed = false;
let currentDate = '';
let fd = null;
let logDir = '';
let origStdoutWrite = null;
let origStderrWrite = null;
let nowFn = () => new Date();
let retentionDays = DEFAULT_RETENTION_DAYS;
let fileWriteFailed = false;
let warnedWriteFailure = false;

function pad(n) {
  return String(n).padStart(2, '0');
}

function localDateStamp(d = nowFn()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function resolveLogDir() {
  if (process.env.APP_LOG_DIR) return path.resolve(process.env.APP_LOG_DIR);
  if (process.env.APP_FILE_LOG_DIR) return path.resolve(process.env.APP_FILE_LOG_DIR);
  if (fs.existsSync('/app/logs') || process.cwd() === '/app') {
    return '/app/logs/app';
  }
  return path.resolve(__dirname, '../../logs/app');
}

function currentLogPath() {
  if (!logDir || !currentDate) return '';
  return path.join(logDir, `app-${currentDate}.log`);
}

function pruneOldLogs(dir) {
  const cutoff = nowFn().getTime() - retentionDays * 24 * 60 * 60 * 1000;
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (_) {
    return;
  }
  for (const name of names) {
    if (!LOG_NAME_RE.test(name)) continue;
    const full = path.join(dir, name);
    try {
      const st = fs.statSync(full);
      if (st.mtimeMs < cutoff) fs.unlinkSync(full);
    } catch (_) {
      // 清理失败不影响业务
    }
  }
}

function closeFd() {
  if (fd == null) return;
  const prev = fd;
  fd = null;
  try {
    fs.closeSync(prev);
  } catch (_) {
    // ignore
  }
}

function openFdForDate(dateStamp) {
  const filePath = path.join(logDir, `app-${dateStamp}.log`);
  const nextFd = fs.openSync(filePath, 'a', FILE_MODE);
  try {
    fs.fchmodSync(nextFd, FILE_MODE);
  } catch (_) {
    // Windows 本地开发可能不支持
  }
  closeFd();
  fd = nextFd;
  currentDate = dateStamp;
  fileWriteFailed = false;
  return nextFd;
}

function warnWriteFailure(err) {
  if (warnedWriteFailure) return;
  warnedWriteFailure = true;
  const message = err && err.message ? err.message : String(err || 'unknown');
  const line = `[file-log] 写入失败，仍继续输出到标准输出: ${message}\n`;
  try {
    if (origStderrWrite) origStderrWrite(line);
    else process.stderr.write(line);
  } catch (_) {
    // ignore
  }
}

function ensureFd() {
  const today = localDateStamp();
  if (fd != null && currentDate === today && !fileWriteFailed) return fd;
  if (currentDate && currentDate !== today) pruneOldLogs(logDir);
  return openFdForDate(today);
}

function writeToFile(chunk, encoding) {
  if (!installed && fd == null) return;
  try {
    const currentFd = ensureFd();
    if (currentFd == null || fileWriteFailed) return;
    if (typeof chunk === 'string') {
      fs.writeSync(currentFd, chunk, encoding || 'utf8');
    } else if (Buffer.isBuffer(chunk)) {
      fs.writeSync(currentFd, chunk);
    } else if (chunk != null) {
      fs.writeSync(currentFd, String(chunk));
    }
  } catch (err) {
    fileWriteFailed = true;
    closeFd();
    warnWriteFailure(err);
  }
}

function wrapWrite(origWrite) {
  return function patchedWrite(chunk, encoding, cb) {
    writeToFile(chunk, typeof encoding === 'string' ? encoding : undefined);
    return origWrite(chunk, encoding, cb);
  };
}

function installFileLogTee(options = {}) {
  if (installed) {
    return { enabled: true, logDir, logPath: currentLogPath() };
  }
  if (process.env.APP_FILE_LOG === '0' && !options.force) {
    return { enabled: false };
  }

  nowFn = typeof options.now === 'function' ? options.now : () => new Date();
  retentionDays = Number(options.retentionDays) > 0
    ? Number(options.retentionDays)
    : DEFAULT_RETENTION_DAYS;
  logDir = options.logDir ? path.resolve(options.logDir) : resolveLogDir();
  warnedWriteFailure = false;
  fileWriteFailed = false;

  try {
    fs.mkdirSync(logDir, { recursive: true, mode: DIR_MODE });
    try {
      fs.chmodSync(logDir, DIR_MODE);
    } catch (_) {
      // Windows 本地开发可能不支持
    }
    pruneOldLogs(logDir);
    origStdoutWrite = process.stdout.write.bind(process.stdout);
    origStderrWrite = process.stderr.write.bind(process.stderr);
    openFdForDate(localDateStamp());
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    try {
      process.stderr.write(`[file-log] 无法写入 ${logDir}: ${message}\n`);
    } catch (_) {
      // ignore
    }
    return { enabled: false, logDir, error: err };
  }

  process.stdout.write = wrapWrite(origStdoutWrite);
  process.stderr.write = wrapWrite(origStderrWrite);
  installed = true;

  const logPath = currentLogPath();
  process.stdout.write(`[file-log] 应用日志同时写入 ${logPath}\n`);
  return { enabled: true, logDir, logPath };
}

function uninstallFileLogTee() {
  if (!installed) return;
  process.stdout.write = origStdoutWrite;
  process.stderr.write = origStderrWrite;
  closeFd();
  installed = false;
  currentDate = '';
  logDir = '';
  origStdoutWrite = null;
  origStderrWrite = null;
  nowFn = () => new Date();
  retentionDays = DEFAULT_RETENTION_DAYS;
  fileWriteFailed = false;
  warnedWriteFailure = false;
}

process.on('exit', () => {
  closeFd();
});

module.exports = {
  installFileLogTee,
  uninstallFileLogTee,
  resolveLogDir,
  localDateStamp,
};
