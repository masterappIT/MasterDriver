<script setup lang="ts">
import { onMounted, reactive, ref, watch } from 'vue';
import { api, can } from '../api';
import { notify } from '../feedback';
import { dateTime } from '../format';

type ReleasePlatform = 'android' | 'ios';
type ForceMode = 'none' | 'below' | 'all';

interface AppRelease {
  platform: 'ANDROID' | 'IOS';
  enabled: boolean;
  latestVersionCode: number;
  latestVersionName: string;
  minVersionCode: number;
  releaseNotes: string;
  downloadUrl: string;
  updatedAt: string;
  updatedBy: string | null;
}

interface ReleaseForm {
  enabled: boolean;
  latestVersionCode: number;
  latestVersionName: string;
  forceMode: ForceMode;
  minVersionCode: number;
  releaseNotes: string;
  downloadUrl: string;
  updatedAt: string;
  updatedBy: string | null;
}

interface AppReviewSummary {
  enabled: boolean;
  countryCode: string;
  phone: string;
}

const FORCE_MODES: { value: ForceMode; label: string }[] = [
  { value: 'none', label: '僅普通更新' },
  { value: 'below', label: '低於指定 Build 強制' },
  { value: 'all', label: '全部舊版強制' },
];
const RELEASE_META: { key: ReleasePlatform; title: string; codeLabel: string; urlPlaceholder: string }[] = [
  {
    key: 'android',
    title: 'Android App',
    codeLabel: '最新 versionCode',
    urlPlaceholder: '留空預設：官網 /download/masterdriver.apk',
  },
  {
    key: 'ios',
    title: 'iOS App',
    codeLabel: '最新 Build',
    urlPlaceholder: '留空預設：App Store (id6846207468)，內測可填 TestFlight 連結',
  },
];

const releases = reactive<Record<ReleasePlatform, ReleaseForm | null>>({ android: null, ios: null });
const savedSnapshots = reactive<Record<ReleasePlatform, string>>({ android: '', ios: '' });
const saving = reactive<Record<ReleasePlatform, boolean>>({ android: false, ios: false });
const appReview = ref<AppReviewSummary | null>(null);
const loadError = ref('');

function deriveForceMode(latestVersionCode: number, minVersionCode: number): ForceMode {
  if (minVersionCode <= 0) return 'none';
  if (minVersionCode >= latestVersionCode) return 'all';
  return 'below';
}

function effectiveMinCode(item: ReleaseForm): number {
  const latest = Number(item.latestVersionCode) || 1;
  if (item.forceMode === 'none') return 0;
  if (item.forceMode === 'all') return latest;
  return Number(item.minVersionCode) || 0;
}

function snapshotOf(item: ReleaseForm): string {
  return JSON.stringify({
    enabled: item.enabled,
    latestVersionCode: item.latestVersionCode,
    latestVersionName: item.latestVersionName,
    forceMode: item.forceMode,
    minVersionCode: effectiveMinCode(item),
    releaseNotes: item.releaseNotes,
    downloadUrl: item.downloadUrl,
  });
}

function isDirty(platform: ReleasePlatform): boolean {
  const item = releases[platform];
  if (!item) return false;
  return snapshotOf(item) !== savedSnapshots[platform];
}

function fillRelease(platform: ReleasePlatform, row: AppRelease) {
  const form: ReleaseForm = {
    enabled: row.enabled,
    latestVersionCode: row.latestVersionCode,
    latestVersionName: row.latestVersionName,
    forceMode: deriveForceMode(row.latestVersionCode, row.minVersionCode),
    minVersionCode: row.minVersionCode,
    releaseNotes: row.releaseNotes,
    downloadUrl: row.downloadUrl,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
  };
  releases[platform] = form;
  savedSnapshots[platform] = snapshotOf(form);
}

function resetRelease(platform: ReleasePlatform) {
  const item = releases[platform];
  if (!item || !savedSnapshots[platform]) return;
  const snap = JSON.parse(savedSnapshots[platform]) as Omit<ReleaseForm, 'updatedAt' | 'updatedBy'>;
  Object.assign(item, snap);
}

function setForceMode(platform: ReleasePlatform, mode: ForceMode) {
  const item = releases[platform];
  if (!item) return;
  item.forceMode = mode;
  const latest = Math.max(1, Number(item.latestVersionCode) || 1);
  if (mode === 'none') item.minVersionCode = 0;
  else if (mode === 'all') item.minVersionCode = latest;
  else if (item.minVersionCode <= 0 || item.minVersionCode >= latest) item.minVersionCode = Math.max(1, latest - 1);
}

function clampMinCode(platform: ReleasePlatform) {
  const item = releases[platform];
  if (!item) return;
  const latest = Math.max(1, Math.floor(Number(item.latestVersionCode) || 1));
  if (item.forceMode === 'below' && item.minVersionCode >= latest) {
    item.minVersionCode = Math.max(1, latest - 1);
  } else if (item.forceMode === 'all') {
    item.minVersionCode = latest;
  }
}

watch(() => releases.android?.latestVersionCode, () => clampMinCode('android'));
watch(() => releases.ios?.latestVersionCode, () => clampMinCode('ios'));

function releaseRuleLines(platform: ReleasePlatform): { kind: 'forced' | 'normal' | 'ok'; text: string }[] {
  const item = releases[platform];
  if (!item) return [];
  const codeWord = platform === 'ios' ? 'Build' : 'versionCode';
  const latest = Math.max(1, Math.floor(Number(item.latestVersionCode) || 1));
  const min = effectiveMinCode(item);
  const lines: { kind: 'forced' | 'normal' | 'ok'; text: string }[] = [];
  if (item.forceMode === 'all' && latest > 1) {
    lines.push({ kind: 'forced', text: `${codeWord} < ${latest}（所有舊版）→ 強制更新（不可略過）` });
  } else if (item.forceMode === 'below' && min > 1) {
    lines.push({ kind: 'forced', text: `${codeWord} ≤ ${min - 1} → 強制更新（不可略過）` });
  }
  if (item.forceMode !== 'all' && latest > 1 && min < latest) {
    if (min <= 0) lines.push({ kind: 'normal', text: `${codeWord} ≤ ${latest - 1} → 普通更新（可點「稍後再說」）` });
    else if (min === latest - 1) lines.push({ kind: 'normal', text: `${codeWord} ${min} → 普通更新（可點「稍後再說」）` });
    else lines.push({ kind: 'normal', text: `${codeWord} ${min} ～ ${latest - 1} → 普通更新（可點「稍後再說」）` });
  }
  lines.push({ kind: 'ok', text: `${codeWord} ≥ ${latest} → 不提示（已是最新）` });
  return lines;
}

async function saveRelease(platform: ReleasePlatform) {
  const item = releases[platform];
  if (!item) return;
  const latest = Math.floor(Number(item.latestVersionCode));
  const min = Math.floor(effectiveMinCode(item));
  if (item.forceMode === 'below' && (min < 1 || min >= latest)) {
    notify(`${platform === 'ios' ? 'iOS' : 'Android'} 指定強制更新的門檻須介於 1 與 ${latest - 1} 之間`, true);
    return;
  }
  if (min > latest) {
    notify(`${platform === 'ios' ? 'iOS' : 'Android'} 強制更新最低 Build 不能大於最新 Build / versionCode`, true);
    return;
  }
  saving[platform] = true;
  try {
    const saved = await api<AppRelease>('PUT', `/settings/app-releases/${platform}`, {
      enabled: item.enabled,
      latestVersionCode: latest,
      latestVersionName: item.latestVersionName,
      minVersionCode: min,
      releaseNotes: item.releaseNotes,
      downloadUrl: item.downloadUrl,
    });
    fillRelease(platform, saved);
    notify(`${platform === 'ios' ? 'iOS' : 'Android'} App 更新設定已儲存`);
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    saving[platform] = false;
  }
}

async function load() {
  loadError.value = '';
  try {
    const [loaded, review] = await Promise.all([
      api<{ android: AppRelease; ios: AppRelease }>('GET', '/settings/app-releases'),
      api<AppReviewSummary>('GET', '/settings/app-review-login').catch(() => null),
    ]);
    fillRelease('android', loaded.android);
    fillRelease('ios', loaded.ios);
    appReview.value = review;
  } catch (e) {
    loadError.value = (e as Error).message;
  }
}

onMounted(load);
</script>

<template>
  <section class="mt-page">
    <div class="page-head">
      <div>
        <h1>App 版本發佈</h1>
        <p class="page-head__desc">控制 Android 與 iOS 原生 App 的更新提示與強制更新門檻。修改後按各平台「儲存」才會生效。</p>
      </div>
    </div>

    <div v-if="appReview" class="mt-banner" :class="appReview.enabled ? 'is-warning' : 'is-info'">
      <span>
        商店審核測試號碼：<strong>{{ appReview.enabled ? `開啟中（${appReview.countryCode} ${appReview.phone}）` : '已關閉' }}</strong>
        <template v-if="appReview.enabled">（審核完成後記得關閉）</template>
      </span>
      <RouterLink v-if="can.superAdmin()" to="/settings/login?tab=testing">前往設定</RouterLink>
      <span v-else class="mt-readonly-tag">僅超級管理員可改</span>
    </div>

    <div v-if="loadError" class="mt-banner is-danger">
      <span>{{ loadError }}</span>
      <button type="button" class="mt-action" @click="load">重試</button>
    </div>

    <div v-if="releases.android && releases.ios" class="releases__grid">
      <form v-for="metaInfo in RELEASE_META" :key="metaInfo.key" class="mt-card" @submit.prevent="saveRelease(metaInfo.key)">
        <div class="mt-card-head">
          <h2>{{ metaInfo.title }}</h2>
          <span class="mt-status" :class="releases[metaInfo.key]!.enabled ? 'completed' : ''">
            {{ releases[metaInfo.key]!.enabled ? '已開啟提示' : '已關閉' }}
          </span>
        </div>

        <label class="mt-check-card" :class="{ 'is-checked': releases[metaInfo.key]!.enabled }">
          <input v-model="releases[metaInfo.key]!.enabled" type="checkbox" />
          <span>啟用 {{ metaInfo.title }} 更新提示（需按下方「儲存」生效）</span>
        </label>

        <div class="mt-grid-2">
          <label class="field">
            {{ metaInfo.codeLabel }}
            <input v-model.number="releases[metaInfo.key]!.latestVersionCode" class="input" type="number" min="1" max="999999" required />
          </label>
          <label class="field">
            最新版本號
            <input v-model.trim="releases[metaInfo.key]!.latestVersionName" class="input" maxlength="30" placeholder="1.0.0" required />
          </label>
        </div>

        <div class="field">
          <span>強制更新模式</span>
          <div class="releases__modes" role="radiogroup" :aria-label="`${metaInfo.title} 強制更新模式`">
            <button
              v-for="mode in FORCE_MODES"
              :key="mode.value"
              type="button"
              role="radio"
              class="releases__mode-btn"
              :class="{ 'is-on': releases[metaInfo.key]!.forceMode === mode.value }"
              :aria-checked="releases[metaInfo.key]!.forceMode === mode.value"
              :disabled="mode.value === 'below' && releases[metaInfo.key]!.latestVersionCode <= 1"
              @click="setForceMode(metaInfo.key, mode.value)"
            >
              {{ mode.label }}
            </button>
          </div>
        </div>

        <label v-if="releases[metaInfo.key]!.forceMode === 'below'" class="field">
          低於此 {{ metaInfo.key === 'ios' ? 'Build' : 'versionCode' }} 強制更新
          <input
            v-model.number="releases[metaInfo.key]!.minVersionCode"
            class="input"
            type="number"
            min="1"
            :max="Math.max(1, releases[metaInfo.key]!.latestVersionCode - 1)"
            required
          />
        </label>

        <div class="releases__rule-box" aria-live="polite">
          <strong>目前生效規則預覽</strong>
          <ul>
            <li v-for="line in releaseRuleLines(metaInfo.key)" :key="line.text" :class="`is-${line.kind}`">{{ line.text }}</li>
          </ul>
        </div>

        <label class="field">
          下載連結（選填）
          <input v-model.trim="releases[metaInfo.key]!.downloadUrl" class="input" type="url" maxlength="500" :placeholder="metaInfo.urlPlaceholder" />
        </label>
        <label class="field">
          更新說明（選填，自動轉繁簡）
          <textarea v-model="releases[metaInfo.key]!.releaseNotes" class="input releases__notes" maxlength="500" placeholder="例如：支援多語言名片頁與特價車分享" />
        </label>

        <div class="mt-save-bar">
          <span v-if="isDirty(metaInfo.key)" class="mt-save-bar__dirty">有未儲存的修改</span>
          <span v-else class="mt-save-bar__meta">
            最後更新：{{ dateTime(releases[metaInfo.key]!.updatedAt) }}
            <template v-if="releases[metaInfo.key]!.updatedBy">（{{ releases[metaInfo.key]!.updatedBy }}）</template>
          </span>
          <div class="mt-save-bar__actions">
            <button v-if="isDirty(metaInfo.key)" type="button" class="button secondary" @click="resetRelease(metaInfo.key)">還原</button>
            <button class="button" type="submit" :disabled="saving[metaInfo.key] || !isDirty(metaInfo.key)">
              {{ saving[metaInfo.key] ? '儲存中…' : `儲存 ${metaInfo.key === 'ios' ? 'iOS' : 'Android'} 設定` }}
            </button>
          </div>
        </div>
      </form>
    </div>

    <p class="hint" style="margin: 0">僅對已安裝含更新檢查機制的 App 生效；早於此機制的舊版請透過「司機端觸達 → 公告與彈窗」引導更新。</p>
  </section>
</template>

<style scoped>
.releases__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
  gap: 18px;
}

.releases__enable {
  padding: 10px 12px;
  border: 1px solid #e1e8f2;
  border-radius: 10px;
  background: #f8fafd;
  font-weight: 600;
}

.releases__modes {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}

.releases__mode-btn {
  min-height: 38px;
  padding: 6px 8px;
  border: 1px solid #d3dce7;
  border-radius: 8px;
  background: #fff;
  color: #526985;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.releases__mode-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.releases__mode-btn.is-on {
  border-color: var(--color-primary);
  background: #edf5ff;
  color: var(--color-primary-dark);
}

.releases__rule-box {
  padding: 10px 12px;
  border-radius: 10px;
  background: #f8fafd;
  border: 1px solid #e1e8f2;
  font-size: 13px;
  line-height: 1.5;
}

.releases__rule-box strong {
  display: block;
  margin-bottom: 4px;
  color: #526985;
}

.releases__rule-box ul {
  margin: 0;
  padding-left: 18px;
}

.releases__rule-box .is-forced {
  color: #8b6200;
  font-weight: 600;
}

.releases__rule-box .is-normal {
  color: #155dcc;
  font-weight: 600;
}

.releases__rule-box .is-ok {
  color: #526985;
}

.releases__notes {
  min-height: 84px;
  resize: vertical;
}
</style>
