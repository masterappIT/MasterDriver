<script setup lang="ts">
import { formatCostTotals, smsMoney } from '../format';

export type SmsCostRange = 'today' | 'month' | '30d' | 'all';

export interface SmsCostTotal {
  currency: string;
  amount: number;
}

export interface SmsCostPeriod {
  sent: number;
  otpSent: number;
  testSent: number;
  failed: number;
  unpricedSent: number;
  totals: SmsCostTotal[];
}

export interface SmsProviderCostRow extends SmsCostPeriod {
  key: 'ACCESSYOU' | 'SPUG' | 'SMS253_DOMESTIC' | 'SMS253_INTERNATIONAL';
  provider: 'ACCESSYOU' | 'SPUG' | 'SMS253';
  route: 'DOMESTIC' | 'INTERNATIONAL' | null;
  currentUnitPrice: number;
  currentCurrency: string;
}

export interface SmsCountryCostRow extends SmsCostPeriod {
  countryCode: string;
}

export interface SmsCostResponse {
  range: SmsCostRange;
  from: string | null;
  to: string;
  periods: {
    today: SmsCostPeriod;
    thisMonth: SmsCostPeriod;
    last30Days: SmsCostPeriod;
  };
  summary: SmsCostPeriod;
  byProvider: SmsProviderCostRow[];
  byCountry: SmsCountryCostRow[];
}

defineProps<{
  data: SmsCostResponse;
  loading?: boolean;
}>();

const emit = defineEmits<{
  (e: 'change-range', range: SmsCostRange): void;
  (e: 'configure-pricing'): void;
}>();

const RANGES: { key: SmsCostRange; label: string }[] = [
  { key: 'today', label: '今日' },
  { key: 'month', label: '本月' },
  { key: '30d', label: '近 30 日' },
  { key: 'all', label: '全部' },
];

const PROVIDER_LABEL: Record<SmsProviderCostRow['key'], string> = {
  ACCESSYOU: 'AccessYou 易通訊',
  SPUG: 'Spug 推送助手',
  SMS253_DOMESTIC: '253 雲通訊（國內）',
  SMS253_INTERNATIONAL: '253 雲通訊（國際）',
};

const COUNTRY_LABEL: Record<string, string> = {
  '+852': '+852 香港',
  '+853': '+853 澳門',
  '+86': '+86 內地',
};

function periodCost(period: SmsCostPeriod): string {
  return formatCostTotals(period.totals, period.sent > 0 ? '未設單價' : 'HK$0.00');
}

function unitPriceLabel(row: SmsProviderCostRow): string {
  return row.currentUnitPrice > 0 ? `${smsMoney(row.currentUnitPrice, row.currentCurrency)} / 則` : '未設定';
}

function rowCost(row: SmsCostPeriod): string {
  if (row.totals.length) return formatCostTotals(row.totals);
  return row.sent > 0 ? '未設單價' : '—';
}
</script>

<template>
  <div class="sms-cost">
    <div class="mt-card-head">
      <div>
        <h3>簡訊費用統計</h3>
        <p>僅計算狀態為「已送出」的簡訊（含登入與測試），按各供應商設定的每條單價估算；失敗或被拒絕不計費。</p>
      </div>
      <div class="mt-chips" role="group" aria-label="費用統計期間">
        <button
          v-for="item in RANGES"
          :key="item.key"
          type="button"
          class="mt-chip"
          :class="{ 'is-active': data.range === item.key }"
          :disabled="loading"
          @click="emit('change-range', item.key)"
        >
          {{ item.label }}
        </button>
      </div>
    </div>

    <div class="sms-cost__summary">
      <button
        type="button"
        class="sms-cost__tile"
        :class="{ 'is-active': data.range === 'today' }"
        @click="emit('change-range', 'today')"
      >
        <span class="sms-cost__tile-label">今日預估費用</span>
        <strong>{{ periodCost(data.periods.today) }}</strong>
        <small>
          已送出 {{ data.periods.today.sent }} 則（登入 {{ data.periods.today.otpSent }} · 測試 {{ data.periods.today.testSent }}） · 失敗 {{ data.periods.today.failed }} 則
        </small>
        <small v-if="data.periods.today.unpricedSent" class="sms-cost__unpriced">另有 {{ data.periods.today.unpricedSent }} 則未設單價</small>
      </button>

      <button
        type="button"
        class="sms-cost__tile"
        :class="{ 'is-active': data.range === 'month' }"
        @click="emit('change-range', 'month')"
      >
        <span class="sms-cost__tile-label">本月預估費用</span>
        <strong>{{ periodCost(data.periods.thisMonth) }}</strong>
        <small>
          已送出 {{ data.periods.thisMonth.sent }} 則（登入 {{ data.periods.thisMonth.otpSent }} · 測試 {{ data.periods.thisMonth.testSent }}） · 失敗 {{ data.periods.thisMonth.failed }} 則
        </small>
        <small v-if="data.periods.thisMonth.unpricedSent" class="sms-cost__unpriced">另有 {{ data.periods.thisMonth.unpricedSent }} 則未設單價</small>
      </button>

      <button
        type="button"
        class="sms-cost__tile"
        :class="{ 'is-active': data.range === '30d' }"
        @click="emit('change-range', '30d')"
      >
        <span class="sms-cost__tile-label">近 30 日預估費用</span>
        <strong>{{ periodCost(data.periods.last30Days) }}</strong>
        <small>
          已送出 {{ data.periods.last30Days.sent }} 則（登入 {{ data.periods.last30Days.otpSent }} · 測試 {{ data.periods.last30Days.testSent }}） · 失敗 {{ data.periods.last30Days.failed }} 則
        </small>
        <small v-if="data.periods.last30Days.unpricedSent" class="sms-cost__unpriced">另有 {{ data.periods.last30Days.unpricedSent }} 則未設單價</small>
      </button>
    </div>

    <div v-if="data.summary.unpricedSent > 0" class="mt-banner is-warning">
      <span>目前期間有 <strong>{{ data.summary.unpricedSent }}</strong> 則已送出簡訊未設定單價，未納入費用合計。</span>
      <button type="button" class="mt-action" @click="emit('configure-pricing')">去設定單價</button>
    </div>

    <div class="sms-cost__section">
      <h4>按供應商明細（{{ RANGES.find((r) => r.key === data.range)?.label }}）</h4>
      <div class="mt-table-wrap sms-cost__wrap">
        <table class="mt-table sms-cost__table">
          <thead>
            <tr>
              <th>供應商</th>
              <th class="num">登入驗證碼</th>
              <th class="num">測試</th>
              <th class="num">失敗</th>
              <th class="num">目前單價</th>
              <th class="num">預估費用</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in data.byProvider" :key="row.key">
              <td class="mt-nowrap"><strong>{{ PROVIDER_LABEL[row.key] }}</strong></td>
              <td class="num">{{ row.otpSent }}</td>
              <td class="num">{{ row.testSent }}</td>
              <td class="num">{{ row.failed }}</td>
              <td class="num mt-nowrap">{{ unitPriceLabel(row) }}</td>
              <td class="num mt-nowrap"><strong>{{ rowCost(row) }}</strong></td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="sms-cost__section">
      <h4>按區碼明細（{{ RANGES.find((r) => r.key === data.range)?.label }}）</h4>
      <div class="mt-table-wrap sms-cost__wrap">
        <table class="mt-table sms-cost__table">
          <thead>
            <tr>
              <th>號碼區碼</th>
              <th class="num">登入驗證碼</th>
              <th class="num">測試</th>
              <th class="num">失敗</th>
              <th class="num">預估費用</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in data.byCountry" :key="row.countryCode">
              <td class="mt-nowrap"><strong>{{ COUNTRY_LABEL[row.countryCode] ?? row.countryCode }}</strong></td>
              <td class="num">{{ row.otpSent }}</td>
              <td class="num">{{ row.testSent }}</td>
              <td class="num">{{ row.failed }}</td>
              <td class="num mt-nowrap">
                <strong>{{ rowCost(row) }}</strong>
                <span v-if="row.unpricedSent" class="sms-cost__row-note">（{{ row.unpricedSent }} 則未設單價）</span>
              </td>
            </tr>
            <tr v-if="!data.byCountry.length">
              <td colspan="5" class="mt-empty"><span>此期間暫無發送紀錄</span></td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<style scoped>
.sms-cost {
  display: grid;
  gap: 14px;
}

.sms-cost__summary {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 12px;
}

.sms-cost__tile {
  display: grid;
  gap: 4px;
  padding: 14px 16px;
  border: 1px solid #e1e8f2;
  border-radius: 12px;
  background: #f8fafd;
  color: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.16s ease, background-color 0.16s ease, box-shadow 0.16s ease;
}

.sms-cost__tile:hover {
  border-color: #93baf0;
  background: #fff;
}

.sms-cost__tile.is-active {
  border-color: var(--color-primary);
  background: #f3f8ff;
  box-shadow: 0 0 0 1px rgba(23, 105, 224, 0.12);
}

.sms-cost__tile-label {
  color: #647892;
  font-size: 12px;
  font-weight: 600;
}

.sms-cost__tile strong {
  font-size: 20px;
  line-height: 1.3;
  font-variant-numeric: tabular-nums;
  word-break: break-word;
}

.sms-cost__tile small {
  color: #647892;
  font-size: 12px;
  line-height: 1.4;
}

.sms-cost__unpriced,
.sms-cost__row-note {
  color: #9a6500 !important;
  font-size: 12px;
  font-weight: 500;
}

.sms-cost__section {
  display: grid;
  gap: 8px;
}

.sms-cost__section h4 {
  margin: 0;
  font-size: 13px;
  color: #364b68;
}

.sms-cost__wrap {
  border: 1px solid #edf1f6;
  border-radius: 12px;
}

.sms-cost__table {
  min-width: 560px;
}

.sms-cost__table td.num,
.sms-cost__table th.num {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
</style>
