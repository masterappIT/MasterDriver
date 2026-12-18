<script setup lang="ts">
import { ref } from 'vue';
import { api } from '../api';
import AdminSelect from '../components/AdminSelect.vue';
import GuideLinksPanel from '../components/GuideLinksPanel.vue';
import { notify } from '../feedback';
import { dateTime, hkd, PLAN_NAME } from '../format';
import { useListQuery } from '../list-query';

type LeadStatus = 'NEW' | 'CONTACTED' | 'INTERESTED' | 'CONVERTED' | 'NOT_INTERESTED';

interface Lead {
  userId: string;
  name: string | null;
  phone: string;
  status: LeadStatus;
  note: string;
  leadUpdatedAt: string | null;
  stats: { orders: number; completed: number; drivers: number; activeDays: number; growth: number; toppedUp: number; plan: string | null };
  score: number;
  scoreParts: Record<string, number>;
}

const STATUS: Record<LeadStatus, string> = {
  NEW: '未跟進',
  CONTACTED: '已聯絡',
  INTERESTED: '有興趣',
  CONVERTED: '已轉為 Master Travel 客戶',
  NOT_INTERESTED: '暫無意向',
};
const STATUS_TONE: Record<LeadStatus, string> = {
  NEW: 'warning',
  CONTACTED: 'info',
  INTERESTED: 'confirmed',
  CONVERTED: 'completed',
  NOT_INTERESTED: '',
};
const PART: Record<string, string> = { orders: '單量', drivers: '司機數×3', activeDays: '活躍天數×2', growth: '成長×2', paying: '付費' };

const DAYS_OPTIONS = [
  { value: '14', label: '近 14 天' },
  { value: '30', label: '近 30 天' },
  { value: '90', label: '近 90 天' },
];
const STATUS_FILTER_OPTIONS = [
  { value: '', label: '全部跟進狀態' },
  ...Object.entries(STATUS).map(([value, label]) => ({ value, label })),
];
const STATUS_OPTIONS = Object.entries(STATUS).map(([value, label]) => ({ value, label }));

const leads = ref<Lead[] | null>(null);
const editing = ref<Lead | null>(null);
const draft = ref<{ status: LeadStatus; note: string }>({ status: 'NEW', note: '' });
const saving = ref(false);
const error = ref('');
const guidesOpen = ref(false);

const list = useListQuery({ days: '30', status: '' }, (query) => void load(query));
const { filters } = list;

async function load(query: { days: string; status: string } = filters) {
  error.value = '';
  try {
    const params = new URLSearchParams({ days: query.days, ...(query.status ? { status: query.status } : {}) });
    leads.value = (await api<{ items: Lead[] }>('GET', `/leads?${params}`)).items;
  } catch (e) {
    error.value = (e as Error).message;
  }
}

function openEdit(lead: Lead) {
  editing.value = lead;
  draft.value = { status: lead.status, note: lead.note };
}

async function save() {
  if (!editing.value || saving.value) return;
  saving.value = true;
  try {
    await api('PUT', `/leads/${editing.value.userId}`, draft.value);
    editing.value = null;
    notify('已更新跟進狀態');
    await load();
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    saving.value = false;
  }
}

const breakdown = (lead: Lead) =>
  Object.entries(lead.scoreParts)
    .filter(([, value]) => value > 0)
    .map(([key, value]) => `${PART[key] ?? key}：${value}`);
</script>

<template>
  <section class="mt-page">
    <div class="page-head">
      <div>
        <div class="page-head__title">
          <h1>潛在客戶</h1>
          <span v-if="leads" class="muted">共 {{ leads.length }} 位</span>
        </div>
        <p class="page-head__desc">按派單量、帶動的司機數、活躍天數、成長和付費情況排名，找出最可能需要 Master Travel 的車隊。</p>
      </div>
      <button type="button" class="button secondary" @click="guidesOpen = true">快捷教學連結</button>
    </div>

    <div class="mt-chips" role="group" aria-label="跟進狀態快篩">
      <button type="button" class="mt-chip" :class="{ 'is-active': !filters.status }" @click="list.apply({ status: '' })">全部</button>
      <button type="button" class="mt-chip" :class="{ 'is-active': filters.status === 'NEW' }" @click="list.apply({ status: 'NEW' })">未跟進</button>
      <button type="button" class="mt-chip" :class="{ 'is-active': filters.status === 'CONTACTED' }" @click="list.apply({ status: 'CONTACTED' })">已聯絡</button>
      <button type="button" class="mt-chip" :class="{ 'is-active': filters.status === 'INTERESTED' }" @click="list.apply({ status: 'INTERESTED' })">有興趣</button>
      <button type="button" class="mt-chip" :class="{ 'is-active': filters.status === 'CONVERTED' }" @click="list.apply({ status: 'CONVERTED' })">已轉客戶</button>
    </div>

    <div class="mt-panel">
      <div class="mt-toolbar">
        <div class="mt-filters">
          <AdminSelect v-model="filters.days" :options="DAYS_OPTIONS" aria-label="期間" @change="list.apply()" />
          <AdminSelect v-model="filters.status" :options="STATUS_FILTER_OPTIONS" aria-label="跟進狀態" @change="list.apply()" />
          <button v-if="list.filtered.value" type="button" class="mt-clear" @click="list.clear()">清除篩選</button>
        </div>
      </div>

      <div v-if="error" class="mt-summary">
        <span style="color: var(--color-danger-text)">{{ error }}</span>
        <button type="button" class="mt-action" @click="load()">重試</button>
      </div>

      <div class="mt-table-wrap">
        <table class="mt-table">
          <thead>
            <tr>
              <th>#</th>
              <th>出單者</th>
              <th>分數</th>
              <th class="num">單量／完成</th>
              <th class="num col-wide">司機數</th>
              <th class="num col-wide">活躍天數</th>
              <th class="num col-wide">成長</th>
              <th>付費</th>
              <th>跟進狀態</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(lead, index) in leads ?? []" :key="lead.userId">
              <td>{{ index + 1 }}</td>
              <td class="mt-nowrap">
                <RouterLink :to="`/users/${lead.userId}`"><strong>{{ lead.name ?? '未填姓名' }}</strong></RouterLink>
                <small class="mt-muted" style="display: block">{{ lead.phone }}</small>
              </td>
              <td>
                <strong>{{ lead.score }}</strong>
                <div class="leads__parts">
                  <span v-for="part in breakdown(lead)" :key="part" class="leads__part">{{ part }}</span>
                </div>
              </td>
              <td class="num">{{ lead.stats.orders }} / {{ lead.stats.completed }}</td>
              <td class="num col-wide">{{ lead.stats.drivers }}</td>
              <td class="num col-wide">{{ lead.stats.activeDays }}</td>
              <td class="num col-wide">{{ lead.stats.growth > 0 ? `+${lead.stats.growth}` : lead.stats.growth }}</td>
              <td class="mt-nowrap">
                {{ lead.stats.plan ? PLAN_NAME[lead.stats.plan] ?? lead.stats.plan : '' }}
                {{ lead.stats.toppedUp > 0 ? `充值 ${hkd(lead.stats.toppedUp)}` : '' }}
                <span v-if="!lead.stats.plan && lead.stats.toppedUp === 0" class="mt-muted">—</span>
              </td>
              <td style="min-width: 180px">
                <span class="mt-status" :class="STATUS_TONE[lead.status]">{{ STATUS[lead.status] }}</span>
                <small v-if="lead.note" class="mt-muted" style="display: block; margin-top: 4px">{{ lead.note }}</small>
                <small v-if="lead.leadUpdatedAt" class="mt-muted" style="display: block">{{ dateTime(lead.leadUpdatedAt) }}</small>
              </td>
              <td class="mt-actions">
                <button type="button" @click="openEdit(lead)">更新跟進</button>
              </td>
            </tr>
            <tr v-if="leads && leads.length === 0">
              <td colspan="10" class="mt-empty"><strong>這段期間沒有派單紀錄</strong></td>
            </tr>
            <tr v-if="!leads && !error">
              <td colspan="10" class="mt-empty"><span>載入中…</span></td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- 更新跟進彈窗 -->
    <div v-if="editing" class="mt-modal-backdrop" @click.self="!saving && (editing = null)" @keydown.esc="!saving && (editing = null)">
      <form class="mt-modal" role="dialog" aria-modal="true" aria-labelledby="lead-edit-title" @submit.prevent="save">
        <div class="mt-form-heading">
          <div>
            <h3 id="lead-edit-title">更新跟進狀態</h3>
            <p class="mt-muted">{{ editing.name ?? '未填姓名' }}（{{ editing.phone }}）</p>
          </div>
          <button type="button" class="mt-close" aria-label="關閉" :disabled="saving" @click="editing = null">×</button>
        </div>
        <label class="mt-field">
          跟進狀態
          <AdminSelect v-model="draft.status" :options="STATUS_OPTIONS" aria-label="跟進狀態" block />
        </label>
        <label class="mt-field">
          跟進備註
          <textarea v-model="draft.note" rows="4" maxlength="2000" placeholder="例如：已致電，對方表示下月初想睇演示" />
        </label>
        <div class="mt-form-actions">
          <button type="button" class="secondary" :disabled="saving" @click="editing = null">取消</button>
          <button type="submit" class="primary" :disabled="saving">{{ saving ? '儲存中…' : '儲存' }}</button>
        </div>
      </form>
    </div>

    <!-- 快捷教學連結彈窗 -->
    <div v-if="guidesOpen" class="mt-modal-backdrop" @click.self="guidesOpen = false" @keydown.esc="guidesOpen = false">
      <div class="mt-modal mt-modal--wide" role="dialog" aria-modal="true" aria-labelledby="lead-guides-title">
        <div class="mt-form-heading">
          <div>
            <h3 id="lead-guides-title">快捷教學連結</h3>
            <p class="mt-muted">跟進潛在客戶時，可直接複製連結傳送給對方參考。</p>
          </div>
          <button type="button" class="mt-close" aria-label="關閉" @click="guidesOpen = false">×</button>
        </div>
        <GuideLinksPanel />
      </div>
    </div>
  </section>
</template>

<style scoped>
.leads__parts {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 4px;
  max-width: 210px;
}

.leads__part {
  display: inline-block;
  padding: 1px 6px;
  border-radius: 5px;
  background: #f1f5fa;
  color: #526985;
  font-size: 11px;
  white-space: nowrap;
}
</style>
