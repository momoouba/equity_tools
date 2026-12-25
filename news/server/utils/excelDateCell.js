'use strict';

const EXCEL_DATETIME_FORMAT = 'yyyy-mm-dd hh:mm:ss';

/**
 * json_to_sheet 默认把 Date 写成 Excel 序列号（t='n'）。
 * 若再把 t 改成 'd' 而值仍是数字，xlsx 0.20 写文件会抛错。
 * 日期单元格保持序列号，只补显示格式。
 */
function formatExcelDateTimeCell(cell) {
  if (!cell || cell.v == null || cell.v === '') return;
  if (cell.v instanceof Date) {
    cell.t = 'd';
  } else if (typeof cell.v === 'number' && Number.isFinite(cell.v)) {
    cell.t = 'n';
  } else {
    return;
  }
  cell.z = EXCEL_DATETIME_FORMAT;
  if (!cell.s) cell.s = {};
  cell.s.alignment = { horizontal: 'center', vertical: 'center' };
}

module.exports = {
  EXCEL_DATETIME_FORMAT,
  formatExcelDateTimeCell,
};
