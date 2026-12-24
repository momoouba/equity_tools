'use strict';

const assert = require('assert');
const { assertReadOnlyExternalSql, isReadOnlyExternalSql } = require('./safeExternalSql');

function rejects(sql) {
  let blocked = false;
  try {
    assertReadOnlyExternalSql(sql);
  } catch (err) {
    blocked = err && err.code === 'EXTERNAL_SQL_BLOCKED';
  }
  assert.strictEqual(blocked, true, `should reject: ${sql}`);
}

assert.strictEqual(assertReadOnlyExternalSql('SELECT 1'), 'SELECT 1');
assert.strictEqual(assertReadOnlyExternalSql('  select id from t;  '), 'select id from t');
assert.strictEqual(
  assertReadOnlyExternalSql('WITH x AS (SELECT 1 AS id) SELECT * FROM x'),
  'WITH x AS (SELECT 1 AS id) SELECT * FROM x'
);
assert.ok(isReadOnlyExternalSql('-- comment\nSELECT 1'));
assert.ok(isReadOnlyExternalSql('/* c */ WITH x AS (SELECT 1) SELECT * FROM x'));
assert.ok(isReadOnlyExternalSql("SELECT ';' AS x"));
assert.ok(isReadOnlyExternalSql('SELECT REPLACE(name, "a", "b") FROM t'));
assert.ok(isReadOnlyExternalSql('(SELECT 1)'));
assert.ok(isReadOnlyExternalSql('WITH cte (a) AS (SELECT 1) SELECT a FROM cte'));

rejects('');
rejects('INSERT INTO t VALUES (1)');
rejects('SELECT 1; DROP TABLE t');
rejects('SELECTIVE 1');
rejects('WITH x AS (DELETE FROM t RETURNING *) SELECT * FROM x');
rejects('WITH x AS (SELECT 1) DELETE FROM t');
rejects('WITH x AS (SELECT 1) INSERT INTO t SELECT * FROM x');
rejects("SELECT * FROM t INTO OUTFILE '/tmp/x'");
rejects('SELECT * FROM t INTO DUMPFILE "/tmp/x"');
rejects('SELECT * FROM t FOR UPDATE');
rejects('UPDATE t SET a = 1');
rejects("SELECT LOAD_FILE('/etc/passwd')");
rejects("SELECT pg_read_file('/etc/passwd')");
rejects("SELECT 1 /*!50000 INTO OUTFILE '/tmp/x' */");
rejects('SELECT /*+ MAX_EXECUTION_TIME(1) */ 1');
rejects('SELECT /*M!100000 INTO OUTFILE "/tmp/x" */ 1');
assert.ok(isReadOnlyExternalSql('SELECT 1 /* normal comment */'));

console.log('safeExternalSql.test.js ok');
