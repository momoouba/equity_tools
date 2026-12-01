<template>
  <a-modal
    v-model:visible="visible"
    title="SPV投资组合明细"
    :width="1200"
    :footer="false"
    @cancel="handleClose"
  >
    <div class="modal-header">
      <span>单位：人民币元</span>
      <span>数据截至日期：{{ versionDate }}</span>
      <span>版本号：{{ version }}</span>
      <a-button type="primary" class="export-btn" @click="handleExport">
        <template #icon><icon-download /></template>
        导出底稿
      </a-button>
    </div>
    <a-spin :loading="loading" style="width: 100%">
      <div class="spv-scroll">
        <table class="spv-table">
          <thead>
            <tr>
              <th class="col-index">序号</th>
              <th>基金名称</th>
              <th>基金类型</th>
              <th>成立时间</th>
              <th>投资类别</th>
              <th>项目名称</th>
              <th class="col-amount">项目认缴金额累计</th>
              <th class="col-amount">项目实缴金额累计</th>
              <th class="col-amount">项目回款金额累计</th>
              <th class="col-amount">基金实缴累计</th>
              <th class="col-amount">外部LP实缴累计</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, idx) in tableData" :key="idx">
              <td class="col-index">{{ idx + 1 }}</td>
              <td>{{ row.fund || '-' }}</td>
              <td>{{ row.fund_type || '-' }}</td>
              <td>{{ formatDate(row.set_up_date) }}</td>
              <td>{{ row.transaction_type || '-' }}</td>
              <td>{{ row.project || '-' }}</td>
              <td class="td-num">{{ formatAmountYuan(row.acc_sub) }}</td>
              <td class="td-num">{{ formatAmountYuan(row.acc_paidin) }}</td>
              <td class="td-num">{{ formatAmountYuan(row.acc_receive) }}</td>
              <td class="td-num">{{ formatAmountYuan(row.fund_paid) }}</td>
              <td class="td-num">{{ formatAmountYuan(row.lp_paid) }}</td>
            </tr>
            <tr v-if="tableData.length === 0">
              <td colspan="11" class="empty-cell">暂无数据</td>
            </tr>
          </tbody>
          <tfoot v-if="tableData.length > 0">
            <tr class="summary-row">
              <td class="col-index" colspan="6">合计</td>
              <td class="td-num">{{ formatAmountYuan(allSum.acc_sub) }}</td>
              <td class="td-num">{{ formatAmountYuan(allSum.acc_paidin) }}</td>
              <td class="td-num">{{ formatAmountYuan(allSum.acc_receive) }}</td>
              <td class="td-num">{{ formatAmountYuan(allSum.fund_paid) }}</td>
              <td class="td-num">{{ formatAmountYuan(allSum.lp_paid) }}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </a-spin>
  </a-modal>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { Message } from '@arco-design/web-vue';
import { IconDownload } from '@arco-design/web-vue/es/icon';
import { dashboardApi, exportApi } from '../../../api/performance';

const props = defineProps({
  visible: Boolean,
  version: String
});
const emit = defineEmits(['update:visible']);

const loading = ref(false);
const tableData = ref([]);

const visible = computed({
  get: () => props.visible,
  set: (val) => emit('update:visible', val)
});

const versionDate = computed(() => {
  if (!props.version) return '';
  const d = props.version.substring(0, 8);
  return `${d.substring(0, 4)}-${d.substring(4, 6)}-${d.substring(6, 8)}`;
});

const allSum = computed(() => {
  const acc = { acc_sub: 0, acc_paidin: 0, acc_receive: 0, fund_paid: 0, lp_paid: 0 };
  const seenFund = new Set();
  tableData.value.forEach((row) => {
    acc.acc_sub += Number(row.acc_sub) || 0;
    acc.acc_paidin += Number(row.acc_paidin) || 0;
    acc.acc_receive += Number(row.acc_receive) || 0;
    const fundKey = row.fund || '';
    if (!seenFund.has(fundKey)) {
      seenFund.add(fundKey);
      acc.fund_paid += Number(row.fund_paid) || 0;
      acc.lp_paid += Number(row.lp_paid) || 0;
    }
  });
  return acc;
});

const formatAmountYuan = (val) => {
  if (val === null || val === undefined) return '/';
  if (Number(val) === 0) return '-';
  return Number(val).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const formatDate = (val) => {
  if (!val) return '-';
  return String(val).substring(0, 10);
};

const loadData = async () => {
  if (!props.version) return;
  loading.value = true;
  try {
    const res = await dashboardApi.getSpvDetail(props.version);
    if (res.success) {
      tableData.value = res.data?.list || [];
    }
  } catch (error) {
    console.error('加载SPV明细失败:', error);
  } finally {
    loading.value = false;
  }
};

const handleExport = async () => {
  try {
    const blob = await exportApi.exportSpvDetail(props.version);
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const date = new Date().toISOString().split('T')[0].replace(/-/g, '');
    link.download = `${props.version}-SPV投资组合明细-${date}.xlsx`;
    link.click();
    window.URL.revokeObjectURL(url);
    Message.success('导出成功');
  } catch (error) {
    Message.error('导出失败');
  }
};

const handleClose = () => { visible.value = false; };

watch(() => props.visible, (val) => { if (val) loadData(); });
</script>

<style scoped>
.modal-header {
  display: flex;
  align-items: center;
  gap: 24px;
  margin-bottom: 16px;
  padding: 12px 16px;
  background: #f7f8fa;
  border-radius: 4px;
  color: #4e5969;
  font-size: 14px;
}
.export-btn {
  margin-left: auto;
}
.spv-scroll {
  max-height: 520px;
  overflow: auto;
  border: 1px solid #e5e6eb;
  border-radius: 4px;
}
.spv-table {
  width: 100%;
  min-width: 1100px;
  border-collapse: collapse;
  font-size: 13px;
}
.spv-table th,
.spv-table td {
  padding: 6px 10px;
  border: 1px solid #e5e6eb;
  white-space: nowrap;
}
.spv-table th {
  background: #f7f8fa;
  font-weight: 500;
  color: #4e5969;
  position: sticky;
  top: 0;
  z-index: 2;
}
.spv-table .col-index {
  text-align: center;
  width: 48px;
}
.spv-table .col-amount,
.spv-table .td-num {
  text-align: right;
}
.spv-table tfoot td {
  background: #165dff;
  color: #fff;
  font-weight: 500;
  position: sticky;
  bottom: 0;
  z-index: 2;
}
.empty-cell {
  text-align: center;
  color: #86909c;
  padding: 24px 0 !important;
}
</style>
