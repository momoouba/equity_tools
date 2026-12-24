'use strict';

class ExternalSqlError extends Error {
  constructor(message) {
    super(message);
    this.code = 'EXTERNAL_SQL_BLOCKED';
  }
}

function fail(message) {
  throw new ExternalSqlError(message);
}

function skipWsAndComments(sql, index) {
  const n = sql.length;
  let i = index;
  while (i < n) {
    const c = sql[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f') {
      i += 1;
      continue;
    }
    if (c === '-' && sql[i + 1] === '-') {
      i += 2;
      while (i < n && sql[i] !== '\n') i += 1;
      continue;
    }
    if (c === '#') {
      i += 1;
      while (i < n && sql[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && sql[i + 1] === '*') {
      const marker = sql[i + 2];
      const marker2 = sql[i + 3];
      if (marker === '!' || marker === '+' || ((marker === 'M' || marker === 'm') && marker2 === '!')) {
        fail('SQL 不允许使用可执行注释');
      }
      i += 2;
      while (i < n - 1 && !(sql[i] === '*' && sql[i + 1] === '/')) i += 1;
      if (i >= n - 1) fail('SQL 注释未闭合');
      i += 2;
      continue;
    }
    break;
  }
  return i;
}

function readQuoted(sql, index) {
  const quote = sql[index];
  let i = index + 1;
  while (i < sql.length) {
    if (sql[i] === '\\') {
      i += 2;
      continue;
    }
    if (sql[i] === quote) {
      if (quote !== '`' && sql[i + 1] === quote) {
        i += 2;
        continue;
      }
      return i + 1;
    }
    i += 1;
  }
  fail('SQL 字符串未闭合');
}

function readDollarQuote(sql, index) {
  if (sql[index] !== '$') return -1;
  let j = index + 1;
  while (j < sql.length && /[A-Za-z0-9_]/.test(sql[j])) j += 1;
  if (sql[j] !== '$') return -1;
  const tag = sql.slice(index, j + 1);
  const end = sql.indexOf(tag, j + 1);
  if (end === -1) fail('SQL 字符串未闭合');
  return end + tag.length;
}

function skipLiteral(sql, index) {
  const c = sql[index];
  if (c === "'" || c === '"' || c === '`') return readQuoted(sql, index);
  if (c === '$') {
    const next = readDollarQuote(sql, index);
    if (next !== -1) return next;
  }
  return -1;
}

function readIdent(sql, index) {
  const i = skipWsAndComments(sql, index);
  if (i >= sql.length) return { word: '', next: i };
  const literal = skipLiteral(sql, i);
  if (literal !== -1) return { word: '', next: literal };
  const match = sql.slice(i).match(/^[A-Za-z_][A-Za-z0-9_]*/);
  if (!match) return { word: '', next: i };
  return { word: match[0].toUpperCase(), next: i + match[0].length };
}

function skipBalancedParens(sql, index) {
  if (sql[index] !== '(') fail('SQL 括号不匹配');
  let i = index + 1;
  let depth = 1;
  while (i < sql.length && depth > 0) {
    const skippedComment = skipWsAndComments(sql, i);
    if (skippedComment !== i) {
      i = skippedComment;
      continue;
    }
    const literalEnd = skipLiteral(sql, i);
    if (literalEnd !== -1) {
      i = literalEnd;
      continue;
    }
    if (sql[i] === '(') depth += 1;
    else if (sql[i] === ')') depth -= 1;
    i += 1;
  }
  if (depth !== 0) fail('SQL 括号不匹配');
  return i;
}

function stripTrailingSemicolon(sql) {
  let end = sql.length;
  while (end > 0 && /\s/.test(sql[end - 1])) end -= 1;
  if (end > 0 && sql[end - 1] === ';') {
    end -= 1;
    while (end > 0 && /\s/.test(sql[end - 1])) end -= 1;
  }
  return sql.slice(0, end);
}

function assertSingleStatement(sql) {
  let i = 0;
  while (i < sql.length) {
    const skipped = skipWsAndComments(sql, i);
    if (skipped !== i) {
      i = skipped;
      continue;
    }
    const literalEnd = skipLiteral(sql, i);
    if (literalEnd !== -1) {
      i = literalEnd;
      continue;
    }
    if (sql[i] === ';') fail('仅允许单条 SELECT / WITH 查询，不能包含多条语句');
    i += 1;
  }
}

function scanForbiddenClauses(sql) {
  let i = 0;
  let normalized = '';
  while (i < sql.length) {
    const skipped = skipWsAndComments(sql, i);
    if (skipped !== i) {
      normalized += ' ';
      i = skipped;
      continue;
    }
    const literalEnd = skipLiteral(sql, i);
    if (literalEnd !== -1) {
      normalized += ' ';
      i = literalEnd;
      continue;
    }
    normalized += sql[i];
    i += 1;
  }
  const upper = normalized.toUpperCase();
  if (/\bINTO\s+(OUTFILE|DUMPFILE)\b/.test(upper)) {
    fail('SELECT 中不允许使用 INTO OUTFILE / DUMPFILE');
  }
  if (/\bINTO\b/.test(upper)) {
    fail('只读查询不允许使用 INTO');
  }
  if (/\bFOR\s+UPDATE\b/.test(upper) || /\bFOR\s+SHARE\b/.test(upper) || /\bLOCK\s+IN\s+SHARE\s+MODE\b/.test(upper)) {
    fail('只读查询不允许加锁');
  }
  if (/\b(LOAD_FILE|PG_READ_FILE|PG_READ_BINARY_FILE|PG_LS_DIR|PG_STAT_FILE|LO_IMPORT|LO_EXPORT)\s*\(/.test(upper)) {
    fail('只读查询不允许读取数据库主机文件');
  }
}

function assertReadOnlyQuery(sql, depth) {
  if (depth > 20) fail('SQL 嵌套过深');
  let i = skipWsAndComments(sql, 0);
  while (sql[i] === '(') {
    const close = skipBalancedParens(sql, i);
    const inner = sql.slice(i + 1, close - 1);
    const rest = skipWsAndComments(sql, close);
    if (rest < sql.length) fail('仅允许 SELECT / WITH 查询');
    return assertReadOnlyQuery(inner, depth + 1);
  }

  const first = readIdent(sql, i);
  if (first.word === 'SELECT') {
    scanForbiddenClauses(sql);
    return;
  }
  if (first.word !== 'WITH') fail('仅允许 SELECT / WITH 查询');

  i = first.next;
  const maybeRecursive = readIdent(sql, i);
  if (maybeRecursive.word === 'RECURSIVE') i = maybeRecursive.next;

  while (true) {
    i = skipWsAndComments(sql, i);
    if (sql[i] === '"' || sql[i] === '`') {
      i = readQuoted(sql, i);
    } else {
      const name = readIdent(sql, i);
      if (!name.word) fail('WITH 子句缺少名称');
      i = name.next;
    }

    i = skipWsAndComments(sql, i);
    if (sql[i] === '(') i = skipBalancedParens(sql, i);

    const asKeyword = readIdent(sql, i);
    if (asKeyword.word !== 'AS') fail('WITH 子句必须使用 AS');
    i = asKeyword.next;

    const materialized = readIdent(sql, i);
    if (materialized.word === 'NOT') {
      const next = readIdent(sql, materialized.next);
      if (next.word !== 'MATERIALIZED') fail('WITH 子句格式无效');
      i = next.next;
    } else if (materialized.word === 'MATERIALIZED') {
      i = materialized.next;
    }

    i = skipWsAndComments(sql, i);
    if (sql[i] !== '(') fail('WITH 子句缺少查询体');
    const bodyEnd = skipBalancedParens(sql, i);
    assertReadOnlyQuery(sql.slice(i + 1, bodyEnd - 1), depth + 1);
    i = skipWsAndComments(sql, bodyEnd);
    if (sql[i] === ',') {
      i += 1;
      continue;
    }
    break;
  }

  const rest = sql.slice(i).trim();
  if (!rest) fail('WITH 之后必须是 SELECT 查询');
  assertReadOnlyQuery(rest, depth + 1);
  scanForbiddenClauses(sql);
}

function assertReadOnlyExternalSql(sql) {
  const text = String(sql == null ? '' : sql).trim();
  if (!text) fail('SQL 不能为空');
  const single = stripTrailingSemicolon(text);
  if (!single) fail('SQL 不能为空');
  assertSingleStatement(single);
  assertReadOnlyQuery(single, 0);
  return single;
}

function isReadOnlyExternalSql(sql) {
  try {
    assertReadOnlyExternalSql(sql);
    return true;
  } catch (err) {
    if (err && err.code === 'EXTERNAL_SQL_BLOCKED') return false;
    throw err;
  }
}

module.exports = {
  ExternalSqlError,
  assertReadOnlyExternalSql,
  isReadOnlyExternalSql,
};
