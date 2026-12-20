<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError, can, session } from '../api';
import { dateTime } from '../format';

type Tab = 'health' | 'traffic' | 'flow';
type Source = 'admin' | 'passenger' | 'driver' | 'backend' | 'service' | 'data';
type Client = 'WECHAT' | 'WHATSAPP' | 'IOS_APP' | 'ANDROID_APP' | 'BROWSER' | 'NONE';

interface LiveEvent {
  id: string;
  type: string;
  source: Source;
  status: string;
  timestamp: string;
  method?: string;
  path?: string;
  operation?: string;
  httpStatus?: number;
  durationMs?: number;
  region?: string;
  client?: Client;
  device?: string | null;
  version?: string | null;
  scene?: string | null;
}
interface PresenceBucket {
  count: number;
  regions: Record<string, number>;
}
interface LoadStatsRow {
  openings: number;
  cached: number;
  slow: number;
  stalled: number;
  failed: number;
  offline: number;
  avgBootMs: number | null;
  avgDataMs: number | null;
}
interface ClientLoadRow extends LoadStatsRow {
  client: Client;
}
interface AreaLoadRow extends LoadStatsRow {
  area: string;
}
interface RegionLoadRow extends LoadStatsRow {
  region: string;
  area: string;
}
interface PageLoadRow extends LoadStatsRow {
  page: string;
}
interface RegionMetricRow {
  region: string;
  area: string;
  count: number;
  errors: number;
  clientErrors: number;
  slow: number;
  averageMs: number | null;
}
interface Snapshot {
  type: 'snapshot';
  day: string;
  checkedAt: string;
  instances: number;
  write: { status: 'pending' | 'ok' | 'error'; at: string | null };
  presence: { activity: Record<string, PresenceBucket>; connections: Record<string, PresenceBucket>; windowMs: number };
  regions: { region: string; source: string; client: string; count: number }[];
  areas: { area: string; count: number; errors: number; clientErrors: number; slow: number; averageMs: number | null }[];
  regionMetrics?: RegionMetricRow[];
  clients: { client: Client; source: string; count: number }[];
  loads?: { byClient: ClientLoadRow[]; byArea: AreaLoadRow[]; byRegion?: RegionLoadRow[]; byPage?: PageLoadRow[] };
  business: { orders: number; claimsWon: number; claimsLost: number; confirmed: number; completed: number; cancelled: number; bookings: number; users: number };
  sms: { today: { provider: string; route: string; status: string; count: number }[]; lastSent: { provider: string; route: string; at: string | null }[] };
  abuse?: {
    rateLimitedTop: { ip: string; path: string; count: number; lastAt: string }[];
    spamBookings24h: { phone: string; ip: string | null; count: number; lastAt: string }[];
  };
  streams: { open: number; capacity: number; perInstance: number };
  services: { database: { ok: boolean; ms: number | null }; storage: { ok: boolean } };
}
interface Identity {
  userId: string;
  phone: string;
  name: string | null;
  client: Client;
  appVersion?: string | null;
  appBuild?: number | null;
  deviceLabel?: string | null;
  versionLabel?: string | null;
  scene?: string | null;
  region: string;
  connected: boolean;
  lastActivityAt: string | null;
}
interface Anomaly extends LiveEvent {
  key: string;
  severity: 'warning' | 'critical';
  reason: string;
  count: number;
}

const SOURCE_LABEL: Record<string, string> = {
  admin: '管理後台',
  passenger: '乘客頁',
  driver: '司機端',
  backend: 'API Gateway',
  service: '業務服務',
  data: '資料庫',
};
const CLIENT_LABEL: Record<Client, string> = {
  IOS_APP: 'iOS App',
  ANDROID_APP: 'Android App',
  WECHAT: '微信內',
  WHATSAPP: 'WhatsApp 內',
  BROWSER: '其他瀏覽器',
  NONE: '非瀏覽器',
};
const AREA_LABEL: Record<string, string> = {
  MAINLAND: '中國內地',
  HONG_KONG: '香港',
  MACAU: '澳門',
  OTHER: '其他地區',
  INTERNAL: '本機／內網',
  UNKNOWN: '未知地區',
};
const AREA_ORDER = ['MAINLAND', 'HONG_KONG', 'MACAU', 'OTHER', 'UNKNOWN', 'INTERNAL'];
const OPERATION_LABEL: Record<string, string> = {
  'order.create': '出單',
  'order.claim': '搶單',
  'order.confirm': '乘客確認',
  'order.complete': '完成行程',
  'order.cancel': '取消訂單',
  'booking.create': '名片頁預約',
  'sms.sms253': '簡訊 253',
  'sms.spug': '簡訊 Spug',
  'sms.accessyou': '簡訊 AccessYou',
};
const SMS_PROVIDER: Record<string, string> = { SMS253: '253 雲通訊', SPUG: 'Spug 推送助手', ACCESSYOU: 'AccessYou 易通訊' };
const SMS_ROUTE: Record<string, string> = { DOMESTIC: '國內（+86）', INTERNATIONAL: '國際（+852／+853）' };

const route = useRoute();
const router = useRouter();
const TABS: { key: Tab; label: string }[] = [
  { key: 'health', label: '健康與異常' },
  { key: 'traffic', label: '即時在線與流量' },
  { key: 'flow', label: '即時請求流' },
];
const tab = ref<Tab>(TABS.some((item) => item.key === route.query.tab) ? (route.query.tab as Tab) : 'health');
watch(tab, (value) => void router.replace({ query: { ...route.query, tab: value } }));
watch(
  () => route.query.tab,
  (value) => {
    if (typeof value === 'string' && TABS.some((item) => item.key === value)) tab.value = value as Tab;
  },
);

const MAX_EVENTS = 30;
const PAGE_SIZE = 10;

const events = ref<LiveEvent[]>([]);
const eventPage = ref(1);
const connected = ref(false);
const error = ref('');
const snapshot = ref<Snapshot | null>(null);
const snapshotFailedAt = ref('');
const clock = ref(Date.now());
const nodeStats = ref<Record<Source, number>>({ admin: 0, passenger: 0, driver: 0, backend: 0, service: 0, data: 0 });
const activeSource = ref<Source | ''>('');
const anomalies = ref<Anomaly[]>([]);

// ---- Mind map
const FLOW_PATHS: Record<Source, string> = {
  admin: 'M500 280 C350 245 220 150 115 100',
  passenger: 'M500 280 C360 300 225 295 105 285',
  driver: 'M500 280 C360 340 230 430 120 465',
  backend: 'M500 280 C650 245 780 150 890 100',
  service: 'M500 280 C650 300 790 295 900 285',
  data: 'M500 280 C650 340 780 430 885 465',
};
const molecules = ref<{ id: string; source: Source; error: boolean; path: string; born: number }[]>([]);
let moleculeTimer: ReturnType<typeof setTimeout> | undefined;
let activeTimer: ReturnType<typeof setTimeout> | undefined;

function lightUp(event: LiveEvent) {
  const source = event.source in FLOW_PATHS ? event.source : 'backend';
  nodeStats.value[source] += 1;
  activeSource.value = source;
  clearTimeout(activeTimer);
  activeTimer = setTimeout(() => (activeSource.value = ''), 900);
  molecules.value = [...molecules.value.slice(-17), { id: `${Date.now()}-${Math.random()}`, source, error: event.status === 'error', path: FLOW_PATHS[source], born: Date.now() }];
  clearTimeout(moleculeTimer);
  moleculeTimer = setTimeout(() => (molecules.value = molecules.value.filter((entry) => Date.now() - entry.born < 2600)), 2800);
}

const codeRain = Array.from({ length: 28 }, (_, index) => ({
  id: index,
  text: Array.from({ length: 18 + (index % 7) }, (_, character) => '0123456789ABCDEF'.charAt((index * 5 + character * 3) % 16)).join(''),
  left: `${(index * 3.71) % 100}%`,
  delay: `${-((index * 1.37) % 9).toFixed(2)}s`,
  duration: `${7 + (index % 6) * 1.1}s`,
}));

function detectAnomaly(event: LiveEvent) {
  if (event.type !== 'request:end' && event.type !== 'domain:end') return;
  const duration = Number(event.durationMs);
  const status = Number(event.httpStatus) || null;
  const failed = event.status === 'error';
  const severity: Anomaly['severity'] | '' = failed
    ? status && status >= 400 && status < 500 && status !== 408 && status !== 429
      ? 'warning'
      : 'critical'
    : duration > 2000
      ? 'critical'
      : duration >= 800
        ? 'warning'
        : '';
  if (!severity) return;
  const reason = failed
    ? status === 401
      ? '未授權請求'
      : status === 403
        ? '權限不足'
        : status === 408
          ? '請求逾時'
          : status === 429
            ? '請求受限'
            : status && status >= 400 && status < 500
              ? '用戶端請求失敗'
              : '請求失敗'
    : duration > 2000
      ? '請求延遲超過 2000 ms'
      : '請求延遲至少 800 ms';
  const key = `${event.method ?? event.type}|${event.path ?? event.operation}|${status ?? ''}|${reason}`;
  const existing = anomalies.value.find((entry) => entry.key === key);
  anomalies.value = [{ ...event, key, severity, reason, count: (existing?.count ?? 0) + 1 }, ...anomalies.value.filter((entry) => entry.key !== key)].slice(0, 12);
}

// ---- Stream
let controller: AbortController | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
let stopped = false;

function receive(item: Record<string, unknown>) {
  if (item.type === 'snapshot') {
    snapshot.value = item as unknown as Snapshot;
    snapshotFailedAt.value = '';
    return;
  }
  if (item.type === 'snapshot:error') {
    snapshotFailedAt.value = String(item.checkedAt);
    return;
  }
  if (item.type === 'stream:connected') return;
  const event = { ...(item as unknown as LiveEvent), id: `${Date.now()}-${Math.random()}` };
  lightUp(event);
  detectAnomaly(event);
  if (event.type === 'data:end') return;
  events.value = [event, ...events.value].slice(0, MAX_EVENTS);
}

async function connect() {
  if (stopped) return;
  clearTimeout(reconnectTimer);
  controller = new AbortController();
  const signal = controller.signal;
  let opened = false;
  let authFailed = false;
  try {
    const response = await fetch('/api/admin/observability/stream', { credentials: 'same-origin', headers: { 'x-md-admin': '1', accept: 'text/event-stream' }, signal });
    if (response.status === 401) {
      authFailed = true;
      stopped = true;
      session.admin = null;
      return;
    }
    if (response.status === 403) {
      authFailed = true;
      stopped = true;
      connected.value = false;
      error.value = '你的角色沒有這個權限';
      return;
    }
    if (!response.ok || !response.body) throw new Error(`stream ${response.status}`);
    opened = true;
    connected.value = true;
    error.value = '';
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let end: number;
      while ((end = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const data = block
          .split('\n')
          .filter((line) => line.startsWith('data: '))
          .map((line) => line.slice(6))
          .join('\n');
        if (!data) continue;
        try {
          receive(JSON.parse(data) as Record<string, unknown>);
        } catch {
          /* skip malformed packet */
        }
      }
    }
  } catch {
    if (signal.aborted) return;
  }
  if (stopped || authFailed) return;
  if (opened) void connect();
  else {
    connected.value = false;
    error.value = '即時串流暫時中斷，正在重試';
    reconnectTimer = setTimeout(() => void connect(), 3000);
  }
}

// ---- Presence identities (super admin)
const identities = ref<Identity[]>([]);
const identityError = ref('');
const identityLoading = ref(false);
let identityTimer: ReturnType<typeof setInterval> | undefined;

async function loadIdentities() {
  identityLoading.value = true;
  try {
    identities.value = (await api<{ users: Identity[] }>('GET', '/observability/presence-identities')).users;
    identityError.value = '';
  } catch (e) {
    if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
      clearInterval(identityTimer);
      identityTimer = undefined;
      if (e.status === 401) return;
    }
    identityError.value = '用戶明細暫時無法載入';
  } finally {
    identityLoading.value = false;
  }
}

const freshness = setInterval(() => (clock.value = Date.now()), 15_000);

onMounted(() => {
  void connect();
  if (can.superAdmin()) {
    void loadIdentities();
    identityTimer = setInterval(() => void loadIdentities(), 15_000);
  }
});
onBeforeUnmount(() => {
  stopped = true;
  controller?.abort();
  clearTimeout(reconnectTimer);
  clearTimeout(activeTimer);
  clearTimeout(moleculeTimer);
  clearInterval(identityTimer);
  clearInterval(freshness);
});

const pageCount = computed(() => Math.max(1, Math.ceil(events.value.length / PAGE_SIZE)));
const pagedEvents = computed(() => events.value.slice((eventPage.value - 1) * PAGE_SIZE, eventPage.value * PAGE_SIZE));
watch(pageCount, (count) => {
  if (eventPage.value > count) eventPage.value = count;
});

const snapshotState = computed(() => {
  if (snapshotFailedAt.value) return '讀取失敗';
  if (!snapshot.value) return '等待資料';
  return clock.value - Date.parse(snapshot.value.checkedAt) > 45_000 ? '資料逾時' : '讀取正常';
});

const regionStats = computed(() => {
  const counts = new Map<string, { region: string; count: number; sources: Set<string> }>();
  for (const row of snapshot.value?.regions ?? []) {
    const current = counts.get(row.region) ?? { region: row.region, count: 0, sources: new Set<string>() };
    current.count += row.count;
    current.sources.add(SOURCE_LABEL[row.source] ?? row.source);
    counts.set(row.region, current);
  }
  return [...counts.values()].map((item) => ({ ...item, sources: [...item.sources] })).sort((a, b) => b.count - a.count);
});

const areaRows = computed(() =>
  [...(snapshot.value?.areas ?? [])]
    .sort((a, b) => AREA_ORDER.indexOf(a.area) - AREA_ORDER.indexOf(b.area))
    .map((row) => ({ ...row, errorRate: row.count ? (row.errors / row.count) * 100 : 0 })),
);

const cacheRate = (row: LoadStatsRow) => (row.openings ? `${Math.round((row.cached / row.openings) * 100)}%` : '—');
const clientLoadRows = computed(() =>
  [...(snapshot.value?.loads?.byClient ?? [])].sort((a, b) => b.openings + b.stalled - (a.openings + a.stalled)),
);
const areaLoadRows = computed(() =>
  [...(snapshot.value?.loads?.byArea ?? [])].sort((a, b) => AREA_ORDER.indexOf(a.area) - AREA_ORDER.indexOf(b.area)),
);
const regionMetricRows = computed(() => {
  if (snapshot.value?.regionMetrics) {
    return [...snapshot.value.regionMetrics]
      .sort((a, b) => b.count - a.count)
      .map((row) => ({ ...row, errorRate: row.count ? (row.errors / row.count) * 100 : 0 }));
  }
  return areaRows.value.map((row) => ({ ...row, region: AREA_LABEL[row.area] ?? row.area }));
});
const regionLoadRows = computed(() => {
  if (snapshot.value?.loads?.byRegion) {
    return [...snapshot.value.loads.byRegion].sort((a, b) => b.openings + b.stalled - (a.openings + a.stalled));
  }
  return areaLoadRows.value.map((row) => ({ ...row, region: AREA_LABEL[row.area] ?? row.area }));
});

function pageSceneLabel(page: string): string {
  if (page === '/app') return '司機首頁';
  if (page === '/app/pool') return '接單池';
  if (page === '/app/orders' || page.startsWith('/app/orders/')) return '我的訂單／詳情';
  if (page === '/app/new') return '出單';
  if (page === '/app/me') return '我的';
  if (page === '/app/flights') return '查香港航班';
  if (page.startsWith('/app/notifications') || page === '/app/notification-settings') return '通知';
  if (page === '/app/profile') return '司機資料';
  if (page === '/app/profile-page') return '名片頁設定';
  if (page.startsWith('/app/bookings')) return '預約／報價';
  if (page.startsWith('/app/carpools')) return '拼車管理';
  if (page.startsWith('/app/deals')) return '特價車管理';
  if (page === '/app/passengers' || page === '/app/drivers' || page === '/app/payment-methods') return '通訊錄與收款';
  if (page === '/o' || page.startsWith('/o/')) return '搶單頁';
  if (page === '/c' || page.startsWith('/c/')) return '乘客確認頁';
  if (page === '/p' || page.startsWith('/p/')) return '名片公開頁';
  if (page === '/b' || page.startsWith('/b/')) return '乘客預約頁';
  if (page === '/r' || page.startsWith('/r/') || page === '/s' || page.startsWith('/s/')) return '乘客拼車頁';
  if (page === '/d' || page.startsWith('/d/')) return '特價車公開頁';
  if (page === '/login') return '登入頁';
  if (page === '/guide' || page.startsWith('/guide/')) return '使用教學';
  if (page === '/support') return '客服';
  if (page === '/') return '官網首頁';
  return '其他頁面';
}

const sceneLoadRows = computed(() => {
  const buckets = new Map<
    string,
    {
      scene: string;
      openings: number;
      cached: number;
      slow: number;
      stalled: number;
      failed: number;
      offline: number;
      bootWeighted: number;
      bootWeight: number;
      dataWeighted: number;
      dataWeight: number;
    }
  >();
  for (const row of snapshot.value?.loads?.byPage ?? []) {
    const scene = pageSceneLabel(row.page);
    const current = buckets.get(scene) ?? {
      scene,
      openings: 0,
      cached: 0,
      slow: 0,
      stalled: 0,
      failed: 0,
      offline: 0,
      bootWeighted: 0,
      bootWeight: 0,
      dataWeighted: 0,
      dataWeight: 0,
    };
    current.openings += row.openings;
    current.cached += row.cached;
    current.slow += row.slow;
    current.stalled += row.stalled;
    current.failed += row.failed;
    current.offline += row.offline;
    if (row.avgBootMs != null && row.openings > 0) {
      current.bootWeighted += row.avgBootMs * row.openings;
      current.bootWeight += row.openings;
    }
    if (row.avgDataMs != null && row.openings > 0) {
      current.dataWeighted += row.avgDataMs * row.openings;
      current.dataWeight += row.openings;
    }
    buckets.set(scene, current);
  }
  return [...buckets.values()]
    .map((item) => ({
      scene: item.scene,
      openings: item.openings,
      cached: item.cached,
      slow: item.slow,
      stalled: item.stalled,
      failed: item.failed,
      offline: item.offline,
      avgBootMs: item.bootWeight ? Math.round(item.bootWeighted / item.bootWeight) : null,
      avgDataMs: item.dataWeight ? Math.round(item.dataWeighted / item.dataWeight) : null,
    }))
    .sort((a, b) => b.openings + b.stalled - (a.openings + a.stalled));
});

function clientDisplay(client: Client, versionLabel?: string | null, appVersion?: string | null, appBuild?: number | null): string {
  if (client === 'IOS_APP' || client === 'ANDROID_APP') {
    const ver = versionLabel ?? (appVersion ? `v${appVersion}${appBuild ? ` (${appBuild})` : ''}` : null);
    return [CLIENT_LABEL[client] ?? client, ver].filter(Boolean).join(' ');
  }
  return versionLabel ?? CLIENT_LABEL[client] ?? client;
}

function eventMeta(event: LiveEvent): string {
  return [
    event.scene,
    event.client ? clientDisplay(event.client, event.version) : null,
    event.device,
    event.region,
  ]
    .filter(Boolean)
    .join(' · ');
}

const clientRows = computed(() => {
  const rows = (Object.keys(CLIENT_LABEL) as Client[]).map((client) => {
    const of = (source: string) => snapshot.value?.clients.filter((row) => row.client === client && row.source === source).reduce((sum, row) => sum + row.count, 0) ?? 0;
    return { client, driver: of('driver'), passenger: of('passenger') };
  });
  const total = (key: 'driver' | 'passenger') => rows.reduce((sum, row) => sum + row[key], 0);
  return rows.map((row) => ({
    ...row,
    driverShare: total('driver') ? Math.round((row.driver / total('driver')) * 100) : 0,
    passengerShare: total('passenger') ? Math.round((row.passenger / total('passenger')) * 100) : 0,
  }));
});

const PRESENCE_GROUPS = [
  { key: 'driver:IOS_APP', label: '司機端 iOS App' },
  { key: 'driver:ANDROID_APP', label: '司機端 Android App' },
  { key: 'driver:WECHAT', label: '司機端 微信內' },
  { key: 'driver:WHATSAPP', label: '司機端 WhatsApp 內' },
  { key: 'driver:BROWSER', label: '司機端 其他瀏覽器' },
  { key: 'passenger:WECHAT', label: '乘客頁 微信內' },
  { key: 'passenger:WHATSAPP', label: '乘客頁 WhatsApp 內' },
  { key: 'passenger:BROWSER', label: '乘客頁 其他瀏覽器' },
];
const presenceGroups = computed(() =>
  PRESENCE_GROUPS.map((group) => ({
    ...group,
    passengerPage: group.key.startsWith('passenger'),
    activity: snapshot.value?.presence.activity[group.key] ?? { count: 0, regions: {} },
    connections: snapshot.value?.presence.connections[group.key] ?? { count: 0, regions: {} },
  })),
);

const streamLoad = computed(() => {
  const streams = snapshot.value?.streams;
  if (!streams || !streams.capacity) return { percent: 0, level: 'ok' as const };
  const percent = Math.round((streams.open / streams.capacity) * 100);
  return { percent, level: percent >= 85 ? ('critical' as const) : percent >= 70 ? ('warning' as const) : ('ok' as const) };
});

const smsRows = computed(() => {
  const keyOf = (row: { provider: string; route: string }) => `${row.provider}|${row.route}`;
  const rows = new Map<string, { provider: string; route: string; sent: number; failed: number; lastSent: string | null }>();
  for (const row of snapshot.value?.sms.today ?? []) {
    const current = rows.get(keyOf(row)) ?? { provider: row.provider, route: row.route, sent: 0, failed: 0, lastSent: null };
    if (row.status === 'sent') current.sent += row.count;
    else current.failed += row.count;
    rows.set(keyOf(row), current);
  }
  for (const row of snapshot.value?.sms.lastSent ?? []) {
    const current = rows.get(keyOf(row)) ?? { provider: row.provider, route: row.route, sent: 0, failed: 0, lastSent: null };
    current.lastSent = row.at;
    rows.set(keyOf(row), current);
  }
  return [...rows.values()];
});

const time = (iso: string) => new Date(iso).toLocaleTimeString();
const eventName = (event: LiveEvent) => event.method ?? (event.operation ? (OPERATION_LABEL[event.operation] ?? event.operation) : event.type);
const eventState = (event: LiveEvent) =>
  `${event.httpStatus ? `HTTP ${event.httpStatus} · ` : ''}${event.status === 'lost' ? '慢了一步' : event.status === 'error' ? '失敗' : '成功'}`;
</script>

<template>
  <section class="mt-page">
    <div class="page-head">
      <div>
        <h1>系統監控</h1>
        <p class="page-head__desc">預設先看異常與外部服務健康狀態；需要即時觀察流量或請求流動再切換分頁。</p>
      </div>
      <div class="obs-live">
        <span class="obs-live__dot" :class="{ 'is-on': connected }"></span>
        <span>{{ connected ? 'LIVE' : '重連中' }}</span>
      </div>
    </div>

    <div v-if="error" class="mt-banner is-warning">{{ error }}</div>

    <div class="mt-tabs" role="tablist" aria-label="系統監控分頁">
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
        <span v-if="item.key === 'health' && anomalies.length" class="mt-tab-badge">{{ anomalies.length }}</span>
      </button>
    </div>

    <!-- Tab 1: 健康與異常（預設亮色控制台，異常置頂） -->
    <template v-if="tab === 'health'">
      <section class="mt-card">
        <div class="mt-card-head">
          <div>
            <h2>警告與異常</h2>
            <p>本頁連線期間偵測到的失敗或慢請求（800 ms 以上為警告，2000 ms 以上為嚴重）。</p>
          </div>
          <div class="row">
            <span class="mt-muted">{{ anomalies.length }} 類（最多顯示 12 類）</span>
            <button v-if="anomalies.length" type="button" class="mt-action" @click="anomalies = []">清除畫面紀錄</button>
          </div>
        </div>
        <p v-if="!anomalies.length" class="mt-muted">目前沒有偵測到警告或異常。</p>
        <div v-else class="obs-anomalies">
          <div v-for="anomaly in anomalies" :key="anomaly.key" class="obs-anomaly" :class="`is-${anomaly.severity}`">
            <span class="mt-status" :class="anomaly.severity === 'critical' ? 'danger' : 'warning'">
              {{ anomaly.severity === 'critical' ? '嚴重' : '警告' }}
            </span>
            <div>
              <strong>{{ anomaly.reason }} · {{ anomaly.count }} 次<span v-if="anomaly.httpStatus"> · HTTP {{ anomaly.httpStatus }}</span></strong>
              <small class="mt-muted" style="display: block">
                {{ eventName(anomaly) }} · {{ anomaly.path ?? anomaly.operation ?? 'system' }}<template v-if="eventMeta(anomaly)"> · {{ eventMeta(anomaly) }}</template>
              </small>
            </div>
            <time class="mt-muted mt-nowrap">最近 {{ time(anomaly.timestamp) }}</time>
          </div>
        </div>
      </section>

      <div class="mt-stats">
        <article class="mt-stat">
          <span>資料庫</span>
          <strong :style="snapshot?.services.database.ok === false ? 'color: var(--color-danger-text)' : ''">
            {{ !snapshot ? '—' : snapshot.services.database.ok ? `${snapshot.services.database.ms} ms` : '連不上' }}
          </strong>
          <small>從伺服器查詢一次的時間</small>
        </article>
        <article class="mt-stat">
          <span>檔案儲存</span>
          <strong :style="snapshot?.services.storage.ok === false ? 'color: var(--color-danger-text)' : ''">
            {{ !snapshot ? '—' : snapshot.services.storage.ok ? '可用' : '未設定' }}
          </strong>
          <small>名片頁照片與媒體檔案</small>
        </article>
        <article class="mt-stat">
          <span>API 伺服器</span>
          <strong>{{ snapshot?.instances ?? '—' }} 台</strong>
          <small>最近 45 秒有回報</small>
        </article>
        <article class="mt-stat">
          <span>通知即時連線</span>
          <strong :style="streamLoad.level === 'critical' ? 'color: var(--color-danger-text)' : streamLoad.level === 'warning' ? 'color: var(--color-warning-text)' : ''">
            {{ snapshot?.streams.open ?? '—' }} / {{ snapshot?.streams.capacity ?? '—' }}
          </strong>
          <small>負載 {{ streamLoad.percent }}%（HostKVM 伺服器）</small>
        </article>
      </div>

      <section class="mt-card">
        <div class="mt-card-head">
          <div>
            <h2>今日簡訊通道狀態</h2>
            <p>如果失敗多於成功，請立即前往「簡訊與登入」檢查餘額與通道連線。</p>
          </div>
          <RouterLink to="/settings/login?tab=history">前往簡訊與登入</RouterLink>
        </div>
        <div class="mt-table-wrap">
          <table class="mt-table">
            <thead>
              <tr><th>簡訊通道</th><th>帳號</th><th class="num">今日送出</th><th class="num">今日失敗</th><th>最近一次送出</th></tr>
            </thead>
            <tbody>
              <tr v-for="row in smsRows" :key="`${row.provider}-${row.route}`">
                <td>{{ SMS_PROVIDER[row.provider] ?? row.provider }}</td>
                <td>{{ SMS_ROUTE[row.route] ?? row.route }}</td>
                <td class="num">{{ row.sent }}</td>
                <td class="num" :style="row.failed > 0 ? 'color: var(--color-danger-text); font-weight: 700' : ''">{{ row.failed }}</td>
                <td class="mt-nowrap">{{ row.lastSent ? dateTime(row.lastSent) : '—' }}</td>
              </tr>
              <tr v-if="!smsRows.length">
                <td colspan="5" class="mt-empty"><span>今天還沒有發過簡訊</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="mt-card">
        <div class="mt-card-head">
          <div>
            <h2>近 1 小時觸發 429 排行</h2>
            <p>僅保留單一 API 實例近 1 小時的記憶體紀錄，協助快速識別異常 IP 與高頻路徑。</p>
          </div>
        </div>
        <div class="mt-table-wrap">
          <table class="mt-table">
            <thead>
              <tr><th>IP</th><th>路徑</th><th class="num">次數</th><th>最後觸發時間</th></tr>
            </thead>
            <tbody>
              <tr v-for="row in snapshot?.abuse?.rateLimitedTop ?? []" :key="`${row.ip}-${row.path}`">
                <td class="mt-nowrap">{{ row.ip }}</td>
                <td><code>{{ row.path }}</code></td>
                <td class="num">{{ row.count }}</td>
                <td class="mt-nowrap">{{ dateTime(row.lastAt) }}</td>
              </tr>
              <tr v-if="!(snapshot?.abuse?.rateLimitedTop?.length)">
                <td colspan="4" class="mt-empty"><span>近 1 小時沒有觸發 429 限流</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="mt-card">
        <div class="mt-card-head">
          <div>
            <h2>近 24 小時被標記垃圾單排行</h2>
            <p>司機在「等我報價」中手動標記為垃圾單的名片頁預約。</p>
          </div>
        </div>
        <div class="mt-table-wrap">
          <table class="mt-table">
            <thead>
              <tr><th>乘客電話</th><th>IP</th><th class="num">次數</th><th>最後標記時間</th></tr>
            </thead>
            <tbody>
              <tr v-for="row in snapshot?.abuse?.spamBookings24h ?? []" :key="`${row.phone}-${row.ip ?? ''}`">
                <td class="mt-nowrap">{{ row.phone }}</td>
                <td class="mt-nowrap">{{ row.ip ?? '—' }}</td>
                <td class="num">{{ row.count }}</td>
                <td class="mt-nowrap">{{ dateTime(row.lastAt) }}</td>
              </tr>
              <tr v-if="!(snapshot?.abuse?.spamBookings24h?.length)">
                <td colspan="4" class="mt-empty"><span>近 24 小時沒有被標記的垃圾單</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="mt-card">
        <div class="mt-card-head">
          <div>
            <h2>國家／地區速度與錯誤</h2>
            <p>伺服器處理時間（不含手機到伺服器的網路時間）；錯誤指 500 以上伺服器出錯。</p>
          </div>
          <span class="mt-muted">資料狀態：{{ snapshotState }}</span>
        </div>
        <div class="mt-table-wrap">
          <table class="mt-table">
            <thead>
              <tr><th>國家／地區</th><th class="num">請求</th><th class="num">平均處理</th><th class="num">慢（≥800 ms）</th><th class="num">錯誤</th><th class="num">錯誤率</th><th class="num">用戶端錯誤</th></tr>
            </thead>
            <tbody>
              <tr v-for="row in regionMetricRows" :key="`${row.area}-${row.region}`" :class="{ 'obs-row-critical': row.errorRate >= 1 }">
                <td>{{ row.region }}</td>
                <td class="num">{{ row.count }}</td>
                <td class="num">{{ row.averageMs == null ? '—' : `${row.averageMs} ms` }}</td>
                <td class="num">{{ row.slow }}</td>
                <td class="num" :style="row.errors > 0 ? 'color: var(--color-danger-text); font-weight: 700' : ''">{{ row.errors }}</td>
                <td class="num">{{ row.errorRate.toFixed(1) }}%</td>
                <td class="num">{{ row.clientErrors }}</td>
              </tr>
              <tr v-if="!regionMetricRows.length">
                <td colspan="7" class="mt-empty"><span>今天還沒有請求</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section class="mt-card">
        <div class="mt-card-head">
          <div>
            <h2>端到端載入體驗（手機實測）</h2>
            <p>從手機打開頁面到畫面與首屏資料真正出現的真實耗時（含快取秒開率、10 秒卡頓與過關離線兜底）。</p>
          </div>
          <span class="mt-muted">今日 UTC+8（保留 30 天）</span>
        </div>
        <div class="mt-grid-2">
          <div class="mt-table-wrap">
            <table class="mt-table">
              <thead>
                <tr><th>打開方式</th><th class="num">打開</th><th class="num">快取秒開</th><th class="num">外殼均時</th><th class="num">首屏資料</th><th class="num">慢（≥1.5s）</th><th class="num">卡頓</th><th class="num">離線／失敗</th></tr>
              </thead>
              <tbody>
                <tr v-for="row in clientLoadRows" :key="row.client" :class="{ 'obs-row-critical': row.stalled > 0 }">
                  <td>{{ CLIENT_LABEL[row.client] ?? row.client }}</td>
                  <td class="num">{{ row.openings }}</td>
                  <td class="num">{{ cacheRate(row) }}</td>
                  <td class="num">{{ row.avgBootMs == null ? '—' : `${row.avgBootMs} ms` }}</td>
                  <td class="num">{{ row.avgDataMs == null ? '—' : `${row.avgDataMs} ms` }}</td>
                  <td class="num">{{ row.slow }}</td>
                  <td class="num" :style="row.stalled > 0 ? 'color: var(--color-danger-text); font-weight: 700' : ''">{{ row.stalled }}</td>
                  <td class="num">{{ row.offline }} / {{ row.failed }}</td>
                </tr>
                <tr v-if="!clientLoadRows.length">
                  <td colspan="8" class="mt-empty"><span>今天還沒有手機端載入紀錄</span></td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="mt-table-wrap">
            <table class="mt-table">
              <thead>
                <tr><th>國家／地區</th><th class="num">打開</th><th class="num">快取秒開</th><th class="num">外殼均時</th><th class="num">首屏資料</th><th class="num">慢（≥1.5s）</th><th class="num">卡頓</th><th class="num">離線／失敗</th></tr>
              </thead>
              <tbody>
                <tr v-for="row in regionLoadRows" :key="`${row.area}-${row.region}`" :class="{ 'obs-row-critical': row.stalled > 0 }">
                  <td>{{ row.region }}</td>
                  <td class="num">{{ row.openings }}</td>
                  <td class="num">{{ cacheRate(row) }}</td>
                  <td class="num">{{ row.avgBootMs == null ? '—' : `${row.avgBootMs} ms` }}</td>
                  <td class="num">{{ row.avgDataMs == null ? '—' : `${row.avgDataMs} ms` }}</td>
                  <td class="num">{{ row.slow }}</td>
                  <td class="num" :style="row.stalled > 0 ? 'color: var(--color-danger-text); font-weight: 700' : ''">{{ row.stalled }}</td>
                  <td class="num">{{ row.offline }} / {{ row.failed }}</td>
                </tr>
                <tr v-if="!regionLoadRows.length">
                  <td colspan="8" class="mt-empty"><span>今天還沒有地區載入紀錄</span></td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </template>

    <!-- Tab 2: 即時在線與流量（亮色控制台） -->
    <template v-else-if="tab === 'traffic'">
      <section class="mt-card">
        <div class="mt-card-head">
          <h2>今日業務快照</h2>
          <span class="mt-muted">{{ snapshot ? `UTC+8 ${snapshot.day} 全站` : '等待資料' }}</span>
        </div>
        <div class="obs-business-grid">
          <div class="obs-biz-item"><strong>{{ snapshot?.business.orders ?? '—' }}</strong><small>出單</small></div>
          <div class="obs-biz-item"><strong>{{ snapshot?.business.claimsWon ?? '—' }}</strong><small>搶到</small></div>
          <div class="obs-biz-item"><strong>{{ snapshot?.business.claimsLost ?? '—' }}</strong><small>慢了一步</small></div>
          <div class="obs-biz-item"><strong>{{ snapshot?.business.confirmed ?? '—' }}</strong><small>乘客確認</small></div>
          <div class="obs-biz-item"><strong>{{ snapshot?.business.completed ?? '—' }}</strong><small>完成</small></div>
          <div class="obs-biz-item"><strong>{{ snapshot?.business.cancelled ?? '—' }}</strong><small>取消</small></div>
          <div class="obs-biz-item"><strong>{{ snapshot?.business.bookings ?? '—' }}</strong><small>名片頁預約</small></div>
          <div class="obs-biz-item"><strong>{{ snapshot?.business.users ?? '—' }}</strong><small>新用戶</small></div>
        </div>
      </section>

      <section class="mt-card">
        <div class="mt-card-head">
          <div>
            <h2>即時在線用戶</h2>
            <p>近 5 分鐘活動與目前保持通知連線的司機（IP Geolocation by DB-IP）。</p>
          </div>
        </div>
        <div class="obs-presence-grid">
          <article v-for="item in presenceGroups" :key="item.key" class="obs-presence-card">
            <strong>{{ item.label }}</strong>
            <div class="obs-presence-nums">
              <div><b>{{ item.activity.count }}</b><small>近 5 分鐘活動</small></div>
              <div><b>{{ item.passengerPage ? '—' : item.connections.count }}</b><small>{{ item.passengerPage ? '不保持連線' : '目前連線' }}</small></div>
            </div>
          </article>
        </div>

        <template v-if="can.superAdmin()">
          <h3 style="margin: 8px 0 0; font-size: 15px">司機訪問明細（僅超級管理員）</h3>
          <p v-if="identityError" class="hint" style="color: var(--color-danger-text); margin: 0">{{ identityError }}</p>
          <p v-else-if="identityLoading && !identities.length" class="mt-muted">載入中…</p>
          <div class="mt-table-wrap">
            <table class="mt-table">
              <thead>
                <tr><th>司機</th><th>登入號碼</th><th>使用端與版本</th><th>使用裝置</th><th>目前場景</th><th>訪問地區</th><th>狀態</th><th>最近活動</th></tr>
              </thead>
              <tbody>
                <tr v-if="!identities.length"><td colspan="8" class="mt-empty"><span>目前沒有活動或連線的司機</span></td></tr>
                <tr v-for="user in identities" :key="user.userId">
                  <td><RouterLink :to="`/users/${user.userId}`">{{ user.name ?? '未填資料' }}</RouterLink></td>
                  <td class="mt-nowrap">{{ user.phone }}</td>
                  <td class="mt-nowrap">{{ clientDisplay(user.client, user.versionLabel, user.appVersion, user.appBuild) }}</td>
                  <td class="mt-nowrap">{{ user.deviceLabel || '—' }}</td>
                  <td class="mt-nowrap">{{ user.scene || '—' }}</td>
                  <td>{{ user.region || '未知地區' }}</td>
                  <td><span class="mt-status" :class="user.connected ? 'completed' : 'info'">{{ user.connected ? '連線中' : '近 5 分鐘活動' }}</span></td>
                  <td class="mt-nowrap">{{ user.lastActivityAt ? time(user.lastActivityAt) : '—' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
      </section>

      <div class="mt-grid-2">
        <section class="mt-card">
          <h2>用甚麼打開（今日）</h2>
          <div class="obs-clients">
            <article v-for="row in clientRows" :key="row.client" class="obs-client-row">
              <strong>{{ CLIENT_LABEL[row.client] }}</strong>
              <div class="obs-client-bars">
                <div class="obs-client-line">
                  <span class="mt-muted">司機端</span>
                  <div class="obs-bar"><span :style="{ width: `${row.driverShare}%` }"></span></div>
                  <b>{{ row.driver }}（{{ row.driverShare }}%）</b>
                </div>
                <div class="obs-client-line">
                  <span class="mt-muted">乘客頁</span>
                  <div class="obs-bar is-passenger"><span :style="{ width: `${row.passengerShare}%` }"></span></div>
                  <b>{{ row.passenger }}（{{ row.passengerShare }}%）</b>
                </div>
              </div>
            </article>
          </div>
        </section>

        <section class="mt-card">
          <div class="mt-card-head">
            <h2>地區訪問（今日）</h2>
            <span class="mt-muted">{{ regionStats.length }} 個地區</span>
          </div>
          <p v-if="!regionStats.length" class="mt-muted">{{ snapshotFailedAt ? '地區資料讀取失敗' : '等待地區訪問事件' }}</p>
          <div v-else class="obs-regions">
            <div v-for="item in regionStats" :key="item.region" class="obs-region-row">
              <div><strong>{{ item.region }}</strong><small class="mt-muted" style="display: block">{{ item.sources.join(' · ') }}</small></div>
              <strong>{{ item.count }}</strong>
            </div>
          </div>
        </section>
      </div>

      <section class="mt-card">
        <div class="mt-card-head">
          <div>
            <h2>使用場景分佈（今日）</h2>
            <p>依手機端實測回報的使用頁面彙整各功能場景的開啟次數與載入速度。</p>
          </div>
          <span class="mt-muted">{{ sceneLoadRows.length }} 個場景</span>
        </div>
        <div class="mt-table-wrap">
          <table class="mt-table">
            <thead>
              <tr><th>使用場景</th><th class="num">打開</th><th class="num">快取秒開</th><th class="num">外殼均時</th><th class="num">首屏資料</th><th class="num">慢（≥1.5s）</th><th class="num">卡頓</th><th class="num">離線／失敗</th></tr>
            </thead>
            <tbody>
              <tr v-for="row in sceneLoadRows" :key="row.scene" :class="{ 'obs-row-critical': row.stalled > 0 }">
                <td><strong>{{ row.scene }}</strong></td>
                <td class="num">{{ row.openings }}</td>
                <td class="num">{{ cacheRate(row) }}</td>
                <td class="num">{{ row.avgBootMs == null ? '—' : `${row.avgBootMs} ms` }}</td>
                <td class="num">{{ row.avgDataMs == null ? '—' : `${row.avgDataMs} ms` }}</td>
                <td class="num">{{ row.slow }}</td>
                <td class="num" :style="row.stalled > 0 ? 'color: var(--color-danger-text); font-weight: 700' : ''">{{ row.stalled }}</td>
                <td class="num">{{ row.offline }} / {{ row.failed }}</td>
              </tr>
              <tr v-if="!sceneLoadRows.length">
                <td colspan="8" class="mt-empty"><span>今天還沒有手機端場景紀錄</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>

    <!-- Tab 3: 即時請求流（深色 Mind Map） -->
    <template v-else>
      <div class="project-observability">
        <div class="mind-map-stage">
          <div class="mind-map-grid"></div>
          <div class="mind-map-code-rain" aria-hidden="true">
            <span
              v-for="column in codeRain"
              :key="column.id"
              class="mind-map-code-column"
              :style="{ '--rain-left': column.left, '--rain-delay': column.delay, '--rain-duration': column.duration }"
            >{{ column.text }}</span>
          </div>
          <svg class="mind-map-links" viewBox="0 0 1000 560" preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <filter id="observability-glow">
                <feGaussianBlur stdDeviation="3" result="blur" />
                <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
              </filter>
            </defs>
            <path v-for="(path, source) in FLOW_PATHS" :key="source" class="map-link" :d="path" />
            <circle v-for="molecule in molecules" :key="molecule.id" :class="['event-molecule', { 'is-error': molecule.error }]" r="5">
              <animateMotion dur="1.4s" repeatCount="1" fill="freeze" :path="molecule.path" keyPoints="1;0" keyTimes="0;1" calcMode="linear" />
            </circle>
          </svg>
          <article class="mind-node node-core"><b>MASTERDRIVER</b><small>LIVE PROJECT FLOW</small><strong>{{ events.length }} / {{ MAX_EVENTS }}</strong></article>
          <article :class="['mind-node node-admin', { 'is-active': activeSource === 'admin' }]"><b>ADMIN</b><small>管理後台</small><strong>{{ nodeStats.admin }}</strong></article>
          <article :class="['mind-node node-passenger', { 'is-active': activeSource === 'passenger' }]"><b>PASSENGER</b><small>乘客頁</small><strong>{{ nodeStats.passenger }}</strong></article>
          <article :class="['mind-node node-driver', { 'is-active': activeSource === 'driver' }]"><b>DRIVER</b><small>司機端</small><strong>{{ nodeStats.driver }}</strong></article>
          <article :class="['mind-node node-api', { 'is-active': activeSource === 'backend' }]"><b>API GATEWAY</b><small>NestJS</small><strong>{{ nodeStats.backend }}</strong></article>
          <article :class="['mind-node node-service', { 'is-active': activeSource === 'service' }]"><b>DOMAIN SERVICE</b><small>業務服務</small><strong>{{ nodeStats.service }}</strong></article>
          <article :class="['mind-node node-data', { 'is-active': activeSource === 'data' }]"><b>DATA LAYER</b><small>PostgreSQL</small><strong>{{ nodeStats.data }}</strong></article>
        </div>

        <div class="telemetry-panel">
          <div class="panel-title">
            <h3>即時事件</h3>
            <span>最近 {{ events.length }} / {{ MAX_EVENTS }} 筆</span>
          </div>
          <div v-if="!events.length" class="stream-empty">等待下一個 API 事件</div>
          <div v-for="event in pagedEvents" :key="event.id" class="event-row">
            <span :class="['event-pulse', { 'is-error': event.status === 'error' }]"></span>
            <time>{{ time(event.timestamp) }}</time>
            <b>{{ eventName(event) }}</b>
            <span class="event-path" :title="eventMeta(event) || event.path">
              {{ event.scene ? `${event.scene} · ${event.path ?? ''}` : (event.path ?? SOURCE_LABEL[event.source] ?? 'system') }}
              <small v-if="event.device || event.version || event.client" class="obs-event-meta">
                {{ [event.client ? clientDisplay(event.client, event.version) : null, event.device, event.region].filter(Boolean).join(' · ') }}
              </small>
            </span>
            <span v-if="event.durationMs != null" class="event-duration">{{ event.durationMs }} ms</span>
            <span v-else class="event-duration"></span>
            <span class="event-state">{{ eventState(event) }}</span>
          </div>
          <div v-if="events.length > PAGE_SIZE" class="event-pagination">
            <button type="button" :disabled="eventPage <= 1" @click="eventPage -= 1">上一頁</button>
            <span>{{ eventPage }} / {{ pageCount }}</span>
            <button type="button" :disabled="eventPage >= pageCount" @click="eventPage >= pageCount ? undefined : (eventPage += 1)">下一頁</button>
          </div>
        </div>
      </div>
    </template>
  </section>
</template>

<style src="../styles/observability.css"></style>
<style scoped>
.obs-live {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border: 1px solid #e1e8f2;
  border-radius: 999px;
  background: #fff;
  font-size: 12px;
  font-weight: 700;
  color: #526985;
}

.obs-live__dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #d74b4b;
}

.obs-live__dot.is-on {
  background: #137044;
}

.obs-anomalies {
  display: grid;
  gap: 8px;
}

.obs-anomaly {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid #e1e8f2;
  background: #f8fafd;
}

.obs-anomaly.is-critical {
  border-color: #f0baba;
  background: #fff7f7;
}

.obs-anomaly.is-warning {
  border-color: #efd48a;
  background: #fffdf5;
}

.obs-business-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
  gap: 12px;
}

.obs-biz-item {
  display: grid;
  gap: 2px;
  padding: 12px 14px;
  border: 1px solid #e1e8f2;
  border-radius: 12px;
  background: #f8fafd;
}

.obs-biz-item strong {
  font-size: 24px;
  color: var(--color-primary);
  font-variant-numeric: tabular-nums;
}

.obs-biz-item small {
  color: var(--color-text-secondary);
  font-size: 12px;
}

.obs-presence-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 12px;
}

.obs-presence-card {
  display: grid;
  gap: 8px;
  padding: 12px 14px;
  border: 1px solid #e1e8f2;
  border-radius: 12px;
  background: #f8fafd;
  font-size: 13px;
}

.obs-presence-nums {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.obs-presence-nums b {
  display: block;
  font-size: 20px;
  color: var(--color-primary);
  font-variant-numeric: tabular-nums;
}

.obs-presence-nums small {
  color: var(--color-text-muted);
  font-size: 11px;
}

.obs-clients,
.obs-regions {
  display: grid;
  gap: 8px;
}

.obs-client-row,
.obs-region-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid #edf1f6;
  border-radius: 10px;
  background: #f8fafd;
  font-size: 13px;
}

.obs-client-row {
  display: grid;
  gap: 8px;
}

.obs-client-bars {
  display: grid;
  gap: 6px;
}

.obs-client-line {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr) 86px;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}

.obs-client-line b {
  text-align: right;
  font-variant-numeric: tabular-nums;
  color: #29415f;
}

.obs-bar {
  height: 7px;
  border-radius: 999px;
  background: #e1e8f2;
  overflow: hidden;
}

.obs-bar > span {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: #1769e0;
}

.obs-bar.is-passenger > span {
  background: #137044;
}

.obs-event-meta {
  display: block;
  margin-top: 2px;
  color: #7890ad;
  font-size: 10px;
  font-family: inherit;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.obs-row-critical td {
  background: #fff7f7 !important;
  color: #a52b2b;
}
</style>
