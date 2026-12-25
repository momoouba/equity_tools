'use strict';

const assert = require('assert');
const XLSX = require('xlsx');
const { formatExcelDateTimeCell, EXCEL_DATETIME_FORMAT } = require('./excelDateCell');

const rows = [{
  创建时间: new Date('2026-12-01T02:00:00Z'),
  企业官网: 'https://example.com',
}];

const sheetAfterJson = XLSX.utils.json_to_sheet(rows);
assert.strictEqual(sheetAfterJson.A2.t, 'n');
assert.strictEqual(typeof sheetAfterJson.A2.v, 'number');

const brokenWb = XLSX.utils.book_new();
const brokenWs = XLSX.utils.json_to_sheet(rows);
brokenWs.A2.t = 'd';
brokenWs.A2.z = EXCEL_DATETIME_FORMAT;
XLSX.utils.book_append_sheet(brokenWb, brokenWs, 'broken');
assert.throws(
  () => XLSX.write(brokenWb, { type: 'buffer', bookType: 'xlsx' }),
  /str\.match is not a function/
);

const ws = XLSX.utils.json_to_sheet(rows);
formatExcelDateTimeCell(ws.A2);
assert.strictEqual(ws.A2.t, 'n');
assert.strictEqual(ws.A2.z, EXCEL_DATETIME_FORMAT);
assert.strictEqual(ws.A2.s.alignment.horizontal, 'center');

const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, ws, '被投企业');
const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
assert.ok(Buffer.isBuffer(buf) && buf.length > 100);

const roundtrip = XLSX.read(buf, { type: 'buffer' });
assert.ok(roundtrip.Sheets['被投企业'].A2);
assert.strictEqual(typeof roundtrip.Sheets['被投企业'].A2.v, 'number');

const dateCell = { t: 'd', v: new Date('2026-12-02T03:00:00Z') };
formatExcelDateTimeCell(dateCell);
assert.strictEqual(dateCell.t, 'd');
assert.strictEqual(dateCell.z, EXCEL_DATETIME_FORMAT);

console.log('excelDateCell.test.js ok');
