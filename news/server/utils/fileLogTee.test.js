'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const teePath = path.join(__dirname, 'fileLogTee.js');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'file-log-tee-'));
}

function readTodayLog(dir, stamp) {
  return fs.readFileSync(path.join(dir, `app-${stamp}.log`), 'utf8');
}

function runNode(script, env) {
  const result = spawnSync(process.execPath, ['-e', script], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || `exit ${result.status}`);
  }
  return result;
}

function todayStamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function testTeeCapturesStdoutAndStderr() {
  const dir = makeTempDir();
  const stamp = todayStamp();
  const script = `
    const { installFileLogTee } = require(${JSON.stringify(teePath)});
    installFileLogTee({ logDir: ${JSON.stringify(dir)}, force: true });
    console.log('hello-out');
    console.error('hello-err');
  `;
  const result = runNode(script, { APP_FILE_LOG: '1' });
  assert.match(result.stdout, /hello-out/);
  assert.match(result.stderr, /hello-err/);
  const text = readTodayLog(dir, stamp);
  assert.match(text, /hello-out/);
  assert.match(text, /hello-err/);
  assert.match(text, /\[file-log\] 应用日志同时写入/);
}

function testImmediateReadAfterWrite() {
  const dir = makeTempDir();
  const stamp = todayStamp();
  const script = `
    const fs = require('fs');
    const path = require('path');
    const { installFileLogTee } = require(${JSON.stringify(teePath)});
    installFileLogTee({ logDir: ${JSON.stringify(dir)}, force: true });
    console.log('sync-now');
    const text = fs.readFileSync(path.join(${JSON.stringify(dir)}, 'app-${stamp}.log'), 'utf8');
    if (!text.includes('sync-now')) process.exit(3);
  `;
  runNode(script, { APP_FILE_LOG: '1' });
}

function testDisableEnvSkipsFile() {
  const dir = makeTempDir();
  const stamp = todayStamp();
  const script = `
    const { installFileLogTee } = require(${JSON.stringify(teePath)});
    const result = installFileLogTee({ logDir: ${JSON.stringify(dir)} });
    if (result.enabled) process.exit(2);
    console.log('no-file');
  `;
  const result = runNode(script, { APP_FILE_LOG: '0' });
  assert.match(result.stdout, /no-file/);
  assert.strictEqual(fs.existsSync(path.join(dir, `app-${stamp}.log`)), false);
}

function testRetentionDeletesOldFiles() {
  const dir = makeTempDir();
  const oldFile = path.join(dir, 'app-2020-01-01.log');
  fs.writeFileSync(oldFile, 'old\n');
  const oldTime = new Date('2020-01-02T00:00:00Z');
  fs.utimesSync(oldFile, oldTime, oldTime);
  const keepFile = path.join(dir, 'notes.txt');
  fs.writeFileSync(keepFile, 'keep\n');

  const script = `
    const { installFileLogTee } = require(${JSON.stringify(teePath)});
    installFileLogTee({
      logDir: ${JSON.stringify(dir)},
      force: true,
      retentionDays: 90,
      now: () => new Date('2026-12-31T12:00:00+08:00'),
    });
  `;
  runNode(script, { APP_FILE_LOG: '1' });
  assert.strictEqual(fs.existsSync(oldFile), false);
  assert.strictEqual(fs.existsSync(keepFile), true);
  assert.strictEqual(fs.existsSync(path.join(dir, 'app-2026-12-31.log')), true);
}

function testUnwritableDirDoesNotCrash() {
  const dir = makeTempDir();
  const blocked = path.join(dir, 'not-a-dir');
  fs.writeFileSync(blocked, 'x');
  const script = `
    const { installFileLogTee } = require(${JSON.stringify(teePath)});
    const result = installFileLogTee({ logDir: ${JSON.stringify(blocked)}, force: true });
    if (result.enabled) process.exit(2);
    console.log('still-running');
  `;
  const result = runNode(script, { APP_FILE_LOG: '1' });
  assert.match(result.stdout, /still-running/);
  assert.match(result.stderr, /无法写入/);
}

testTeeCapturesStdoutAndStderr();
testImmediateReadAfterWrite();
testDisableEnvSkipsFile();
testRetentionDeletesOldFiles();
testUnwritableDirDoesNotCrash();
console.log('fileLogTee.test.js ok');
