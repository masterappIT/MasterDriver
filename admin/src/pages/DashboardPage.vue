<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { api, can } from '../api';
import { dateTime, formatCostTotals, hkd, money, ORDER_STATUS } from '../format';
import type { SmsCostPeriod } from '../components/SmsCostCard.vue';

interface AppReleaseRadar {
  platform: string;
  enabled: boolean;
  latestVersionCode: number;
  latestVersionName: string;
  minVersionCode: number;
}

interface Dashboard {
  weekFrom: string;
  users: { total: number; newThisWeek: number };
  orders: { today: number; thisWeek: number; thisWeekByStatus: Record<string, number> };
  claimsThisWeek: number;
  activeDispatchersThisWeek: number;
  creditsOutstanding: number;
  serviceFee: { enabled: boolean; fee: { amount: number; currency: string } };
  developmentLoginEnabled: boolean;
  money: { unpaidCompleted: number; unsettledCompleted: number };
  bookings: { thisWeek: number; pending: number };
  smsCost?: { today: SmsCostPeriod; thisMonth: SmsCostPeriod };
  freePeriods: { name: string; endsAt: string | null }[];
  radar?: {
    appReviewLogin: { enabled: boolean; phone: string; expiresAt: string | null };
    announcement: { enabled: boolean; text: string };
    updateNotice: { enabled: boolean; version: number };
    appInterestEnabled: boolean;
    appReleases: AppReleaseRadar[];
    smsFailedToday: number;
    blockedPages: number;
    openDeals: number;
  };
}

const data = ref<Dashboard | null>(null);
const error = ref('');
const loading = ref(false);
const updatedAt = ref<Date | null>(null);

const hasAlerts = computed(() => {
  if (!data.value) return false;
  return Boolean(
    data.value.developmentLoginEnabled ||
      data.value.radar?.appReviewLogin.enabled ||
      (data.value.radar?.smsFailedToday ?? 0) > 0,
  );
});

function releaseSummary(item: AppReleaseRadar): string {
  if (!item.enabled) return '關閉';
  const base = `v${item.latestVersionName} (#${item.latestVersionCode})`;
  if (item.minVersionCode >= item.latestVersionCode) return `${base}・全部強制`;
  if (item.minVersionCode > 0) return `${base}・<${item.minVersionCode} 強制`;
  return `${base}・普通更新`;
}

const androidRelease = computed(() => data.value?.radar?.appReleases.find((r) => r.platform === 'ANDROID') ?? null);
const iosRelease = computed(() => data.value?.radar?.appReleases.find((r) => r.platform === 'IOS') ?? null);

async function load() {
  error.value = '';
  loading.value = true;
  try {
    data.value = await api<Dashboard>('GET', '/dashboard');
    updatedAt.value = new Date();
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<template>
  <section class="mt-page">
    <div class="page-head">
      <div>
        <h1>總覽</h1>
        <p class="page-head__desc">先看需要留意的風險與線上開關，再掌握今日訂單、用戶與收費狀況。</p>
      </div>
      <div class="row">
        <span v-if="updatedAt" class="hint">更新時間 {{ dateTime(updatedAt.toISOString()) }}</span>
        <button type="button" class="button secondary" :disabled="loading" @click="load">{{ loading ? '載入中…' : '重新整理' }}</button>
      </div>
    </div>

    <div v-if="error" class="mt-banner is-danger">
      <span>{{ error }}{{ data ? '，下方數字可能不是最新' : '' }}</span>
      <button type="button" class="mt-action" @click="load">重試</button>
    </div>

    <div v-if="loading && !data" class="mt-card"><span class="mt-muted">載入中…</span></div>

    <template v-if="data">
      <!-- 風險與待處理警示：依權限區分連結與純提示，避免營運角色點進唯讀頁 -->
      <section v-if="can.write() && hasAlerts" class="mt-card dashboard__alerts">
        <div class="mt-card-head">
          <h2>需要留意</h2>
        </div>
        <ul class="dashboard__alert-list">
          <li v-if="data.developmentLoginEnabled" class="is-danger">
            <strong>開發模式登入開啟中</strong>
            <span>所有號碼都可用指定碼登入，不發簡訊；正式上線期間應關閉。</span>
            <RouterLink v-if="can.superAdmin()" to="/settings/login?tab=testing">去關閉</RouterLink>
            <span v-else class="mt-readonly-tag">請聯絡超級管理員關閉</span>
          </li>
          <li v-if="data.radar?.appReviewLogin.enabled" class="is-warning">
            <strong>商店審核測試號碼開啟中</strong>
            <span>僅限單一號碼（{{ data.radar.appReviewLogin.phone || '未填' }}）免簡訊登入；審核完成後記得關閉。</span>
            <RouterLink v-if="can.superAdmin()" to="/settings/login?tab=testing">去管理</RouterLink>
            <span v-else class="mt-readonly-tag">僅超級管理員可改</span>
          </li>
          <li v-if="(data.radar?.smsFailedToday ?? 0) > 0" class="is-warning">
            <strong>今日簡訊有 {{ data.radar!.smsFailedToday }} 則發送失敗</strong>
            <span>請檢查發送紀錄與通道餘額或連線狀態。</span>
            <RouterLink to="/settings/login?tab=history">查看紀錄</RouterLink>
          </li>
        </ul>
      </section>

      <!-- 線上營運狀態雷達：一眼睇晒仲開緊乜嘢 -->
      <section v-if="can.write() && data.radar" class="mt-card">
        <div class="mt-card-head">
          <div>
            <h2>線上營運狀態</h2>
            <p>目前對司機與乘客生效中的通知、更新、收費與巡檢數目，點擊即可調整。</p>
          </div>
        </div>
        <div class="dashboard__radar">
          <RouterLink to="/outreach?tab=notices" class="dashboard__radar-item" :class="{ 'is-on': data.radar.announcement.enabled }">
            <span>頂部公告</span>
            <strong>{{ data.radar.announcement.enabled ? '顯示中' : '已關閉' }}</strong>
            <small>{{ data.radar.announcement.enabled ? (data.radar.announcement.text || '（無文字）') : '司機端頂部' }}</small>
          </RouterLink>
          <RouterLink to="/outreach?tab=notices" class="dashboard__radar-item" :class="{ 'is-on': data.radar.updateNotice.enabled }">
            <span>彈窗廣告</span>
            <strong>{{ data.radar.updateNotice.enabled ? '顯示中' : '已關閉' }}</strong>
            <small>{{ data.radar.updateNotice.version ? `版本 v${data.radar.updateNotice.version}` : '未上傳圖片' }}</small>
          </RouterLink>
          <RouterLink to="/outreach?tab=survey" class="dashboard__radar-item" :class="{ 'is-on': data.radar.appInterestEnabled }">
            <span>App 意向問卷</span>
            <strong>{{ data.radar.appInterestEnabled ? '詢問中' : '已關閉' }}</strong>
            <small>一次性調研</small>
          </RouterLink>
          <RouterLink to="/app-releases" class="dashboard__radar-item" :class="{ 'is-on': androidRelease?.enabled || iosRelease?.enabled }">
            <span>App 版本更新</span>
            <strong>{{ androidRelease?.enabled || iosRelease?.enabled ? '已開啟' : '已關閉' }}</strong>
            <small class="dashboard__radar-lines">
              <span>Android：{{ androidRelease ? releaseSummary(androidRelease) : '—' }}</span>
              <span>iOS：{{ iosRelease ? releaseSummary(iosRelease) : '—' }}</span>
            </small>
          </RouterLink>
          <RouterLink to="/users?status=PAGE_BLOCKED" class="dashboard__radar-item" :class="{ 'is-warn': data.radar.blockedPages > 0 }">
            <span>已下架名片頁</span>
            <strong>{{ data.radar.blockedPages }}</strong>
            <small>查看已下架名單</small>
          </RouterLink>
          <RouterLink to="/users?view=deals" class="dashboard__radar-item">
            <span>開放中特價車</span>
            <strong>{{ data.radar.openDeals }}</strong>
            <small>前往特價車巡檢</small>
          </RouterLink>
        </div>
      </section>

      <div class="dashboard__panels">
        <section class="mt-card">
          <div class="mt-card-head">
            <h2>訂單</h2>
            <RouterLink to="/orders">查看訂單</RouterLink>
          </div>
          <dl class="facts facts--numbers">
            <div><dt>今日出單</dt><dd>{{ data.orders.today }}</dd></div>
            <div><dt>近 7 天出單</dt><dd>{{ data.orders.thisWeek }}</dd></div>
          </dl>
          <dl class="facts dashboard__facts">
            <div><dt>近 7 天出單者</dt><dd>{{ data.activeDispatchersThisWeek }} 人</dd></div>
            <div><dt>近 7 天搶單嘗試</dt><dd>{{ data.claimsThisWeek }} 次</dd></div>
          </dl>
          <p class="dashboard__label">近 7 天出的單，現在的狀態（點選查看）</p>
          <ul class="dashboard__status">
            <li v-for="(label, status) in ORDER_STATUS" :key="status">
              <RouterLink :to="{ path: '/orders', query: { status, by: 'created', from: data.weekFrom } }">
                <span class="muted">{{ label }}</span>
                <strong>{{ data.orders.thisWeekByStatus[status] ?? 0 }}</strong>
              </RouterLink>
            </li>
          </ul>
        </section>

        <section class="mt-card">
          <div class="mt-card-head">
            <h2>用戶</h2>
            <RouterLink to="/users">查看用戶</RouterLink>
          </div>
          <dl class="facts facts--numbers">
            <div><dt>用戶總數</dt><dd>{{ data.users.total }}</dd></div>
            <div><dt>近 7 天新增</dt><dd>{{ data.users.newThisWeek }}</dd></div>
          </dl>
          <dl class="facts dashboard__facts">
            <div><dt>近 7 天名片頁預約</dt><dd>{{ data.bookings.thisWeek }} 個</dd></div>
            <div><dt>等司機回覆的預約</dt><dd>{{ data.bookings.pending }} 個</dd></div>
          </dl>
          <p class="hint">預約由司機自己回覆，平台不介入。</p>
        </section>

        <section v-if="can.write()" class="mt-card">
          <div class="mt-card-head">
            <h2>收費</h2>
            <RouterLink to="/billing">收費與方案</RouterLink>
          </div>
          <dl class="facts facts--numbers">
            <div>
              <dt>平台服務費（每單）</dt>
              <dd>{{ data.serviceFee.enabled ? money(data.serviceFee.fee) : '關閉' }}</dd>
            </div>
            <div><dt>用戶點數餘額合計</dt><dd>{{ hkd(data.creditsOutstanding) }}</dd></div>
          </dl>
          <dl class="facts dashboard__facts">
            <div class="facts__wide">
              <dt>全站免費期</dt>
              <dd v-if="data.freePeriods.length === 0" class="muted">沒有生效中的免費期</dd>
              <dd v-for="period in data.freePeriods" v-else :key="period.name">
                {{ period.name }}<span class="muted">（{{ period.endsAt ? `至 ${dateTime(period.endsAt)}` : '未設結束時間' }}）</span>
              </dd>
            </div>
          </dl>
        </section>
      </div>

      <section v-if="can.write() && data.smsCost" class="mt-card dashboard__marks dashboard__sms-cost">
        <div>
          <h2>本月簡訊成本</h2>
          <p class="hint">
            按各供應商設定單價估算：本月已送出 {{ data.smsCost.thisMonth.sent }} 則，失敗 {{ data.smsCost.thisMonth.failed }} 則<template v-if="data.smsCost.thisMonth.unpricedSent">（另有 {{ data.smsCost.thisMonth.unpricedSent }} 則未設單價）</template>。
            <RouterLink to="/settings/login?tab=history">查看費用明細 →</RouterLink>
          </p>
        </div>
        <RouterLink to="/settings/login?tab=history" class="dashboard__mark">
          <span>本月預估費用</span>
          <strong>{{ formatCostTotals(data.smsCost.thisMonth.totals, data.smsCost.thisMonth.sent ? '未設單價' : 'HK$0.00') }}</strong>
        </RouterLink>
        <RouterLink to="/settings/login?tab=history" class="dashboard__mark">
          <span>今日發送／費用</span>
          <strong>{{ data.smsCost.today.sent }} 則</strong>
          <small class="dashboard__mark-sub">{{ formatCostTotals(data.smsCost.today.totals, data.smsCost.today.sent ? '未設單價' : 'HK$0.00') }}</small>
        </RouterLink>
      </section>

      <section class="mt-card dashboard__marks">
        <div>
          <h2>出單者自己的記號</h2>
          <p class="hint">收款與結清由出單者自己標記，平台不經手車費、不核對，不需要後台處理；有糾紛時可從這裡查單。</p>
        </div>
        <RouterLink to="/orders?money=UNPAID" class="dashboard__mark">
          <span>已完成未收款</span>
          <strong>{{ data.money.unpaidCompleted }}</strong>
        </RouterLink>
        <RouterLink to="/orders?money=UNSETTLED" class="dashboard__mark">
          <span>已完成未結清</span>
          <strong>{{ data.money.unsettledCompleted }}</strong>
        </RouterLink>
      </section>
    </template>
  </section>
</template>

<style scoped>
.dashboard__alerts {
  border-color: #efd48a;
  background: #fffdf5;
}

.dashboard__alert-list {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.dashboard__alert-list li {
  display: grid;
  grid-template-columns: minmax(160px, auto) minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px 16px;
  padding: 10px 14px;
  border-radius: 10px;
  font-size: 13px;
}

.dashboard__alert-list li.is-danger {
  border-left: 4px solid #d74b4b;
  background: #fff1f1;
  color: #a52b2b;
}

.dashboard__alert-list li.is-warning {
  border-left: 4px solid #d99b00;
  background: #fff8e1;
  color: #8b6200;
}

.dashboard__alert-list a {
  font-weight: 700;
  white-space: nowrap;
}

.dashboard__radar {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 12px;
}

.dashboard__radar-item {
  display: grid;
  gap: 4px;
  padding: 13px 15px;
  border: 1px solid #e2eaf4;
  border-radius: 13px;
  background: #f8fafd;
  color: var(--color-text);
  text-decoration: none;
  transition: border-color 0.16s ease, background-color 0.16s ease, transform 0.16s ease, box-shadow 0.16s ease;
}

.dashboard__radar-item:hover {
  border-color: #93baf0;
  background: #fff;
  transform: translateY(-1px);
  box-shadow: 0 4px 12px rgba(23, 105, 224, 0.08);
  text-decoration: none;
}

.dashboard__radar-item.is-on {
  border-color: #b7d3f8;
  background: linear-gradient(180deg, #f3f8ff, #eaf2ff);
}

.dashboard__radar-item.is-warn {
  border-color: #f2c2c2;
  background: linear-gradient(180deg, #fff9f9, #fff1f1);
}

.dashboard__radar-item > span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--color-text-secondary);
  font-size: 12px;
  font-weight: 600;
}

.dashboard__radar-item > span::before {
  content: '';
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #b8c6d9;
  flex-shrink: 0;
}

.dashboard__radar-item.is-on > span::before {
  background: #1769e0;
  box-shadow: 0 0 0 3px rgba(23, 105, 224, 0.18);
}

.dashboard__radar-item.is-warn > span::before {
  background: #d74b4b;
  box-shadow: 0 0 0 3px rgba(215, 75, 75, 0.18);
}

.dashboard__radar-item strong {
  font-size: 16px;
  font-variant-numeric: tabular-nums;
}

.dashboard__radar-item.is-on strong {
  color: var(--color-primary);
}

.dashboard__radar-item.is-warn strong {
  color: var(--color-danger-text);
}

.dashboard__radar-item small {
  color: var(--color-text-muted);
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dashboard__radar-lines {
  display: grid;
  gap: 1px;
  white-space: normal !important;
}

.dashboard__radar-lines span {
  font-size: 11px;
  font-weight: 400;
  color: var(--color-text-muted);
}

.dashboard__panels {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
  gap: 18px;
}

.dashboard__panels .facts {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-md) var(--space-lg);
}

.dashboard__facts {
  padding-top: var(--space-md);
  border-top: 1px solid var(--color-divider);
}

.dashboard__label {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
}

.dashboard__status {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--space-sm);
  margin: 0;
  padding: 0;
  list-style: none;
}

.dashboard__status a,
.dashboard__mark {
  display: grid;
  gap: 2px;
  padding: 8px 10px;
  border: 1px solid transparent;
  border-radius: var(--radius-input);
  color: var(--color-text);
  background: var(--color-field);
  font-size: var(--font-caption);
}

.dashboard__status a:hover,
.dashboard__mark:hover {
  border-color: var(--color-primary);
  text-decoration: none;
}

.dashboard__status strong,
.dashboard__mark strong {
  font-size: 18px;
  font-variant-numeric: tabular-nums;
}

.dashboard__marks {
  display: grid;
  grid-template-columns: minmax(0, 1fr) repeat(2, 180px);
  align-items: center;
  gap: var(--space-lg);
}

.dashboard__marks h2 {
  margin-bottom: 4px;
}

.dashboard__marks .hint {
  margin: 0;
}

.dashboard__mark span {
  color: var(--color-text-secondary);
}

.dashboard__sms-cost .dashboard__mark strong {
  font-size: 16px;
  line-height: 1.3;
  word-break: break-word;
}

.dashboard__mark-sub {
  color: var(--color-text-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

@media (max-width: 700px) {
  .dashboard__alert-list li {
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
  }

  .dashboard__status,
  .dashboard__marks {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .dashboard__marks > div {
    grid-column: 1 / -1;
  }
}
</style>
