<template>
  <a-modal
    v-model:visible="visible"
    :title="modalTitle"
    :width="1280"
    :footer="false"
    :body-style="{ height: 'calc(75vh - 56px)', maxHeight: 'calc(75vh - 56px)', overflow: 'hidden', display: 'flex', flexDirection: 'column', paddingBottom: 0 }"
    @cancel="handleClose"
  >
    <a-spin :loading="loading" class="listed-spin">
      <div class="listed-wrap">
        <div class="modal-header modal-header-with-btn">
          <div class="modal-header-left">
            <span>单位：人民币元</span>
            <span>数据截至日期：{{ versionDate }}</span>
            <span>版本号：{{ version }}</span>
          </div>
          <div class="modal-header-right">
            <a-button type="primary" @click="handleExport">
              <template #icon><icon-download /></template>
              导出
            </a-button>
          </div>
        </div>
        <div class="listed-scroll">
          <table class="listed-table">
            <thead>
              <tr>
                <th>基金名称</th>
                <th>项目简称</th>
                <th>{{ isListedLike ? '上市日期' : '上市进展日期' }}</th>
                <th>{{ isListedLike ? '股票代码' : '最新状态' }}</th>
                <th class="col-amount">投资成本(穿透)</th>
                <th class="col-amount">投资成本</th>
                <th class="col-amount">剩余成本(穿透)</th>
                <th class="col-amount">剩余成本</th>
                <th class="col-amount">已实现价值</th>
                <th class="col-amount">未实现价值</th>
                <th class="col-amount">总价值(穿透)</th>
                <th class="col-amount">总价值</th>
                <th class="col-amount">MOC</th>
                <th v-if="showDpi" class="col-amount">DPI</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, i) in tableData" :key="row.F_Id || i">
                <td>{{ row.fund }}</td>
                <td>{{ row.project }}</td>
                <td>{{ formatDate(row.ipo_date) }}</td>
                <td>{{ isListedLike ? (row.ticker || '-') : (row.ipo_progress || '-') }}</td>
                <td class="td-num">{{ formatAmountYuan(row.paid_amount) }}</td>
                <td class="td-num">{{ formatAmountYuan(row.total_paid_amount) }}</td>
                <td class="td-num">{{ formatAmountYuan(row.rest_cost) }}</td>
                <td class="td-num">{{ formatAmountYuan(rowTotalRest(row)) }}</td>
                <td class="td-num">{{ formatAmountYuan(row.realized) }}</td>
                <td class="td-num">{{ formatAmountYuan(row.unrealized) }}</td>
                <td class="td-num">{{ formatAmountYuan(row.value) }}</td>
                <td class="td-num">{{ formatAmountYuan(row.total_value) }}</td>
                <td class="td-num">{{ formatDecimal(row.moc) }}</td>
                <td v-if="showDpi" class="td-num">{{ formatDecimal(row.dpi) }}</td>
              </tr>
              <tr v-if="tableData.length === 0">
                <td :colspan="showDpi ? 14 : 13" class="empty-cell">暂无数据</td>
              </tr>
            </tbody>
            <tfoot v-if="tableData.length > 0">
              <tr class="summary-row">
                <td>合计</td>
                <td>去重项目个数：{{ projectCountDedup }}</td>
                <td /><td />
                <td class="td-num">{{ formatAmountYuan(sumPaid) }}</td>
                <td class="td-num">{{ formatAmountYuan(sumTotalPaid) }}</td>
                <td class="td-num">{{ formatAmountYuan(sumRestCost) }}</td>
                <td class="td-num">{{ formatAmountYuan(sumTotalRestCost) }}</td>
                <td class="td-num">{{ formatAmountYuan(sumRealized) }}</td>
                <td class="td-num">{{ formatAmountYuan(sumUnrealized) }}</td>
                <td class="td-num">{{ formatAmountYuan(sumValue) }}</td>
                <td class="td-num">{{ formatAmountYuan(sumTotalValue) }}</td>
                <td class="td-num">{{ formatDecimal(sumMoc) }}</td>
                <td v-if="showDpi" class="td-num">{{ formatDecimal(sumDpi) }}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </a-spin>
  </a-modal>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { Message } from '@arco-design/web-vue';
import { IconDownload } from '@arco-design/web-vue/es/icon';
import { dashboardApi, exportApi } from '../../../api/performance';

const TITLE_MAP = {
  已上市: '已上市企业明细',
  在持上市: '在持上市企业明细',
  已受理: '已受理企业明细',
  辅导备案: '已辅导企业明细',
  其他: '其他企业明细'
};

const props = defineProps({
  visible: Boolean,
  version: String,
  status: { type: String, default: '已上市' }
});
const emit = defineEmits(['update:visible']);

const loading = ref(false);
const tableData = ref([]);
const summary = ref({});

const visible = computed({
  get: () => props.visible,
  set: (val) => emit('update:visible', val)
});

const versionDate = computed(() => {
  if (!props.version) return '';
  const d = props.version.substring(0, 8);
  return `${d.substring(0, 4)}-${d.substring(4, 6)}-${d.substring(6, 8)}`;
});

const modalTitle = computed(() => TITLE_MAP[props.status] || '上市进展企业明细');
const isListedLike = computed(() => props.status === '已上市' || props.status === '在持上市');
const showDpi = computed(() => !isListedLike.value);

const projectCountDedup = computed(() => {
  if (summary.value.projectCountDedup != null) return summary.value.projectCountDedup;
  return new Set(tableData.value.map(r => String(r.project || '').trim()).filter(Boolean)).size;
});

const rowTotalRest = (row) => (
  row.total_rest_cost != null
    ? row.total_rest_cost
    : (Number(row.rest_cost) || 0) + (Number(row.lp_rest_cost) || 0)
);
const sumPaid = computed(() => Number(summary.value.paid_amount ?? tableData.value.reduce((s, r) => s + (Number(r.paid_amount) || 0), 0)));
const sumTotalPaid = computed(() => Number(summary.value.total_paid_amount ?? tableData.value.reduce((s, r) => s + (Number(r.total_paid_amount) || 0), 0)));
const sumRestCost = computed(() => Number(summary.value.rest_cost ?? tableData.value.reduce((s, r) => s + (Number(r.rest_cost) || 0), 0)));
const sumTotalRestCost = computed(() => Number(summary.value.total_rest_cost ?? tableData.value.reduce((s, r) => s + Number(rowTotalRest(r) || 0), 0)));
const sumRealized = computed(() => Number(summary.value.realized ?? tableData.value.reduce((s, r) => s + (Number(r.realized) || 0), 0)));
const sumUnrealized = computed(() => Number(summary.value.unrealized ?? tableData.value.reduce((s, r) => s + (Number(r.unrealized) || 0), 0)));
const sumValue = computed(() => Number(summary.value.value ?? tableData.value.reduce((s, r) => s + (Number(r.value) || 0), 0)));
const sumTotalValue = computed(() => Number(summary.value.total_value ?? tableData.value.reduce((s, r) => s + (Number(r.total_value) || 0), 0)));
const sumDpi = computed(() => summary.value.dpi != null ? summary.value.dpi : (sumPaid.value !== 0 ? sumRealized.value / sumPaid.value : null));
const sumMoc = computed(() => summary.value.moc != null ? summary.value.moc : (sumPaid.value !== 0 ? sumValue.value / sumPaid.value : null));

const formatAmountYuan = (val) => {
  if (val === null || val === undefined) return '/';
  return Number(val).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const formatDecimal = (val) => {
  if (val === null || val === undefined) return '/';
  return Number(val).toFixed(2);
};

const formatDate = (val) => {
  if (!val) return '';
  const s = String(val);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.substring(0, 10);
  if (/^\d{8}$/.test(s)) return `${s.substring(0, 4)}-${s.substring(4, 6)}-${s.substring(6, 8)}`;
  return s.substring(0, 10);
};

const loadData = async () => {
  if (!props.version) return;
  loading.value = true;
  try {
    const res = await dashboardApi.getListedEnterprises(props.version, props.status || '已上市');
    if (res.success) {
      tableData.value = res.data?.list || [];
      summary.value = res.data?.summary || {};
    }
  } catch (error) {
    console.error('加载上市进展企业明细失败:', error);
  } finally {
    loading.value = false;
  }
};

const handleExport = async () => {
  try {
    const blob = await exportApi.exportListedEnterprises(props.version, props.status || '已上市');
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const date = new Date().toISOString().split('T')[0].replace(/-/g, '');
    link.download = `${props.version}-${TITLE_MAP[props.status] || '上市进展企业明细'}-${date}.xlsx`;
    link.click();
    window.URL.revokeObjectURL(url);
    Message.success('导出成功');
  } catch (error) {
    Message.error('导出失败');
  }
};

const handleClose = () => { visible.value = false; };

watch(() => props.visible, (val) => { if (val) loadData(); });
watch(() => props.status, () => { if (props.visible) loadData(); });
</script>

<style scoped>
.listed-spin {
  width: 100%;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.listed-spin :deep(.arco-spin) {
  flex: 1;
  min-height: 0;
}
.listed-wrap {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
.modal-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 24px;
  flex-shrink: 0;
  margin-bottom: 16px;
  padding: 12px 16px;
  background: #f7f8fa;
  border-radius: 4px;
  color: #4e5969;
  font-size: 14px;
}
.modal-header-left {
  display: flex;
  gap: 24px;
}
.modal-header-right {
  display: flex;
  align-items: center;
  gap: 12px;
}
.listed-scroll {
  flex: 0 0 auto;
  min-height: 0;
  max-height: 520px;
  overflow: auto;
  background: #fff;
  border: 1px solid #e5e6eb;
  border-radius: 4px;
}
.listed-table {
  width: 100%;
  min-width: 1180px;
  border-collapse: collapse;
  font-size: 13px;
}
.listed-table th,
.listed-table td {
  padding: 6px 10px;
  text-align: left;
  border: 1px solid #e5e6eb;
  white-space: nowrap;
}
.listed-table th {
  background: #f7f8fa;
  font-weight: 500;
  color: #4e5969;
  position: sticky;
  top: 0;
  z-index: 2;
}
.listed-table .col-amount,
.listed-table .td-num {
  text-align: right;
}
.listed-table tfoot td {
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
