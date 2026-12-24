/**
 * DCF 预测：锚定日折现、年底全年预测、占收入比例、期间 FCFF、周转天数倒推的 ΔNWC。
 * 金额单位：元。比例为小数（0.15 = 15%）。天数单位：天。
 * 锚定年不是 12 月时，扣营运资本前现金流用年底全年减去锚定日累计，不乘剩余月比例。
 */
const { normalizeBs, netDebtAmount, nwcStockFromBs, equityBookFromBs, totalAssetsFromBs, totalLiabFromBs } = require('./targetBsFields');
const {
  parseValuationDate,
  parseFinancialAnchorDate,
  reportCutoffYmd,
  parseReportCutoff,
  calendarDaysBetween,
  migrateAssumptionsDates,
} = require('./marketUtils');

const RATIOS = [
  { key: 'cogs_ratio', label: '营业成本', nonNegative: false, growth: true, amountKey: 'cogs' },
  { key: 'surtax_ratio', label: '营业税金及附加', nonNegative: true },
  { key: 'selling_ratio', label: '销售费用', nonNegative: false, growth: true, amountKey: 'selling' },
  { key: 'admin_ratio', label: '管理费用', nonNegative: false, growth: true, amountKey: 'admin' },
  { key: 'rd_ratio', label: '研发费用', nonNegative: false, growth: true, amountKey: 'rd' },
  { key: 'finance_expense_ratio', label: '财务费用', nonNegative: false, growth: true, amountKey: 'finance_expense', optional: true },
  { key: 'other_income_ratio', label: '其他收益', nonNegative: false },
  { key: 'other_ratio', label: '其他', nonNegative: false },
  { key: 'da_ratio', label: '折旧摊销', nonNegative: true },
  { key: 'capex_ratio', label: '资本开支', nonNegative: true },
];

const DEFAULT_DISCOUNT = 0.3;
const DEFAULT_EXIT_PE = 40;
const DEFAULT_EXIT_PS = 20;
const DEFAULT_LIQUIDITY = 0.3;
const DEFAULT_TERMINAL_GROWTH = 0.02;
const DEFAULT_GORDON_STAGE1_YEARS = 5;
const MAX_GORDON_STAGE_YEARS = 50;

const DAY_SPECS = [
  { key: 'dso', label: 'DSO' },
  { key: 'dpo', label: 'DPO' },
  { key: 'dio', label: '存货周转天数' },
];

const FORECAST_PL_SERIES = {
  cogs_ratio: 'cogs',
  surtax_ratio: 'surtax',
  selling_ratio: 'selling',
  admin_ratio: 'admin',
  rd_ratio: 'rd',
  finance_expense_ratio: 'finance_expense',
  other_income_ratio: 'other_income',
  other_ratio: 'other',
  da_ratio: 'da',
  capex_ratio: 'capex',
};

const FORECAST_PL_AMOUNT_KEYS = ['revenue', ...Object.values(FORECAST_PL_SERIES)];

function toNumber(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function num0(v) {
  const n = toNumber(v);
  return n == null ? 0 : n;
}

/** 解析标的财务锚定日（任意日历日）。优先读 assumptions.financial_anchor_date。 */
function parseAnchor(value) {
  return parseFinancialAnchorDate(value);
}

function resolveDcfDates(assumptions) {
  const migrated = migrateAssumptionsDates(assumptions || {});
  const financial = parseFinancialAnchorDate(migrated.financial_anchor_date);
  const discount = parseValuationDate(migrated.valuation_date);
  const ok = financial.ok && discount.ok && discount.ymd >= financial.ymd;
  return { migrated, financial, discount, ok };
}

/** 两日齐全且折现基准日 ≥ 财务锚定日。字符串参数按旧案迁移后再判。 */
function isStatementAnchor(valueOrAssumptions) {
  if (valueOrAssumptions && typeof valueOrAssumptions === 'object' && !Array.isArray(valueOrAssumptions)) {
    return resolveDcfDates(valueOrAssumptions).ok;
  }
  return resolveDcfDates({ valuation_date: valueOrAssumptions }).ok;
}

/** 预测年末相对折现基准日的年数 = 日历天数 / 365；年末 ≤ 基准日时为 0。 */
function discountYears(forecastYear, discountBase) {
  const y = Number(forecastYear);
  const ymd = discountBase?.ymd;
  if (!Number.isFinite(y) || !ymd) return null;
  const days = calendarDaysBetween(ymd, `${y}-12-31`);
  if (days == null) return null;
  if (days <= 0) return 0;
  return days / 365;
}

function flowScale(forecastYear, anchor) {
  const y = Number(forecastYear);
  if (y === anchor.year && anchor.month < 12) return (12 - anchor.month) / 12;
  return 1;
}

const PRETAY_CUMULATIVE_KEYS = [
  { key: 'revenue', label: '营业收入', required: true },
  { key: 'cogs', label: '营业成本', required: true },
  { key: 'selling', label: '销售费用', required: true },
  { key: 'admin', label: '管理费用', required: true },
  { key: 'rd', label: '研发费用', required: true },
  { key: 'surtax', label: '税金及附加' },
  { key: 'other_income', label: '其他收益' },
  { key: 'other', label: '其他' },
];

const STUB_COVER_KEYS = [
  { key: 'revenue', label: '营业收入' },
  { key: 'cogs', label: '营业成本' },
  { key: 'selling', label: '销售费用' },
  { key: 'admin', label: '管理费用' },
  { key: 'rd', label: '研发费用' },
];

/**
 * 锚定日累计。当期利润表只有收入、成本、销售、管理、研发；税金及附加、其他收益、其他没有这一列，空着按 0。
 * 折旧和资本开支读现金流量表「实际」列（overrides），不读预测年列。实际列空着按 0。
 */
function cumulativeAt(sourcePl, assumptions, year, cashActual) {
  const lines = {};
  PRETAY_CUMULATIVE_KEYS.forEach((spec) => {
    let v = yearAmount(sourcePl, spec.key, year);
    if (v == null && spec.key === 'revenue') v = toNumber(assumptions?.ytd_revenue);
    if (v == null && !spec.required) v = 0;
    lines[spec.key] = v;
  });
  const da = toNumber(cashActual?.da) ?? 0;
  const capex = toNumber(cashActual?.capex) ?? 0;
  const ready = PRETAY_CUMULATIVE_KEYS.every((spec) => lines[spec.key] != null);
  const pretax = ready
    ? lines.revenue - lines.cogs - lines.surtax - lines.selling - lines.admin - lines.rd
      + lines.other_income + lines.other
    : null;
  return { ...lines, da, capex, pretax };
}

function expectedFirstYear(anchor) {
  return anchor.month === 12 ? anchor.year + 1 : anchor.year;
}

function yearAmount(pl, key, year) {
  const years = Array.isArray(pl?.years) ? pl.years : [];
  const i = years.findIndex((y) => Number(String(y).replace(/[^\d]/g, '').slice(0, 4)) === year);
  if (i < 0) return null;
  return toNumber(pl[key]?.[i]);
}

/** 当期是年内累计时先年化，再按各年增速：本年 = 上一年 × (1+增速)。 */
function growAnnualized(base, rates, anchor) {
  let prev = base * 12 / anchor.month;
  return rates.map((g) => {
    const next = prev * (1 + num0(g));
    prev = next;
    return next;
  });
}

function carryForward(arr, n) {
  const values = [];
  let last = null;
  let filled = false;
  for (let i = 0; i < n; i += 1) {
    const v = toNumber(arr?.[i]);
    if (v != null) {
      last = v;
      filled = true;
    }
    values.push(last);
  }
  return { values, filled };
}

function pvFactor(rate, t) {
  if (!(rate > -1)) return 0;
  return 1 / (1 + rate) ** t;
}

function yuanToYi(v) {
  const n = toNumber(v);
  return n == null ? null : n / 1e8;
}

function blankResult(extra) {
  return {
    blocked: true,
    blockers: [],
    pvs: [],
    fcf: [],
    equity_value: null,
    equity_value_yi: null,
    enterprise_value: null,
    net_debt: null,
    terminal_value: null,
    terminal_pv: null,
    terminal_base: null,
    terminal_year: null,
    exit_multiple: null,
    gordon_stages: null,
    forecast_bs: [],
    series: null,
    ...extra,
  };
}

/**
 * 解析永续多阶段：只填一阶段 → 两阶段（显式预测后 + 一阶段高增 + 以 g1 永续）；
 * 一、二阶段都填 → 三阶段（再加二阶段过渡，以 g2 永续）。
 * 旧案未写阶段字段时：年限按 0，预测期末直接以 terminal_growth 永续（兼容原结果）。
 * terminalGrowthArg 非空时覆盖末段永续 g（敏感性用）。
 */
function resolveGordonStages(assumptions, terminalGrowthArg, growthDelta) {
  const n1Raw = toNumber(assumptions?.gordon_stage1_years);
  const g1Raw = toNumber(assumptions?.gordon_stage1_growth);
  let g1 = g1Raw;
  if (g1 == null) g1 = toNumber(assumptions?.terminal_growth);
  if (g1 == null) g1 = DEFAULT_TERMINAL_GROWTH;

  let n1;
  if (n1Raw != null && n1Raw > 0) n1 = Math.floor(n1Raw);
  else if (n1Raw === 0) n1 = 0;
  else if (g1Raw == null && assumptions?.gordon_stage1_years == null) n1 = 0; // 旧案
  else n1 = DEFAULT_GORDON_STAGE1_YEARS;

  const n2Raw = toNumber(assumptions?.gordon_stage2_years);
  const g2Raw = toNumber(assumptions?.gordon_stage2_growth);
  const n2Ok = n2Raw != null && n2Raw > 0;
  const g2Ok = g2Raw != null;
  const blockers = [];
  if (n1 > MAX_GORDON_STAGE_YEARS) {
    blockers.push(`永续一阶段年限不能超过 ${MAX_GORDON_STAGE_YEARS} 年`);
    n1 = MAX_GORDON_STAGE_YEARS;
  }
  if (n2Raw != null && Math.floor(n2Raw) > MAX_GORDON_STAGE_YEARS) {
    blockers.push(`永续二阶段年限不能超过 ${MAX_GORDON_STAGE_YEARS} 年`);
  }
  if (n2Ok !== g2Ok) {
    blockers.push('永续二阶段须同时填写年限与增长率；只填一阶段则按两阶段测算');
  }
  const threeStage = n2Ok && g2Ok;
  const n2 = threeStage ? Math.min(MAX_GORDON_STAGE_YEARS, Math.max(1, Math.floor(n2Raw))) : 0;
  const g2 = threeStage ? g2Raw : null;

  let terminalGrowth = threeStage ? g2 : g1;
  const override = toNumber(terminalGrowthArg);
  if (override != null) terminalGrowth = override;
  terminalGrowth += (toNumber(growthDelta) || 0);

  return {
    blockers,
    stage_mode: threeStage ? 'three_stage' : 'two_stage',
    stage1_years: n1,
    stage1_growth: g1,
    stage2_years: threeStage ? n2 : null,
    stage2_growth: threeStage ? g2 : null,
    terminal_growth: terminalGrowth,
  };
}

/** 预测期结束后按阶段增长 FCFF，再以末段 g 做 Gordon 永续。 */
function buildGordonExtension({
  fcf0,
  lastExplicitYear,
  discountBase,
  rate,
  plan,
}) {
  const rows = [];
  let fcf = fcf0;
  let year = Number(lastExplicitYear);
  let stage1Pv = 0;
  let stage2Pv = 0;

  const pushYears = (count, growth, stage) => {
    for (let i = 1; i <= count; i += 1) {
      year += 1;
      fcf *= (1 + growth);
      const periods = discountYears(year, discountBase);
      const factor = pvFactor(rate, periods);
      const pv = fcf * factor;
      if (stage === 1) stage1Pv += pv;
      else stage2Pv += pv;
      rows.push({
        stage,
        year,
        growth,
        fcf,
        periods,
        factor,
        pv,
      });
    }
  };

  pushYears(plan.stage1_years, plan.stage1_growth, 1);
  if (plan.stage_mode === 'three_stage') {
    pushYears(plan.stage2_years, plan.stage2_growth, 2);
  }

  const g = plan.terminal_growth;
  const terminalValue = fcf * (1 + g) / (rate - g);
  const tvPeriods = discountYears(year, discountBase);
  const tvFactor = pvFactor(rate, tvPeriods);
  const terminalPv = terminalValue * tvFactor;

  return {
    rows,
    stage1_fcf_pv: stage1Pv,
    stage2_fcf_pv: plan.stage_mode === 'three_stage' ? stage2Pv : null,
    extension_fcf_pv: stage1Pv + (plan.stage_mode === 'three_stage' ? stage2Pv : 0),
    terminal_year: year,
    terminal_base: fcf,
    terminal_growth: g,
    terminal_value: terminalValue,
    terminal_pv: terminalPv,
    last_stage_fcf: fcf,
  };
}

function applyLiquidityToEquity(ev, nd, applyLiquidity, liquidity) {
  let equity = ev - nd;
  if (applyLiquidity) equity *= (1 - liquidity);
  return equity;
}

function bsBalanced(bs) {
  const assets = totalAssetsFromBs(bs);
  const liab = totalLiabFromBs(bs);
  const equity = equityBookFromBs(bs);
  if (assets == null || liab == null || equity == null) return false;
  return Math.abs(assets - (liab + equity)) <= 100;
}

function yearListBlockers(years, anchor) {
  const out = [];
  const ys = (years || []).map((y) => Number(String(y).replace(/[^\d]/g, '').slice(0, 4)));
  if (!ys.length || ys.some((y) => !Number.isFinite(y))) {
    out.push('预测年已删光，请到标的利润表至少保留一年');
    return { ok: false, years: [], blockers: out };
  }
  if (ys.length > 15) {
    out.push('预测年超过 15 年，请到标的利润表删到 15 年以内');
  }
  for (let i = 1; i < ys.length; i += 1) {
    if (ys[i] !== ys[i - 1] + 1) {
      out.push('预测年须连续，请到标的利润表只在末尾增删');
      break;
    }
  }
  const start = expectedFirstYear(anchor);
  if (ys[0] !== start) {
    out.push(`预测首年应为 ${start}，请到标的利润表按锚定日排列年份`);
  }
  const last = ys[ys.length - 1];
  if (anchor.month < 12 && last <= anchor.year) {
    out.push(`终值不能留在不满 12 个月的锚定年，请到标的利润表至少保留到 ${anchor.year + 1} 年`);
  }
  if (anchor.month === 12 && last < anchor.year + 1) {
    out.push(`请到标的利润表至少保留 ${anchor.year + 1} 年`);
  }
  return { ok: out.length === 0, years: ys.map(String), blockers: out };
}

const PL_ARRAY_KEYS = [
  'revenue_growth', 'dso', 'dpo', 'dio',
  'revenue', 'cogs', 'gross_profit', 'selling', 'admin', 'rd', 'operating_profit', 'net_income',
  ...RATIOS.map((r) => r.key),
];

/** 锚定年之前的列是导入的当期，不进入预测。 */
function sliceForecastPl(pl, anchor) {
  const start = expectedFirstYear(anchor);
  const years = Array.isArray(pl?.years) ? pl.years : [];
  const idx = [];
  years.forEach((y, i) => {
    const n = Number(String(y).replace(/[^\d]/g, '').slice(0, 4));
    if (n >= start) idx.push(i);
  });
  if (!idx.length || idx.length === years.length) return pl || {};
  const out = { ...(pl || {}), years: idx.map((i) => years[i]) };
  for (const key of PL_ARRAY_KEYS) {
    if (Array.isArray(pl[key])) out[key] = idx.map((i) => pl[key][i]);
  }
  return out;
}

function resolveDays(override, median) {
  if (override != null) return override;
  if (median == null) return null;
  if (median < 0) return median;
  return median;
}

function forecastDayDefault(assumptions, median, key) {
  const user = toNumber(assumptions?.[`forecast_${key}`]);
  if (user != null) return user;
  return median;
}

/**
 * @returns 单套 DCF。blockers 为中文清单，不含「待补」前缀。
 */
function buildDcfForecast({
  assumptions = {},
  targetPl = {},
  targetBs = {},
  workingCapital = {},
  baseRate = null,
  scenarioRate = null,
  scenarioLabel = '',
  scenarioName = '',
  terminalType = 'exit_pe',
  exitMultiple = null,
  terminalGrowth = null,
  applyLiquidity = false,
  liquidityDiscount = null,
  forecastPl = {},
  overrides = {},
  revenueOverride = null,
  rdOverride = null,
  sensitivityShocks = null,
} = {}) {
  const blockers = [];
  const dates = resolveDcfDates(assumptions);
  assumptions = dates.migrated;
  const anchor = dates.financial;
  const discountBase = dates.discount;
  const sourcePl = targetPl || {};
  if (anchor.ok) targetPl = sliceForecastPl(sourcePl, anchor);
  if (!anchor.ok) blockers.push(anchor.message || '请选择标的财务锚定日');
  else if (!discountBase.ok) blockers.push(discountBase.message || '请选择 DCF 折现基准日');
  else if (discountBase.ymd < anchor.ymd) blockers.push('DCF 折现基准日不能早于标的财务锚定日');

  const yearCheck = anchor.ok
    ? yearListBlockers(targetPl.years, anchor)
    : { ok: false, years: [], blockers: [] };
  blockers.push(...yearCheck.blockers);
  const years = yearCheck.years;
  const n = years.length;

  let ytd = toNumber(assumptions.ytd_revenue);
  if (!(ytd > 0) && anchor.ok) ytd = yearAmount(sourcePl, 'revenue', anchor.year);
  const stub = anchor.ok && years.length > 0 && anchor.month < 12 && Number(years[0]) === anchor.year;
  let anchorYtd = null;
  if (stub) {
    const yLabel = years[0];
    for (const spec of STUB_YEAR_END_LINES) {
      const v = yearEndAmount(forecastPl, yLabel, spec.key);
      if (v == null) {
        if (!spec.optional) {
          blockers.push(`请在预测利润表填写 ${yLabel} 年底预估${spec.label}，单位元。当年年底不再按当期累计年化`);
        }
      } else if (spec.positive && !(v > 0)) {
        blockers.push(`${yLabel} 年底预估${spec.label}须为正数`);
      } else if (spec.nonNegative && v < 0) {
        blockers.push(`${yLabel} 年底预估${spec.label}不能为负`);
      }
    }
    anchorYtd = cumulativeAt(sourcePl, assumptions, anchor.year, overrides);
    PRETAY_CUMULATIVE_KEYS.forEach((spec) => {
      if (!spec.required || anchorYtd[spec.key] != null) return;
      blockers.push(`请到标的利润表填写 ${anchor.year} 年锚定日当期累计${spec.label}`);
    });
    STUB_COVER_KEYS.forEach((spec) => {
      const yearEnd = yearEndAmount(forecastPl, yLabel, spec.key);
      const actual = anchorYtd[spec.key];
      if (yearEnd == null || actual == null || yearEnd >= actual) return;
      blockers.push(`${yLabel} 年底预估${spec.label}小于锚定日当期累计，全年预测没有覆盖已实现数`);
    });
    [
      { key: 'da', label: '折旧摊销' },
      { key: 'capex', label: '资本开支' },
    ].forEach((spec) => {
      const yearEnd = yearEndAmount(forecastPl, yLabel, spec.key);
      const actual = toNumber(overrides?.[spec.key]);
      if (yearEnd == null || actual == null || yearEnd >= actual) return;
      blockers.push(`预测利润表 ${yLabel} 年底${spec.label}小于现金流量表实际列，全年预测没有覆盖已发生数`);
    });
  } else if (ytd == null || ytd <= 0) {
    blockers.push('请到标的利润表填写财务锚定日当期累计营业收入，须为正数');
  }

  const rawTax = toNumber(assumptions.tax_rate);
  let tax = 0.15;
  if (rawTax != null) {
    if (rawTax < 0 || rawTax > 1) {
      blockers.push('所得税率小于 0 或大于 100%，请到标的利润表修改');
    } else {
      tax = rawTax;
    }
  }

  const bs = normalizeBs(targetBs);
  if (!bsBalanced(bs)) {
    blockers.push('标的资产负债表实际列未配平，资产应等于负债加所有者权益，请到标的资产负债表修改');
  }

  const growth = n ? carryForward(targetPl.revenue_growth, n) : { values: [], filled: false };
  if (n && !growth.filled) {
    blockers.push('标的利润表的收入增速从未填写，请到标的利润表补上');
  }
  const carriedRatios = {};
  for (const spec of RATIOS) {
    const carried = n ? carryForward(targetPl[spec.key], n) : { values: [], filled: false };
    carriedRatios[spec.key] = carried;
    if (n && !carried.filled) {
      if (spec.optional) {
        carriedRatios[spec.key] = { values: Array(n).fill(0), filled: true };
      } else if (spec.key === 'rd_ratio' && assumptions.rd_growth_mode !== 'share') {
        blockers.push('标的利润表的「研发费用」较上一年增速从未填写，请到标的利润表补上');
      } else {
        blockers.push(`标的利润表的「${spec.label}」占营业收入比例从未填写，请到标的利润表补上`);
      }
    }
    if (!spec.nonNegative) continue;
    for (let i = 0; i < n; i += 1) {
      const raw = toNumber(targetPl[spec.key]?.[i]);
      if (raw != null && raw < 0) {
        blockers.push(`标的利润表 ${years[i]} 年「${spec.label}」占收入比例小于 0，请改为大于等于 0`);
      }
    }
  }

  const medians = {
    dso: forecastDayDefault(assumptions, toNumber(workingCapital?.dso_median), 'dso'),
    dpo: forecastDayDefault(assumptions, toNumber(workingCapital?.dpo_median), 'dpo'),
    dio: forecastDayDefault(assumptions, toNumber(workingCapital?.dio_median), 'dio'),
  };
  const daysByYear = years.map(() => ({}));
  const dayDeltas = sensitivityShocks?.dayDeltas || {};
  for (let i = 0; i < n; i += 1) {
    for (const spec of DAY_SPECS) {
      const override = toNumber(targetPl[spec.key]?.[i]);
      const used = resolveDays(override, medians[spec.key]);
      const delta = toNumber(dayDeltas[spec.key]) || 0;
      const shocked = used == null ? null : used + delta;
      daysByYear[i][spec.key] = shocked;
      if (shocked == null) {
        blockers.push(`标的资产负债表 ${years[i]} 年${spec.label}没有可比中位数，也未填写，请到标的资产负债表补周转天数`);
      } else if (shocked < 0) {
        blockers.push(`标的资产负债表 ${years[i]} 年${spec.label}小于 0，请改为大于等于 0`);
      }
    }
  }

  const scenarioFilled = scenarioLabel ? toNumber(scenarioRate) : null;
  let rate = null;
  if (scenarioLabel && scenarioFilled != null) {
    if (scenarioFilled <= 0) {
      blockers.push(`${scenarioLabel}折现率小于等于 0，请到方法配置修改`);
    } else {
      rate = scenarioFilled;
    }
  } else if (baseRate == null) {
    rate = DEFAULT_DISCOUNT;
  } else if (!(baseRate > 0)) {
    blockers.push('折现率小于等于 0，请到方法配置修改');
  } else {
    rate = baseRate;
  }

  const useGordon = terminalType === 'gordon';
  const usePs = terminalType === 'exit_ps';
  let multiple = toNumber(exitMultiple);
  const multipleName = usePs ? '退出 P/S' : '退出 P/E';
  const who = scenarioLabel ? `${scenarioLabel}的` : '';
  if (!useGordon) {
    if (multiple == null) multiple = usePs ? DEFAULT_EXIT_PS : DEFAULT_EXIT_PE;
    else if (multiple <= 0) {
      blockers.push(`${who}${multipleName}小于等于 0，请到方法配置修改`);
    }
  } else {
    multiple = null;
  }
  const growthDelta = toNumber(sensitivityShocks?.growthDelta) || 0;
  const gordonPlan = useGordon
    ? resolveGordonStages(assumptions, terminalGrowth, growthDelta)
    : null;
  if (gordonPlan?.blockers?.length) blockers.push(...gordonPlan.blockers);
  const perpGrowth = gordonPlan ? gordonPlan.terminal_growth : null;

  let liquidity = toNumber(liquidityDiscount);
  if (applyLiquidity) {
    if (liquidity == null) liquidity = DEFAULT_LIQUIDITY;
    else if (liquidity < 0 || liquidity > 1) {
      blockers.push('DCF 流动性折扣不在 0% 到 100% 之间，请到方法配置修改');
    }
  }

  const stubRev = stub ? yearEndAmount(forecastPl, years[0], 'revenue') : null;
  const canProject = anchor.ok && yearCheck.ok && growth.filled && n > 0
    && (stub ? stubRev > 0 : (ytd != null && ytd > 0));
  const revenues = [];
  if (canProject) {
    if (stub) {
      let prev = stubRev;
      for (let i = 0; i < n; i += 1) {
        const g = growth.values[i];
        const manualRev = i === 0 ? null : manualPlAmount(forecastPl, years[i], 'revenue');
        const rev = i === 0 ? prev : (manualRev != null ? manualRev : prev * (1 + num0(g)));
        revenues.push(rev);
        if (rev <= 0) {
          blockers.push(`${years[i]} 年全年营业收入小于等于 0，请修改该年收入增速或预测利润表中的营业收入，使全年收入为正`);
        }
        prev = rev;
      }
    } else {
      const annualized = ytd * 12 / anchor.month;
      let prev = annualized;
      for (let i = 0; i < n; i += 1) {
        const g = growth.values[i];
        const manualRev = manualPlAmount(forecastPl, years[i], 'revenue');
        const rev = manualRev != null ? manualRev : prev * (1 + num0(g));
        revenues.push(rev);
        if (rev <= 0) {
          blockers.push(`${years[i]} 年全年营业收入小于等于 0，请修改该年收入增速或预测利润表中的营业收入，使全年收入为正`);
        }
        prev = rev;
      }
    }
  }

  if (Array.isArray(revenueOverride) && revenueOverride.length === n && revenues.length === n) {
    for (let i = 0; i < n; i += 1) {
      revenues[i] = toNumber(revenueOverride[i]);
      if (!(revenues[i] > 0)) {
        blockers.push(`${years[i]} 年全年营业收入小于等于 0，请修改该年收入增速或预测利润表中的营业收入，使全年收入为正`);
      }
    }
  }

  if (assumptions.rd_growth_mode !== 'share' && anchor.ok && n > 0 && !stub) {
    const firstRaw = toNumber(carriedRatios.rd_ratio?.values?.[0]);
    const firstManual = manualPlAmount(forecastPl, years[0], 'rd');
    const firstIsAmount = firstManual != null || (firstRaw != null && Math.abs(firstRaw) > 10000);
    if (!firstIsAmount && yearAmount(sourcePl, 'rd', anchor.year) == null) {
      blockers.push(`请到标的利润表填写 ${anchor.year} 年研发费用，作为第一预测年的增速起点`);
    }
  }

  const ratiosOk = RATIOS.every((spec) => carriedRatios[spec.key]?.filled)
    && RATIOS.filter((spec) => spec.nonNegative).every((spec) => (
      (targetPl[spec.key] || []).every((v) => {
        const raw = toNumber(v);
        return raw == null || raw >= 0;
      })
    ));
  const daysOk = daysByYear.every((row) => DAY_SPECS.every((spec) => row[spec.key] != null && row[spec.key] >= 0));
  const revenueOk = canProject && revenues.length === n && revenues.every((r) => r > 0);
  const multipleOk = useGordon || (multiple != null && multiple > 0);
  const ready = blockers.length === 0 && revenueOk && ratiosOk && daysOk && bsBalanced(bs) && rate > 0 && multipleOk;

  if (!ready) {
    return blankResult({
      blockers,
      scenario_name: scenarioName || null,
      discount_rate: rate,
      apply_liquidity: applyLiquidity,
      liquidity_discount: applyLiquidity ? liquidity : null,
      net_debt: netDebtAmount(bs),
    });
  }

  const esopAnnual = toNumber(assumptions.esop) ?? 0;
  const nd = netDebtAmount(bs) ?? 0;
  const priorYear = years.length ? Number(years[0]) - 1 : null;
  const openingIsPriorActual = anchor.ok && priorYear != null && anchor.year === priorYear;
  const openingNwc = nwcStockFromBs(bs) ?? 0;
  const series = {
    years: [...years],
    revenue: [],
    cogs: [],
    surtax: [],
    selling: [],
    admin: [],
    rd: [],
    finance_expense: [],
    other_income: [],
    other: [],
    da: [],
    capex: [],
    ebitda: [],
    pretax: [],
    nopat: [],
    esop: [],
    dnwc: [],
    revenue_growth: growth.values.slice(),
    dso: [],
    dpo: [],
    dio: [],
    gross_profit: [],
    flow_scale: [],
    period_nopat: [],
    period_da: [],
    period_capex: [],
    period_esop: [],
    nwc: [],
    fcff_before_nwc: [],
    opening_nwc: openingNwc,
    opening_is_prior_actual: openingIsPriorActual,
    tax_rate: tax,
    anchor_year: anchor.year,
    anchor_month: anchor.month,
    anchor_ytd: anchorYtd,
  };
  const forecastBs = [];
  let prevNwc = openingNwc;
  let prevRd = null;
  let rdBaseMissing = false;
  const rdGrowth = assumptions.rd_growth_mode !== 'share';
  for (let i = 0; i < n; i += 1) {
    const rev = revenues[i];
    const ratioDeltas = sensitivityShocks?.ratioDeltas || {};
    const line = (ratioKey) => {
      const seriesKey = FORECAST_PL_SERIES[ratioKey];
      const delta = toNumber(ratioDeltas[ratioKey]) || 0;
      if (stub && i === 0) {
        const entered = yearEndAmount(forecastPl, years[i], seriesKey);
        if (entered != null) return entered; // 绝对额年份：费率轴跳过
        return 0;
      }
      const manual = manualPlAmount(forecastPl, years[i], seriesKey);
      if (manual != null) return manual; // 绝对额年份：费率轴跳过
      const raw = toNumber(carriedRatios[ratioKey].values[i]);
      if (raw != null && Math.abs(raw) > 10000) return raw; // 绝对额年份：费率轴跳过
      return rev * (num0(raw) + delta);
    };
    const cogs = line('cogs_ratio');
    const surtax = line('surtax_ratio');
    const selling = line('selling_ratio');
    const admin = line('admin_ratio');
    let rd;
    const rdOver = Array.isArray(rdOverride) && rdOverride.length === n ? toNumber(rdOverride[i]) : null;
    if (rdOver != null) {
      rd = rdOver;
    } else if (!rdGrowth) {
      rd = line('rd_ratio');
    } else if (stub && i === 0) {
      const entered = yearEndAmount(forecastPl, years[i], 'rd');
      rd = entered != null ? entered : 0;
    } else {
      const manual = manualPlAmount(forecastPl, years[i], 'rd');
      const raw = toNumber(carriedRatios.rd_ratio.values[i]);
      if (manual != null) rd = manual;
      else if (raw != null && Math.abs(raw) > 10000) rd = raw;
      else if (!stub && i === 0) {
        const actual = yearAmount(sourcePl, 'rd', anchor.year);
        if (actual == null) {
          if (!rdBaseMissing) {
            blockers.push(`请到标的利润表填写 ${anchor.year} 年研发费用，作为第一预测年的增速起点`);
            rdBaseMissing = true;
          }
          rd = 0;
        } else {
          rd = actual * (1 + num0(raw));
        }
      } else {
        rd = num0(prevRd) * (1 + num0(raw));
      }
    }
    prevRd = rd;
    const financeExpense = line('finance_expense_ratio');
    const otherIncome = line('other_income_ratio');
    const other = line('other_ratio');
    const da = line('da_ratio');
    const capex = line('capex_ratio');
    const ebitda = rev - cogs - surtax - selling - admin - rd + otherIncome + other + da;
    const pretax = ebitda - da;
    const nopat = pretax > 0 ? pretax * (1 - tax) : pretax;
    const dso = daysByYear[i].dso;
    const dpo = daysByYear[i].dpo;
    const dio = daysByYear[i].dio;
    const ar = (dso / 360) * rev;
    const inv = (dio / 360) * cogs;
    const ap = (dpo / 360) * cogs;
    const nwc = ar + inv - ap;
    const dnwc = nwc - prevNwc;
    let periodNopat = nopat;
    let periodDa = da;
    let periodCapex = capex;
    let periodEsop = esopAnnual;
    if (stub && i === 0 && anchorYtd) {
      const periodPretax = pretax - anchorYtd.pretax;
      periodNopat = periodPretax > 0 ? periodPretax * (1 - tax) : periodPretax;
      periodDa = da - anchorYtd.da;
      periodCapex = capex - anchorYtd.capex;
      periodEsop = esopAnnual * (12 - anchor.month) / 12;
    }
    const beforeNwc = periodNopat + periodDa + periodEsop - periodCapex;
    prevNwc = nwc;
    series.revenue.push(rev);
    series.cogs.push(cogs);
    series.surtax.push(surtax);
    series.selling.push(selling);
    series.admin.push(admin);
    series.rd.push(rd);
    series.finance_expense.push(financeExpense);
    series.other_income.push(otherIncome);
    series.other.push(other);
    series.da.push(da);
    series.capex.push(capex);
    series.ebitda.push(ebitda);
    series.pretax.push(pretax);
    series.nopat.push(nopat);
    series.esop.push(esopAnnual);
    series.dnwc.push(dnwc);
    series.dso.push(dso);
    series.dpo.push(dpo);
    series.dio.push(dio);
    series.gross_profit.push(rev - cogs);
    series.flow_scale.push(1);
    series.period_nopat.push(periodNopat);
    series.period_da.push(periodDa);
    series.period_capex.push(periodCapex);
    series.period_esop.push(periodEsop);
    series.nwc.push(nwc);
    series.fcff_before_nwc.push(beforeNwc);
    const col = {
      ...bs,
      accounts_receivable: ar,
      inventory: inv,
      accounts_payable: ap,
      ar_is_net: true,
      ap_is_net: true,
      year: years[i],
    };
    const assets = totalAssetsFromBs(col);
    const liab = totalLiabFromBs(col);
    const equity = equityBookFromBs(col);
    col.imbalance = num0(assets) - num0(liab) - num0(equity);
    forecastBs.push(col);
  }

  const lastNopat = series.nopat[n - 1];
  if (!useGordon && !usePs && !(lastNopat > 0)) {
    blockers.push(`最后一年 ${years[n - 1]} 税后经营利润小于等于 0，不能乘退出 P/E。请把预测延到该年为正，或在方法配置把退出方式改成 P/S / 永续增长`);
    return blankResult({
      blockers,
      scenario_name: scenarioName || null,
      series,
      forecast_bs: forecastBs,
      net_debt: nd,
      discount_rate: rate,
      apply_liquidity: applyLiquidity,
      liquidity_discount: applyLiquidity ? liquidity : null,
    });
  }

  const pvs = [];
  let ev = 0;
  let zeroPeriodHint = false;
  for (let i = 0; i < n; i += 1) {
    const fcf = series.fcff_before_nwc[i] - series.dnwc[i];
    const periods = discountYears(years[i], discountBase);
    if (periods === 0) zeroPeriodHint = true;
    const factor = pvFactor(rate, periods);
    const pv = fcf * factor;
    ev += pv;
    pvs.push({
      year: years[i],
      periods,
      revenue: series.revenue[i],
      nopat: series.nopat[i],
      da: series.da[i],
      capex: series.capex[i],
      esop: esopAnnual,
      period_nopat: series.period_nopat[i],
      period_da: series.period_da[i],
      period_capex: series.period_capex[i],
      period_esop: series.period_esop[i],
      dnwc: series.dnwc[i],
      fcf,
      factor,
      pv,
      ar_balance: forecastBs[i].accounts_receivable,
      inventory_balance: forecastBs[i].inventory,
      ap_balance: forecastBs[i].accounts_payable,
      imbalance: forecastBs[i].imbalance,
    });
  }

  // 退出倍数终值挂预测末年；永续多阶段在预测期后再延长 FCFF，末段再 Gordon
  const fcfFullLast = series.nopat[n - 1] + series.da[n - 1] + esopAnnual - series.capex[n - 1] - series.dnwc[n - 1];
  let terminalBase;
  let exitEquity;
  let exitEv;
  let terminalBaseKind;
  let tvPv;
  let terminalYear = years[n - 1];
  let gordonStages = null;
  let gordonMeta = null;
  if (useGordon) {
    if (!(fcfFullLast > 0)) {
      blockers.push(`最后一年 ${years[n - 1]} 全年自由现金流小于等于 0，不能用永续增长终值。请调整预测或改用退出倍数`);
      return blankResult({
        blockers,
        scenario_name: scenarioName || null,
        series,
        forecast_bs: forecastBs,
        net_debt: nd,
        discount_rate: rate,
        apply_liquidity: applyLiquidity,
        liquidity_discount: applyLiquidity ? liquidity : null,
        terminal_growth: perpGrowth,
        gordon_stage_mode: gordonPlan?.stage_mode,
      });
    }
    if (!(rate > perpGrowth)) {
      blockers.push(`永续增长率 ${pctText(perpGrowth)} 须小于折现率 ${pctText(rate)}，请到方法配置修改`);
      return blankResult({
        blockers,
        scenario_name: scenarioName || null,
        series,
        forecast_bs: forecastBs,
        net_debt: nd,
        discount_rate: rate,
        apply_liquidity: applyLiquidity,
        liquidity_discount: applyLiquidity ? liquidity : null,
        terminal_growth: perpGrowth,
        gordon_stage_mode: gordonPlan?.stage_mode,
      });
    }
    const ext = buildGordonExtension({
      fcf0: fcfFullLast,
      lastExplicitYear: years[n - 1],
      discountBase,
      rate,
      plan: gordonPlan,
    });
    gordonStages = ext.rows;
    terminalBase = fcfFullLast;
    terminalBaseKind = 'fcff';
    terminalYear = ext.terminal_year;
    exitEv = ext.terminal_value;
    exitEquity = exitEv - nd;
    tvPv = ext.extension_fcf_pv + ext.terminal_pv;
    ev += tvPv;

    let twoStageCompare = null;
    if (gordonPlan.stage_mode === 'three_stage') {
      const twoPlan = {
        ...gordonPlan,
        stage_mode: 'two_stage',
        stage2_years: null,
        stage2_growth: null,
        // 对照：去掉二阶段后，以一阶段 g 永续（敏感性绝对覆盖只作用于三阶段末 g）
        terminal_growth: gordonPlan.stage1_growth + (toNumber(growthDelta) || 0),
      };
      if (!(rate > twoPlan.terminal_growth)) {
        twoStageCompare = { blocked: true, blockers: [`两阶段对照：一阶段 g ${pctText(twoPlan.terminal_growth)} 须小于折现率`] };
      } else {
        const twoExt = buildGordonExtension({
          fcf0: fcfFullLast,
          lastExplicitYear: years[n - 1],
          discountBase,
          rate,
          plan: twoPlan,
        });
        const twoEv = ev - tvPv + twoExt.extension_fcf_pv + twoExt.terminal_pv;
        const twoEquity = applyLiquidityToEquity(twoEv, nd, applyLiquidity, liquidity);
        const threeEquityPreview = applyLiquidityToEquity(ev, nd, applyLiquidity, liquidity);
        twoStageCompare = {
          blocked: false,
          stage_mode: 'two_stage',
          stage1_years: twoPlan.stage1_years,
          stage1_growth: twoPlan.stage1_growth,
          terminal_growth: twoPlan.terminal_growth,
          stage1_fcf_pv: twoExt.stage1_fcf_pv,
          terminal_pv: twoExt.terminal_pv,
          enterprise_value: twoEv,
          equity_value: twoEquity,
          equity_value_yi: yuanToYi(twoEquity),
          delta_equity_value: threeEquityPreview - twoEquity,
          delta_equity_value_yi: yuanToYi(threeEquityPreview - twoEquity),
        };
      }
    }

    gordonMeta = {
      stage_mode: gordonPlan.stage_mode,
      stage1_years: gordonPlan.stage1_years,
      stage1_growth: gordonPlan.stage1_growth,
      stage2_years: gordonPlan.stage2_years,
      stage2_growth: gordonPlan.stage2_growth,
      stage1_fcf_pv: ext.stage1_fcf_pv,
      stage2_fcf_pv: ext.stage2_fcf_pv,
      extension_fcf_pv: ext.extension_fcf_pv,
      gordon_terminal_pv: ext.terminal_pv,
      gordon_terminal_base: ext.terminal_base,
      explicit_fcff: fcfFullLast,
      two_stage_compare: twoStageCompare,
    };
  } else {
    terminalBase = usePs ? series.revenue[n - 1] : lastNopat;
    terminalBaseKind = usePs ? 'revenue' : 'after_tax_operating_profit';
    exitEquity = multiple * terminalBase;
    exitEv = exitEquity + nd;
    const tvPeriods = pvs[n - 1].periods;
    tvPv = exitEv * pvFactor(rate, tvPeriods);
    ev += tvPv;
  }
  let equity = ev - nd;
  const liq = applyLiquidity ? liquidity : null;
  if (applyLiquidity) equity *= (1 - liq);
  const warnings = [];
  if (zeroPeriodHint) {
    warnings.push('折现基准日已不早于部分预测年末，这些年按期数 0 计入');
  }
  return {
    blocked: false,
    blockers: [],
    warnings,
    scenario_name: scenarioName || null,
    financial_anchor_date: anchor.ymd,
    discount_base_date: discountBase.ymd,
    discount_rate: rate,
    apply_liquidity: applyLiquidity,
    liquidity_discount: liq,
    fcf: pvs.map((p) => p.fcf),
    pvs,
    terminal_year: terminalYear,
    terminal_base_kind: terminalBaseKind,
    terminal_base: terminalBase,
    terminal_growth: useGordon ? perpGrowth : null,
    exit_multiple: multiple,
    exit_equity_value: exitEquity,
    terminal_value: exitEv,
    terminal_pv: tvPv,
    enterprise_value: ev,
    net_debt: nd,
    equity_value: equity,
    equity_value_yi: yuanToYi(equity),
    forecast_bs: forecastBs,
    series,
    gordon_stages: gordonStages,
    ...(gordonMeta || {}),
  };
}

function pctText(rate) {
  const n = Math.round(Number(rate) * 10000) / 100;
  if (!Number.isFinite(n)) return '';
  return `${Number(n.toFixed(2))}%`;
}

function forecastYearKey(y) {
  const m = String(y == null ? '' : y).match(/(20\d{2})/);
  return m ? m[1] : String(y || '');
}

/** 只认用户改过的格子。计算写回的金额没有 manual，下次仍按比例重算。0 算手改。 */
function manualPlAmount(forecastPl, year, key) {
  const cell = forecastPl && typeof forecastPl === 'object' ? forecastPl[forecastYearKey(year)] : null;
  if (!cell || !Array.isArray(cell.manual) || !cell.manual.includes(key)) return null;
  return toNumber(cell[key]);
}

/** 当年年底预估直接读金额，不要求 manual。0 是有效输入。 */
function yearEndAmount(forecastPl, year, key) {
  const cell = forecastPl && typeof forecastPl === 'object' ? forecastPl[forecastYearKey(year)] : null;
  if (!cell || typeof cell !== 'object') return null;
  return toNumber(cell[key]);
}

const STUB_YEAR_END_LINES = [
  { key: 'revenue', label: '营业收入', positive: true },
  { key: 'surtax', label: '税金及附加' },
  { key: 'cogs', label: '营业成本' },
  { key: 'selling', label: '销售费用' },
  { key: 'admin', label: '管理费用' },
  { key: 'rd', label: '研发费用' },
  { key: 'finance_expense', label: '财务费用', optional: true },
  { key: 'other_income', label: '其他收益' },
  { key: 'other', label: '其他' },
  { key: 'da', label: '折旧摊销' },
  { key: 'capex', label: '资本开支', nonNegative: true },
];

/**
 * 计算成功后，把预测利润表金额写回未手改的格子。手改格子保留。
 * 被拦截时不写，避免把没算完的序列盖掉用户刚保存的数。
 */
function applyForecastPl(forecastPl, dcf) {
  const source = forecastPl && typeof forecastPl === 'object' && !Array.isArray(forecastPl) ? forecastPl : {};
  if (!dcf || dcf.blocked || !dcf.series?.years?.length) return source;
  const next = {};
  Object.entries(source).forEach(([year, row]) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return;
    const copy = { ...row };
    if (!Array.isArray(copy.manual) || !copy.manual.length) delete copy.manual;
    else copy.manual = [...copy.manual];
    next[forecastYearKey(year) || year] = copy;
  });
  dcf.series.years.forEach((year, i) => {
    const y = forecastYearKey(year);
    if (!y) return;
    const row = { ...(next[y] || {}) };
    const manual = new Set(Array.isArray(row.manual) ? row.manual : []);
    FORECAST_PL_AMOUNT_KEYS.forEach((key) => {
      if (manual.has(key)) return;
      const n = toNumber(dcf.series[key]?.[i]);
      if (n == null) return;
      row[key] = n;
    });
    if (manual.size) row.manual = [...manual];
    else delete row.manual;
    next[y] = row;
  });
  return next;
}

/**
 * 模板没有现金流量表时，用预测表里的折旧摊销占收入，乘对应全年收入，得到现金流量表金额。
 * 实际列用锚定日当期营业收入 × 该比例。锚定年有年底预估时不推预测年折旧；12 月 31 日锚定则按全年收入 × 比例。
 */
function impliedForecastDa(pl, assumptions) {
  const anchor = parseAnchor(assumptions?.valuation_date);
  if (!anchor.ok) return null;
  const source = pl || {};
  const forecast = sliceForecastPl(source, anchor);
  const years = (forecast.years || [])
    .map((y) => String(y).replace(/[^\d]/g, '').slice(0, 4))
    .filter((y) => /^\d{4}$/.test(y));
  if (!years.length) return null;
  const ytd = toNumber(assumptions?.ytd_revenue);
  const revenueBase = ytd != null && ytd > 0 ? ytd : yearAmount(source, 'revenue', anchor.year);
  if (!(revenueBase > 0)) return null;
  const ratios = carryForward(forecast.da_ratio, years.length);
  if (!ratios.filled) return null;
  const growth = carryForward(forecast.revenue_growth, years.length);
  const revenues = growth.filled
    ? growAnnualized(revenueBase, growth.values, anchor)
    : years.map(() => null);
  const da = revenues.map((rev, i) => (rev == null ? null : rev * num0(ratios.values[i])));
  const actualDa = revenueBase * num0(ratios.values[0]);
  const stub = anchor.month < 12 && Number(years[0]) === anchor.year;
  if (stub) return { years, da: years.map(() => null), actualDa };
  return { years, da, actualDa };
}

/** 计算成功后，把预测年的折旧摊销、资本开支、ΔNWC 写回现金流量表。实际列和其他年份不动。 */
function applyForecastCashflow(targetCf, dcf) {
  const cf = { ...(targetCf || {}) };
  const series = dcf?.series;
  if (!dcf || dcf.blocked || !series?.years?.length) return cf;
  const years = Array.isArray(cf.years) ? cf.years.map((y) => String(y)) : [];
  const da = Array.isArray(cf.da) ? [...cf.da] : [];
  const capex = Array.isArray(cf.capex) ? [...cf.capex] : [];
  const dnwc = Array.isArray(cf.dnwc) ? [...cf.dnwc] : [];
  series.years.forEach((y, i) => {
    const key = forecastYearKey(y);
    if (!key) return;
    let dest = years.findIndex((oy) => forecastYearKey(oy) === key);
    if (dest < 0) {
      years.push(key);
      dest = years.length - 1;
    }
    da[dest] = series.da?.[i] ?? null;
    capex[dest] = series.capex?.[i] ?? null;
    dnwc[dest] = series.dnwc?.[i] ?? null;
  });
  return { ...cf, years, da, capex, dnwc };
}

module.exports = {
  RATIOS,
  parseAnchor,
  parseValuationDate,
  parseFinancialAnchorDate,
  reportCutoffYmd,
  parseReportCutoff,
  resolveDcfDates,
  isStatementAnchor,
  discountYears,
  calendarDaysBetween,
  flowScale,
  expectedFirstYear,
  buildDcfForecast,
  applyForecastCashflow,
  applyForecastPl,
  impliedForecastDa,
  migrateAssumptionsDates,
};
