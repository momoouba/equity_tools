<template>
  <div class="portfolio-section">
    <div class="section-title">投资组合</div>
    
    <!-- 各基金子基金与直投项目 -->
    <div class="portfolio-subsection">
      <div class="subsection-title">各基金子基金与直投项目</div>
      <div class="fund-table-container">
        <table class="portfolio-table">
          <thead>
            <tr>
              <th class="fixed-column">指标</th>
              <th v-for="fund in fundList" :key="fund">{{ fund }}</th>
            </tr>
          </thead>
          <tbody>
            <tr @click="handleFundClick('fundInvExit')">
              <td class="fixed-column">
                <span class="indicator-label-wrap">子基金 投/退数量<a-tooltip v-if="config.fundInvExitDesc" :content="config.fundInvExitDesc"><icon-info-circle class="indicator-desc-icon" /></a-tooltip></span>
              </td>
              <td v-for="fund in fundList" :key="fund" class="clickable">
                {{ formatNumberPair(getFundData(fund, 'fund_inv'), getFundData(fund, 'fund_exit')) }}
              </td>
            </tr>
            <tr @click="handleFundClick('fundSubExit')">
              <td class="fixed-column">
                <span class="indicator-label-wrap">子基金 认缴/退出<a-tooltip v-if="config.fundSubExitDesc" :content="config.fundSubExitDesc"><icon-info-circle class="indicator-desc-icon" /></a-tooltip></span>
              </td>
              <td v-for="fund in fundList" :key="fund" class="clickable">
                {{ formatAmountPair(getFundData(fund, 'fund_sub'), getFundData(fund, 'fund_exit_amount')) }}
              </td>
            </tr>
            <tr @click="handleFundClick('fundPaidinReceive')">
              <td class="fixed-column">
                <span class="indicator-label-wrap">子基金 实缴/回款<a-tooltip v-if="config.fundPaidinReceiveDesc" :content="config.fundPaidinReceiveDesc"><icon-info-circle class="indicator-desc-icon" /></a-tooltip></span>
              </td>
              <td v-for="fund in fundList" :key="fund" class="clickable">
                {{ formatAmountPair(getFundData(fund, 'fund_paidin'), getFundData(fund, 'fund_receive')) }}
              </td>
            </tr>
            <tr @click="handleFundClick('projectInvExit')">
              <td class="fixed-column">
                <span v-if="config.projectInvExitDesc">
                  <a-tooltip :content="config.projectInvExitDesc">直投项目 投/退数量</a-tooltip>
                </span>
                <span v-else>直投项目 投/退数量</span>
              </td>
              <td v-for="fund in fundList" :key="fund" class="clickable">
                {{ formatNumberPair(getFundData(fund, 'project_inv'), getFundData(fund, 'project_exit')) }}
              </td>
            </tr>
            <tr @click="handleFundClick('projectPaidinReceive')">
              <td class="fixed-column">
                <span class="indicator-label-wrap">直投项目 实缴/回款<a-tooltip v-if="config.projectPaidinReceiveDesc" :content="config.projectPaidinReceiveDesc"><icon-info-circle class="indicator-desc-icon" /></a-tooltip></span>
              </td>
              <td v-for="fund in fundList" :key="fund" class="clickable">
                {{ formatAmountPair(getFundData(fund, 'project_paidin'), getFundData(fund, 'project_receive')) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- 整体组合：直投项目（改版） + 子基金组合 -->
    <div class="perf-portfolio-overall-section">
      <div class="perf-section-title">直投项目</div>
      <div class="direct-board">
        <div class="direct-left">
          <div class="scope-card">
            <div class="scope-card-title">整体项目</div>
            <div class="metric-block clickable" @click="$emit('overall-click')">
              <div class="metric-label">项目数量</div>
              <div class="metric-value">{{ formatNumber(overall?.project_inv) }}</div>
              <div class="metric-change" :class="getChangeClass(overall?.project_inv_change)">{{ formatCountChange(overall?.project_inv_change) }}</div>
            </div>
            <div class="metric-block clickable" @click="$emit('overall-click')">
              <div class="metric-label">退出数量</div>
              <div class="metric-value">{{ formatNumber(overall?.project_exit) }}</div>
              <div class="metric-change" :class="getChangeClass(overall?.project_exit_change)">{{ formatCountChange(overall?.project_exit_change) }}</div>
            </div>
            <div class="metric-block clickable" @click="$emit('overall-click')">
              <div class="metric-label">在持数量</div>
              <div class="metric-value">{{ formatNumber(overall?.project_h) }}</div>
              <div class="metric-change" :class="getChangeClass(overall?.project_h_change)">{{ formatCountChange(overall?.project_h_change) }}</div>
            </div>
            <div class="metric-block clickable" @click="$emit('spv-click')">
              <div class="metric-label">
                <span class="indicator-label-wrap">SPV累计投资金额<a-tooltip v-if="config.spvPaidinAccDesc" :content="config.spvPaidinAccDesc"><icon-info-circle class="indicator-desc-icon" /></a-tooltip></span>
              </div>
              <div class="metric-value">{{ formatAmount(overall?.spv_paidin) }}</div>
              <div class="metric-change" :class="getChangeClass(overall?.spv_paidin_change)">{{ formatChange(overall?.spv_paidin_change) }}</div>
            </div>
          </div>

          <div class="scope-card">
            <div class="scope-card-title">全口径 (含SPV)</div>
            <div class="metric-block clickable" @click="$emit('overall-click')">
              <div class="metric-label">投资金额</div>
              <div class="metric-value">{{ formatAmount(overall?.project_paidin) }}</div>
              <div class="metric-change" :class="getChangeClass(overall?.project_paidin_change)">{{ formatChange(overall?.project_paidin_change) }}</div>
            </div>
            <div class="metric-block clickable" @click="$emit('overall-click')">
              <div class="metric-label">MOC</div>
              <div class="metric-value">{{ formatMultiple(overall?.q_moc) }}</div>
            </div>
            <div class="metric-block clickable" @click="$emit('overall-click')">
              <div class="metric-label">DPI</div>
              <div class="metric-value">{{ formatMultiple(overall?.q_dpi) }}</div>
            </div>
            <div class="metric-row-2">
              <div class="metric-block clickable" @click="$emit('overall-click')">
                <div class="metric-label">总价值</div>
                <div class="metric-value metric-value-sm">{{ formatAmount(overall?.q_total_value) }}</div>
                <div class="metric-change" :class="getChangeClass(overall?.q_total_value_change)">{{ formatChange(overall?.q_total_value_change) }}</div>
              </div>
              <div class="metric-block clickable" @click="$emit('overall-click')">
                <div class="metric-label">回款金额</div>
                <div class="metric-value metric-value-sm">{{ formatAmount(overall?.project_receive) }}</div>
                <div class="metric-change" :class="getChangeClass(overall?.project_receive_change)">{{ formatChange(overall?.project_receive_change) }}</div>
              </div>
            </div>
          </div>

          <div class="scope-card">
            <div class="scope-card-title">穿透口径</div>
            <div class="metric-block clickable" @click="$emit('overall-click')">
              <div class="metric-label">投资金额</div>
              <div class="metric-value">{{ formatAmount(overall?.project_paidin_ct) }}</div>
              <div class="metric-change" :class="getChangeClass(overall?.project_paidin_change_ct)">{{ formatChange(overall?.project_paidin_change_ct) }}</div>
            </div>
            <div class="metric-block clickable" @click="$emit('overall-click')">
              <div class="metric-label">MOC</div>
              <div class="metric-value">{{ formatMultiple(overall?.c_moc) }}</div>
            </div>
            <div class="metric-block clickable" @click="$emit('overall-click')">
              <div class="metric-label">DPI</div>
              <div class="metric-value">{{ formatMultiple(overall?.c_dpi) }}</div>
            </div>
            <div class="metric-row-2">
              <div class="metric-block clickable" @click="$emit('overall-click')">
                <div class="metric-label">总价值</div>
                <div class="metric-value metric-value-sm">{{ formatAmount(overall?.c_total_value) }}</div>
                <div class="metric-change" :class="getChangeClass(overall?.c_total_value_change)">{{ formatChange(overall?.c_total_value_change) }}</div>
              </div>
              <div class="metric-block clickable" @click="$emit('overall-click')">
                <div class="metric-label">回款金额</div>
                <div class="metric-value metric-value-sm">{{ formatAmount(overall?.project_receive_ct) }}</div>
                <div class="metric-change" :class="getChangeClass(overall?.project_receive_change_ct)">{{ formatChange(overall?.project_receive_change_ct) }}</div>
              </div>
            </div>
          </div>
        </div>

        <div class="direct-right">
          <div
            v-for="row in statusRows"
            :key="row.key"
            class="status-bar"
            :class="{ nested: row.nested }"
            @click="$emit('listed-click', row.status)"
          >
            <div class="status-bar-name">{{ row.label }}</div>
            <div class="status-bar-metrics">
              <div class="status-metric"><span class="status-sub">数量</span><span class="status-num">{{ formatNumber(row.num) }}</span></div>
              <div class="status-metric"><span class="status-sub">成本</span><span class="status-num">{{ formatAmount(row.costA) }}</span></div>
              <div class="status-metric"><span class="status-sub">总价值</span><span class="status-num">{{ formatAmount(row.valueA) }}</span></div>
              <div class="status-metric"><span class="status-sub">MOC</span><span class="status-num">{{ formatMultiple(row.mocA) }}</span></div>
              <div class="status-metric"><span class="status-sub">成本(穿透)</span><span class="status-num">{{ formatAmount(row.cost) }}</span></div>
              <div class="status-metric"><span class="status-sub">总价值(穿透)</span><span class="status-num">{{ formatAmount(row.value) }}</span></div>
              <div class="status-metric"><span class="status-sub">MOC(穿透)</span><span class="status-num">{{ formatMultiple(row.moc) }}</span></div>
            </div>
          </div>
        </div>
      </div>

      <div class="perf-section-title" style="margin-top: 20px;">子基金组合</div>
      <div class="overall-grid" @click="$emit('overall-click')">
        <div class="overall-item clickable">
          <div class="overall-label">
            <span class="indicator-label-wrap">累计投资数量<a-tooltip v-if="config.fundInvAccDesc" :content="config.fundInvAccDesc"><icon-info-circle class="indicator-desc-icon" /></a-tooltip></span>
          </div>
          <div class="overall-value">{{ formatNumber(overall?.fund_inv) }}</div>
          <div class="overall-change" :class="getChangeClass(overall?.fund_inv_change)">
            {{ formatChange(overall?.fund_inv_change) }}
          </div>
        </div>
        <div class="overall-item clickable">
          <div class="overall-label">
            <span class="indicator-label-wrap">累计认缴金额<a-tooltip v-if="config.fundSubAccDesc" :content="config.fundSubAccDesc"><icon-info-circle class="indicator-desc-icon" /></a-tooltip></span>
          </div>
          <div class="overall-value">{{ formatAmount(overall?.fund_sub) }}</div>
          <div class="overall-change" :class="getChangeClass(overall?.fund_sub_change)">
            {{ formatChange(overall?.fund_sub_change) }}
          </div>
        </div>
        <div class="overall-item clickable">
          <div class="overall-label">
            <span class="indicator-label-wrap">累计实缴金额<a-tooltip v-if="config.fundPaidinAccDesc" :content="config.fundPaidinAccDesc"><icon-info-circle class="indicator-desc-icon" /></a-tooltip></span>
          </div>
          <div class="overall-value">{{ formatAmount(overall?.fund_paidin) }}</div>
          <div class="overall-change" :class="getChangeClass(overall?.fund_paidin_change)">
            {{ formatChange(overall?.fund_paidin_change) }}
          </div>
        </div>
        <div class="overall-item clickable">
          <div class="overall-label">
            <span class="indicator-label-wrap">累计退出数量<a-tooltip v-if="config.fundExitAccDesc" :content="config.fundExitAccDesc"><icon-info-circle class="indicator-desc-icon" /></a-tooltip></span>
          </div>
          <div class="overall-value overall-value-blue">{{ formatNumber(overall?.fund_exit) }}</div>
          <div class="overall-change" :class="getChangeClass(overall?.fund_exit_change)">
            {{ formatChange(overall?.fund_exit_change) }}
          </div>
        </div>
        <div class="overall-item clickable">
          <div class="overall-label">
            <span class="indicator-label-wrap">累计退出金额<a-tooltip v-if="config.fundExitAmountAccDesc" :content="config.fundExitAmountAccDesc"><icon-info-circle class="indicator-desc-icon" /></a-tooltip></span>
          </div>
          <div class="overall-value overall-value-blue">{{ formatAmount(overall?.fund_exit_amount) }}</div>
          <div class="overall-change" :class="getChangeClass(overall?.fund_exit_amount_change)">
            {{ formatChange(overall?.fund_exit_amount_change) }}
          </div>
        </div>
        <div class="overall-item clickable">
          <div class="overall-label">
            <span class="indicator-label-wrap">累计回款金额<a-tooltip v-if="config.fundReceiveAccDesc" :content="config.fundReceiveAccDesc"><icon-info-circle class="indicator-desc-icon" /></a-tooltip></span>
          </div>
          <div class="overall-value overall-value-blue">{{ formatAmount(overall?.fund_receive) }}</div>
          <div class="overall-change" :class="getChangeClass(overall?.fund_receive_change)">
            {{ formatChange(overall?.fund_receive_change) }}
          </div>
        </div>
      </div>
      <div class="overall-grid" style="margin-top: 12px;" @click="$emit('overall-click-sf')">
        <div class="overall-item clickable">
          <div class="overall-label">
            <span class="indicator-label-wrap">累计投资数量（外部）<a-tooltip v-if="config.fundInvAccDesc" :content="config.fundInvAccDesc"><icon-info-circle class="indicator-desc-icon" /></a-tooltip></span>
          </div>
          <div class="overall-value">{{ formatNumber(overall?.fund_inv_w) }}</div>
          <div class="overall-change" :class="getChangeClass(overall?.fund_inv_change_w)">
            {{ formatChange(overall?.fund_inv_change_w) }}
          </div>
        </div>
        <div class="overall-item clickable">
          <div class="overall-label">
            <span class="indicator-label-wrap">累计认缴金额（外部）<a-tooltip v-if="config.fundSubAccDesc" :content="config.fundSubAccDesc"><icon-info-circle class="indicator-desc-icon" /></a-tooltip></span>
          </div>
          <div class="overall-value">{{ formatAmount(overall?.fund_sub_w) }}</div>
          <div class="overall-change" :class="getChangeClass(overall?.fund_sub_change_w)">
            {{ formatChange(overall?.fund_sub_change_w) }}
          </div>
        </div>
        <div class="overall-item clickable">
          <div class="overall-label">
            <span class="indicator-label-wrap">累计实缴金额（外部）<a-tooltip v-if="config.fundPaidinAccDesc" :content="config.fundPaidinAccDesc"><icon-info-circle class="indicator-desc-icon" /></a-tooltip></span>
          </div>
          <div class="overall-value">{{ formatAmount(overall?.fund_paidin_w) }}</div>
          <div class="overall-change" :class="getChangeClass(overall?.fund_paidin_change_w)">
            {{ formatChange(overall?.fund_paidin_change_w) }}
          </div>
        </div>
        <div class="overall-item clickable">
          <div class="overall-label">
            <span class="indicator-label-wrap">累计退出数量（外部）<a-tooltip v-if="config.fundExitAccDesc" :content="config.fundExitAccDesc"><icon-info-circle class="indicator-desc-icon" /></a-tooltip></span>
          </div>
          <div class="overall-value overall-value-blue">{{ formatNumber(overall?.fund_exit_w) }}</div>
          <div class="overall-change" :class="getChangeClass(overall?.fund_exit_change_w)">
            {{ formatChange(overall?.fund_exit_change_w) }}
          </div>
        </div>
        <div class="overall-item clickable">
          <div class="overall-label">
            <span class="indicator-label-wrap">累计退出金额（外部）<a-tooltip v-if="config.fundExitAmountAccDesc" :content="config.fundExitAmountAccDesc"><icon-info-circle class="indicator-desc-icon" /></a-tooltip></span>
          </div>
          <div class="overall-value overall-value-blue">{{ formatAmount(overall?.fund_exit_amount_w) }}</div>
          <div class="overall-change" :class="getChangeClass(overall?.fund_exit_amount_change_w)">
            {{ formatChange(overall?.fund_exit_amount_change_w) }}
          </div>
        </div>
        <div class="overall-item clickable">
          <div class="overall-label">
            <span class="indicator-label-wrap">累计回款金额（外部）<a-tooltip v-if="config.fundReceiveAccDesc" :content="config.fundReceiveAccDesc"><icon-info-circle class="indicator-desc-icon" /></a-tooltip></span>
          </div>
          <div class="overall-value overall-value-blue">{{ formatAmount(overall?.fund_receive_w) }}</div>
          <div class="overall-change" :class="getChangeClass(overall?.fund_receive_change_w)">
            {{ formatChange(overall?.fund_receive_change_w) }}
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { IconInfoCircle } from '@arco-design/web-vue/es/icon';

const props = defineProps({
  funds: {
    type: Array,
    default: () => []
  },
  overall: {
    type: Object,
    default: () => null
  },
  config: {
    type: Object,
    default: () => ({})
  }
});

const emit = defineEmits(['fund-click', 'overall-click', 'overall-click-sf', 'spv-click', 'listed-click']);

const fundList = computed(() => props.funds.map(f => f.fund));

const statusRows = computed(() => {
  const o = props.overall || {};
  return [
    {
      key: 'ipo',
      status: '已上市',
      label: '已上市',
      nested: false,
      num: o.ipo_num,
      costA: o.ipo_cost_a,
      valueA: o.ipo_valuation_a,
      mocA: o.ipo_moc_a,
      cost: o.ipo_cost,
      value: o.ipo_valuation,
      moc: o.ipo_moc
    },
    {
      key: 'ipo_h',
      status: '在持上市',
      label: '其中：在持上市',
      nested: true,
      num: o.ipo_num_h,
      costA: o.ipo_cost_h_a,
      valueA: o.ipo_value_h_a,
      mocA: o.ipo_moc_h_a,
      cost: o.ipo_cost_h,
      value: o.ipo_value_h,
      moc: o.ipo_moc_h
    },
    {
      key: 'sl',
      status: '已受理',
      label: '已受理',
      nested: false,
      num: o.sl_num,
      costA: o.sl_cost_a,
      valueA: o.sl_valuation_a,
      mocA: o.sl_moc_a,
      cost: o.sl_cost,
      value: o.sl_valuation,
      moc: o.sl_moc
    },
    {
      key: 'fd',
      status: '辅导备案',
      label: '已辅导',
      nested: false,
      num: o.fd_num,
      costA: o.fd_cost_a,
      valueA: o.fd_valuation_a,
      mocA: o.fd_moc_a,
      cost: o.fd_cost,
      value: o.fd_valuation,
      moc: o.fd_moc
    },
    {
      key: 'o',
      status: '其他',
      label: '其他',
      nested: false,
      num: o.o_num,
      costA: o.o_cost_a,
      valueA: o.o_valuation_a,
      mocA: o.o_moc_a,
      cost: o.o_cost,
      value: o.o_valuation,
      moc: o.o_moc
    }
  ];
});

const getFundData = (fundName, key) => {
  const fund = props.funds.find(f => f.fund === fundName);
  return fund ? fund[key] : null;
};

const formatNumber = (val) => {
  if (val === null || val === undefined) return '/';
  if (val === 0) return '-';
  return Math.round(val).toLocaleString();
};

const formatAmount = (val) => {
  if (val === null || val === undefined) return '/';
  if (val === 0) return '-';
  return (val / 100000000).toFixed(2);
};

const formatMultiple = (val) => {
  if (val === null || val === undefined) return '/';
  if (val === 0) return '-';
  return `${Number(val).toFixed(2)}x`;
};

const formatNumberPair = (val1, val2) => `${formatNumber(val1)} / ${formatNumber(val2)}`;
const formatAmountPair = (val1, val2) => `${formatAmount(val1)} / ${formatAmount(val2)}`;

const formatChange = (val) => {
  if (val === null || val === undefined) return '';
  if (val === 0) return '较上月末 -';
  const prefix = val > 0 ? '+' : '';
  return `较上月末 ${prefix}${formatAmount(val)}`;
};

const formatCountChange = (val) => {
  if (val === null || val === undefined) return '';
  if (val === 0) return '较上月末 -';
  const prefix = val > 0 ? '+' : '';
  return `较上月末 ${prefix}${Math.round(val)}`;
};

const getChangeClass = (val) => {
  if (val === null || val === undefined || val === 0) return '';
  return val > 0 ? 'positive' : 'negative';
};

const handleFundClick = (type) => {
  emit('fund-click', type);
};
</script>

<style scoped>
.portfolio-section {
  background: #fff;
  border-radius: 8px;
  padding: 20px;
  margin-bottom: 20px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06);
}

.section-title {
  font-size: 18px;
  font-weight: 600;
  color: #1d2129;
  margin-bottom: 16px;
  padding-bottom: 12px;
  border-bottom: 1px solid #e5e6eb;
}

.portfolio-subsection {
  margin-bottom: 24px;
}

.subsection-title {
  font-size: 16px;
  font-weight: 500;
  color: #4e5969;
  margin-bottom: 12px;
}

.fund-table-container {
  overflow-x: auto;
}

.portfolio-table {
  width: 100%;
  border-collapse: collapse;
  min-width: 800px;
}

.portfolio-table th,
.portfolio-table td {
  padding: 12px 16px;
  text-align: center;
  border-bottom: 1px solid #e5e6eb;
  white-space: nowrap;
}

.portfolio-table th {
  background: #f7f8fa;
  font-weight: 500;
  color: #4e5969;
}

.fixed-column {
  position: sticky;
  left: 0;
  background: #fff;
  font-weight: 500;
  color: #4e5969;
}

.portfolio-table th:first-child {
  background: #f7f8fa;
}

.clickable {
  cursor: pointer;
  color: #165dff;
}

.clickable:hover {
  background: #f2f3f5;
}

.overall-grid {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 16px;
}

.overall-item {
  background: #f7f8fa;
  border-radius: 6px;
  padding: 16px;
  text-align: center;
}

.overall-item.clickable {
  cursor: pointer;
  transition: background 0.3s;
}

.overall-item.clickable:hover {
  background: #e5e6eb;
}

.overall-label {
  font-size: 13px;
  color: #86909c;
  margin-bottom: 8px;
}

.overall-value {
  font-size: 20px;
  font-weight: 600;
  color: #1d2129;
  margin-bottom: 4px;
}

.overall-value-blue {
  color: #1AA8E9;
}

.overall-change {
  font-size: 12px;
  color: #86909c;
}

.overall-change.positive {
  color: #00b42a;
}

.overall-change.negative {
  color: #f53f3f;
}

.indicator-desc-icon {
  margin-left: 4px;
  vertical-align: middle;
  color: #86909c;
  font-size: 14px;
  cursor: help;
}

.indicator-desc-icon:hover {
  color: #165dff;
}

.perf-portfolio-overall-section {
  margin-top: 8px;
}
.perf-section-title {
  font-size: 18px;
  font-weight: 600;
  color: #fff;
  margin-bottom: 16px;
  padding: 10px 16px;
  background: #1AA8E9;
  border-bottom: none;
  text-align: center;
}

.direct-board {
  display: grid;
  grid-template-columns: minmax(520px, 1.15fr) minmax(420px, 1fr);
  gap: 12px;
  align-items: stretch;
}
.direct-left {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  align-items: stretch;
  min-height: 100%;
}
.scope-card {
  background: #f7f8fa;
  border-radius: 8px;
  padding: 12px;
  display: grid;
  grid-template-rows: auto repeat(4, minmax(0, 1fr));
  gap: 10px;
  height: 100%;
  min-height: 0;
  box-sizing: border-box;
}
.scope-card-title {
  text-align: left;
  font-size: 14px;
  font-weight: 600;
  color: #00024C;
  padding-bottom: 8px;
  border-bottom: 1px solid #e5e6eb;
}
.metric-block {
  background: #fff;
  border-radius: 6px;
  padding: 10px 12px;
  text-align: left;
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-height: 0;
  height: 100%;
  box-sizing: border-box;
}
.metric-block.clickable:hover {
  background: #f2f3f5;
}
.metric-label {
  font-size: 12px;
  color: #86909c;
  margin-bottom: 6px;
}
.metric-value {
  font-size: 22px;
  font-weight: 700;
  color: #1AA8E9;
  line-height: 1.2;
}
.metric-value-sm {
  font-size: 18px;
}
.metric-change {
  margin-top: 4px;
  font-size: 12px;
  color: #86909c;
}
.metric-change.positive { color: #00b42a; }
.metric-change.negative { color: #f53f3f; }
.metric-row-2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  min-height: 0;
  height: 100%;
}
.metric-row-2 > .metric-block {
  height: 100%;
}
.direct-right {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
  min-height: 100%;
}
.status-bar {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  justify-content: flex-start;
  gap: 8px;
  background: #fff;
  border: 1px solid #e5e6eb;
  border-radius: 8px;
  padding: 10px 14px;
  cursor: pointer;
  flex: 1 1 0;
  min-height: 0;
  box-sizing: border-box;
}
.status-bar:hover {
  border-color: #94bfff;
  background: #f7faff;
}
.status-bar.nested {
  background: #e8f3ff;
  border-color: #bedaff;
}
.status-bar-name {
  width: 100%;
  flex-shrink: 0;
  font-size: 13px;
  font-weight: 600;
  color: #00024C;
  text-align: left;
  line-height: 1.2;
}
.status-bar-metrics {
  flex: 1;
  display: flex;
  align-items: stretch;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  min-height: 0;
}
.status-metric {
  flex: 1 1 0;
  text-align: left;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
}
.status-sub {
  display: block;
  font-size: 11px;
  color: #86909c;
  margin-bottom: 4px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.status-num {
  display: block;
  font-size: 14px;
  font-weight: 600;
  color: #1AA8E9;
  line-height: 1.2;
}
@media (max-width: 1280px) {
  .direct-board {
    grid-template-columns: 1fr;
  }
  .direct-right {
    min-height: 320px;
  }
}
@media (max-width: 900px) {
  .direct-left {
    grid-template-columns: 1fr;
  }
}
</style>
