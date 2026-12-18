<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '../api';
import AdminSelect from '../components/AdminSelect.vue';
import { ask, notify } from '../feedback';
import { dateTime, fromLocalInput, money, PLAN_NAME } from '../format';

type Tab = 'service-fee' | 'policies' | 'plans';
const TABS: { key: Tab; label: string }[] = [
  { key: 'service-fee', label: '平台服務費' },
  { key: 'policies', label: '全站免費期' },
  { key: 'plans', label: '方案額度' },
];

const route = useRoute();
const router = useRouter();
const tab = ref<Tab>(TABS.some((item) => item.key === route.query.tab) ? (route.query.tab as Tab) : 'service-fee');
watch(tab, (value) => void router.replace({ query: { ...route.query, tab: value } }));
watch(
  () => route.query.tab,
  (value) => {
    if (typeof value === 'string' && TABS.some((item) => item.key === value)) tab.value = value as Tab;
  },
);

// --------------------------------------------------------- Tab 1: 平台服務費
interface FeeStatus {
  enabled: boolean;
  fee: { amount: number; currency: string };
  updatedAt: string;
  updatedBy: string | null;
}
const feeStatus = ref<FeeStatus | null>(null);
const feeDraft = ref('');
const feeSaving = ref(false);
const feeDirty = computed(() => feeStatus.value !== null && Number(feeDraft.value) !== feeStatus.value.fee.amount);

async function saveFeeAmount() {
  feeSaving.value = true;
  try {
    feeStatus.value = await api<FeeStatus>('PUT', '/billing/service-fee', { fee: Number(feeDraft.value) });
    feeDraft.value = String(feeStatus.value.fee.amount);
    notify('服務費金額已更新');
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    feeSaving.value = false;
  }
}

async function toggleFee() {
  if (!feeStatus.value) return;
  const next = !feeStatus.value.enabled;
  if (next) {
    const ok = await ask({
      title: '開啟平台服務費',
      text: `開啟後，沒有免收資格的出單者每出一張單都會扣 ${money(feeStatus.value.fee)} 點數；點數不足就不能出單。確定開啟？`,
      confirm: '確定開啟',
      danger: true,
    });
    if (ok === null) return;
  }
  feeSaving.value = true;
  try {
    feeStatus.value = await api<FeeStatus>('PUT', '/billing/service-fee', { enabled: next });
    feeDraft.value = String(feeStatus.value.fee.amount);
    notify(next ? '已開啟平台服務費' : '已關閉平台服務費');
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    feeSaving.value = false;
  }
}

// --------------------------------------------------------- Tab 2 & 3: 免費期 & 方案矩陣
interface Feature {
  key: string;
  name: string;
  kind: 'SWITCH' | 'QUOTA';
}
interface Plan {
  key: string;
  name: string;
  isDefault: boolean;
  grants: Record<string, { enabled: boolean; quota: number | null }>;
}
interface Policy {
  id: string;
  name: string;
  planKey: string | null;
  featureKey: string | null;
  startsAt: string;
  endsAt: string | null;
  active: boolean;
  inEffect: boolean;
}
interface Catalogue {
  features: Feature[];
  plans: Plan[];
  policies: Policy[];
}

const catalogue = ref<Catalogue | null>(null);
const policyModalOpen = ref(false);
const policySaving = ref(false);
const policyForm = reactive({ kind: 'plan' as 'plan' | 'feature', name: '', planKey: 'company', featureKey: '', startsAt: '', endsAt: '' });

// 方案矩陣統一草稿狀態
const grantDraft = reactive<Record<string, { enabled: boolean; quotaText: string }>>({});
const grantSaving = ref(false);
const cellKey = (planKey: string, featureKey: string) => `${planKey}::${featureKey}`;
const grantOf = (plan: Plan, key: string) => plan.grants[key] ?? { enabled: false, quota: null };

function syncDraft() {
  if (!catalogue.value) return;
  for (const plan of catalogue.value.plans) {
    for (const feature of catalogue.value.features) {
      const current = grantOf(plan, feature.key);
      grantDraft[cellKey(plan.key, feature.key)] = {
        enabled: current.enabled,
        quotaText: current.quota === null ? '' : String(current.quota),
      };
    }
  }
}

function isCellDirty(plan: Plan, feature: Feature): boolean {
  const draft = grantDraft[cellKey(plan.key, feature.key)];
  if (!draft) return false;
  const orig = grantOf(plan, feature.key);
  const origQuotaText = orig.quota === null ? '' : String(orig.quota);
  if (draft.enabled !== orig.enabled) return true;
  if (feature.kind === 'QUOTA' && draft.quotaText.trim() !== origQuotaText) return true;
  return false;
}

const dirtyCells = computed(() => {
  if (!catalogue.value) return [];
  const list: { plan: Plan; feature: Feature }[] = [];
  for (const plan of catalogue.value.plans) {
    for (const feature of catalogue.value.features) {
      if (isCellDirty(plan, feature)) list.push({ plan, feature });
    }
  }
  return list;
});

async function saveAllGrants() {
  const items = dirtyCells.value;
  if (!items.length) return;
  grantSaving.value = true;
  try {
    let latest = catalogue.value;
    for (const { plan, feature } of items) {
      const draft = grantDraft[cellKey(plan.key, feature.key)];
      const quota = feature.kind === 'QUOTA' && draft.quotaText.trim() !== '' ? Number(draft.quotaText) : null;
      latest = await api<Catalogue>('PUT', `/billing/plans/${plan.key}/features/${feature.key}`, { enabled: draft.enabled, quota });
    }
    catalogue.value = latest;
    syncDraft();
    notify(`已儲存 ${items.length} 項方案額度變更`);
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    grantSaving.value = false;
  }
}

function openCreatePolicy() {
  Object.assign(policyForm, {
    kind: 'plan',
    name: '',
    planKey: catalogue.value?.plans.find((p) => p.key === 'company')?.key ?? catalogue.value?.plans[0]?.key ?? 'company',
    featureKey: catalogue.value?.features[0]?.key ?? '',
    startsAt: '',
    endsAt: '',
  });
  policyModalOpen.value = true;
}

async function createPolicy() {
  policySaving.value = true;
  try {
    catalogue.value = await api<Catalogue>('POST', '/billing/policies', {
      name: policyForm.name,
      ...(policyForm.kind === 'plan' ? { planKey: policyForm.planKey } : { featureKey: policyForm.featureKey }),
      startsAt: fromLocalInput(policyForm.startsAt),
      endsAt: fromLocalInput(policyForm.endsAt),
    });
    syncDraft();
    policyModalOpen.value = false;
    notify('已新增免費期');
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    policySaving.value = false;
  }
}

async function setPolicyActive(item: Policy, active: boolean) {
  if (!active) {
    const ok = await ask({
      title: '停止免費期',
      text: `確定停止「${item.name}」？停止後會立即按各自方案收費。`,
      confirm: '確定停止',
      danger: true,
    });
    if (ok === null) return;
  }
  try {
    catalogue.value = await api<Catalogue>('PATCH', `/billing/policies/${item.id}`, { active });
    syncDraft();
    notify(active ? '已重新啟用免費期' : '已停止免費期');
  } catch (e) {
    notify((e as Error).message, true);
  }
}

const POLICY_KIND_OPTIONS = [
  { value: 'plan', label: '全站享有方案' },
  { value: 'feature', label: '單一功能免費' },
];
const planOptions = computed(() => (catalogue.value?.plans ?? []).map((plan) => ({ value: plan.key, label: plan.name })));
const featureOptions = computed(() => (catalogue.value?.features ?? []).map((feature) => ({ value: feature.key, label: feature.name })));

const featureName = (key: string | null) => catalogue.value?.features.find((feature) => feature.key === key)?.name ?? key;
const target = (item: Policy) =>
  item.planKey ? `全站享有「${PLAN_NAME[item.planKey] ?? item.planKey}」方案` : `「${featureName(item.featureKey)}」免費`;

const loadError = ref('');
async function loadAll() {
  loadError.value = '';
  try {
    const [feeRes, catRes] = await Promise.all([
      api<FeeStatus>('GET', '/billing/service-fee'),
      api<Catalogue>('GET', '/billing'),
    ]);
    feeStatus.value = feeRes;
    feeDraft.value = String(feeRes.fee.amount);
    catalogue.value = catRes;
    syncDraft();
  } catch (e) {
    loadError.value = (e as Error).message;
  }
}

onMounted(loadAll);
</script>

<template>
  <section class="mt-page">
    <div class="page-head">
      <div>
        <h1>收費與方案</h1>
        <p class="page-head__desc">集中管理平台服務費開關、全站免費期與各方案的功能額度。</p>
      </div>
    </div>

    <div class="mt-tabs" role="tablist" aria-label="收費與方案分類">
      <button
        v-for="item in TABS"
        :key="item.key"
        type="button"
        role="tab"
        class="mt-tab"
        :class="{ 'is-active': tab === item.key }"
        :aria-selected="tab === item.key"
        @click="tab = item.key"
      >
        {{ item.label }}
        <span v-if="item.key === 'plans' && dirtyCells.length" class="mt-tab-badge">{{ dirtyCells.length }}</span>
      </button>
    </div>

    <div v-if="loadError" class="mt-banner is-danger">
      <span>{{ loadError }}</span>
      <button type="button" class="mt-action" @click="loadAll">重試</button>
    </div>

    <!-- Tab 1: 平台服務費 -->
    <template v-if="tab === 'service-fee' && feeStatus">
      <section class="mt-card">
        <div class="mt-card-head">
          <div>
            <h2>平台服務費</h2>
            <p>只向出單者收，接單司機永遠不收；取消訂單會全額退回點數。</p>
          </div>
          <span class="mt-status" :class="feeStatus.enabled ? 'completed' : ''">
            {{ feeStatus.enabled ? '開啟中' : '已關閉' }}
          </span>
        </div>

        <dl class="facts facts--numbers billing__facts">
          <div><dt>目前狀態</dt><dd>{{ feeStatus.enabled ? '收費中' : '關閉（免費）' }}</dd></div>
          <div><dt>每單服務費</dt><dd>{{ money(feeStatus.fee) }}</dd></div>
        </dl>

        <ul class="muted" style="margin: 0; padding-left: 18px">
          <li>只向出單者收，接單司機永遠不收。</li>
          <li>出單時從點數扣，單被取消會全額退回；點數不足就不能出單。</li>
          <li>團隊、公司方案與全站免費期期間免收。</li>
        </ul>

        <form class="mt-save-bar billing__fee-bar" @submit.prevent="saveFeeAmount">
          <div class="row billing__fee-controls">
            <label class="field billing__amount">
              每單金額（HK$）
              <input v-model="feeDraft" class="input" type="number" min="0" step="0.5" required />
            </label>
            <button class="button secondary" type="submit" :disabled="feeSaving || !feeDirty">更新金額</button>
          </div>
          <div class="mt-save-bar__actions">
            <button class="button" :class="{ danger: feeStatus.enabled }" type="button" :disabled="feeSaving" @click="toggleFee">
              {{ feeStatus.enabled ? '關閉服務費' : '開啟服務費' }}
            </button>
          </div>
        </form>
        <p class="hint" style="margin: 0">最後修改：{{ dateTime(feeStatus.updatedAt) }} {{ feeStatus.updatedBy ?? '' }}</p>
      </section>
    </template>

    <!-- Tab 2: 全站免費期 -->
    <template v-else-if="tab === 'policies' && catalogue">
      <div class="mt-banner is-info">
        <span>判斷順序：先看個別贈送，再看單一功能限時免費，最後在全站免費期、訂閱、預設方案三者中取最優惠者。</span>
      </div>
      <div class="mt-panel">
        <div class="mt-toolbar">
          <div>
            <h3>全站免費期與限時免費</h3>
            <p class="mt-muted">共 {{ catalogue.policies.length }} 項紀錄</p>
          </div>
          <button type="button" class="button" @click="openCreatePolicy">新增免費期</button>
        </div>
        <div class="mt-table-wrap">
          <table class="mt-table">
            <thead>
              <tr>
                <th>名稱</th>
                <th>內容</th>
                <th>開始</th>
                <th>結束</th>
                <th>狀態</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in catalogue.policies" :key="item.id">
                <td><strong>{{ item.name }}</strong></td>
                <td>{{ target(item) }}</td>
                <td class="mt-nowrap">{{ dateTime(item.startsAt) }}</td>
                <td class="mt-nowrap">{{ item.endsAt ? dateTime(item.endsAt) : '不限' }}</td>
                <td>
                  <span class="mt-status" :class="item.inEffect ? 'completed' : item.active ? 'warning' : ''">
                    {{ item.inEffect ? '生效中' : item.active ? '未到時間或已過期' : '已停止' }}
                  </span>
                </td>
                <td class="mt-actions">
                  <button v-if="item.active" type="button" class="is-danger" @click="setPolicyActive(item, false)">停止</button>
                  <button v-else type="button" class="is-restore" @click="setPolicyActive(item, true)">重新啟用</button>
                </td>
              </tr>
              <tr v-if="catalogue.policies.length === 0">
                <td colspan="6" class="mt-empty"><strong>目前沒有免費期設定</strong></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- 新增免費期彈窗 -->
      <div v-if="policyModalOpen" class="mt-modal-backdrop" @click.self="!policySaving && (policyModalOpen = false)" @keydown.esc="!policySaving && (policyModalOpen = false)">
        <form class="mt-modal" role="dialog" aria-modal="true" aria-labelledby="policy-modal-title" @submit.prevent="createPolicy">
          <div class="mt-form-heading">
            <div>
              <h3 id="policy-modal-title">新增免費期</h3>
              <p class="mt-muted">建立後於指定期間內自動套用。</p>
            </div>
            <button type="button" class="mt-close" aria-label="關閉" :disabled="policySaving" @click="policyModalOpen = false">×</button>
          </div>
          <label class="mt-field">名稱<input v-model="policyForm.name" placeholder="例如：新年推廣" required /></label>
          <div class="mt-grid-2">
            <label class="mt-field">
              類型
              <AdminSelect v-model="policyForm.kind" :options="POLICY_KIND_OPTIONS" aria-label="類型" block />
            </label>
            <label v-if="policyForm.kind === 'plan'" class="mt-field">
              方案
              <AdminSelect v-model="policyForm.planKey" :options="planOptions" aria-label="方案" block />
            </label>
            <label v-else class="mt-field">
              功能
              <AdminSelect v-model="policyForm.featureKey" :options="featureOptions" aria-label="功能" block />
            </label>
          </div>
          <div class="mt-grid-2">
            <label class="mt-field">
              開始（留空為現在，UTC+8）
              <input v-model="policyForm.startsAt" type="datetime-local" />
            </label>
            <label class="mt-field">
              結束（留空為不限，UTC+8）
              <input v-model="policyForm.endsAt" type="datetime-local" />
            </label>
          </div>
          <div class="mt-form-actions">
            <button type="button" class="secondary" :disabled="policySaving" @click="policyModalOpen = false">取消</button>
            <button type="submit" class="primary" :disabled="policySaving">{{ policySaving ? '建立中…' : '新增免費期' }}</button>
          </div>
        </form>
      </div>
    </template>

    <!-- Tab 3: 方案額度（統一草稿與單一儲存列） -->
    <template v-else-if="tab === 'plans' && catalogue">
      <div class="mt-panel">
        <div class="mt-toolbar">
          <div>
            <h3>方案內容與額度</h3>
            <p class="mt-muted">額度欄留空代表不限。修改後會高亮標記，可一次按下方「儲存變更」。</p>
          </div>
        </div>
        <div class="mt-table-wrap">
          <table class="mt-table">
            <thead>
              <tr>
                <th>功能</th>
                <th v-for="plan in catalogue.plans" :key="plan.key">{{ plan.name }}{{ plan.isDefault ? '（預設）' : '' }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="feature in catalogue.features" :key="feature.key">
                <td>
                  <strong>{{ feature.name }}</strong>
                  <small class="mt-muted" style="display: block">{{ feature.key }}</small>
                </td>
                <td
                  v-for="plan in catalogue.plans"
                  :key="plan.key"
                  :class="{ 'mt-cell-dirty': isCellDirty(plan, feature) }"
                >
                  <div v-if="grantDraft[cellKey(plan.key, feature.key)]" class="row billing__cell">
                    <label class="row" style="gap: 6px">
                      <input v-model="grantDraft[cellKey(plan.key, feature.key)].enabled" type="checkbox" />
                      可用
                    </label>
                    <input
                      v-if="feature.kind === 'QUOTA'"
                      v-model="grantDraft[cellKey(plan.key, feature.key)].quotaText"
                      class="input billing__quota"
                      type="number"
                      min="0"
                      placeholder="不限"
                      :disabled="!grantDraft[cellKey(plan.key, feature.key)].enabled"
                    />
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="mt-save-bar billing__save-bar">
          <span v-if="dirtyCells.length" class="mt-save-bar__dirty">有 {{ dirtyCells.length }} 項未儲存修改</span>
          <span v-else class="mt-save-bar__meta">所有方案額度已同步</span>
          <div class="mt-save-bar__actions">
            <button v-if="dirtyCells.length" type="button" class="button secondary" :disabled="grantSaving" @click="syncDraft">還原</button>
            <button type="button" class="button" :disabled="grantSaving || !dirtyCells.length" @click="saveAllGrants">
              {{ grantSaving ? '儲存中…' : `儲存變更${dirtyCells.length ? `（${dirtyCells.length}）` : ''}` }}
            </button>
          </div>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.billing__facts {
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
}

.billing__fee-bar {
  align-items: flex-end;
}

.billing__fee-controls {
  align-items: flex-end;
}

.billing__amount {
  width: 200px;
}

.billing__cell {
  gap: 10px;
  flex-wrap: nowrap;
}

.billing__quota {
  width: 88px;
}

.billing__save-bar {
  padding: 16px 24px;
}
</style>
