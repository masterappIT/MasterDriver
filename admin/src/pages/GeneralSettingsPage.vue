<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { api } from '../api';
import { dateTime } from '../format';

interface Setting {
  upgradeUrl: string;
  supportWechatId: string;
  supportWhatsapp: string;
  termsText: string;
  privacyText: string;
  announcementText: string;
  announcementEnabled: boolean;
  updatedAt: string;
  updatedBy: string | null;
}

const form = reactive({
  upgradeUrl: '',
  supportWechatId: '',
  supportWhatsapp: '',
  termsText: '',
  privacyText: '',
  announcementText: '',
  announcementEnabled: false,
});
const meta = ref<{ updatedAt: string; updatedBy: string | null } | null>(null);
const error = ref('');
const message = ref('');
const logoUrl = ref<string | null>(null);
const LOGO_MAX_BYTES = 400 * 1024;

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function uploadLogo(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  error.value = '';
  message.value = '';
  if (file.size > LOGO_MAX_BYTES) {
    error.value = `Logo 檔案太大（${Math.round(file.size / 1024)} KB），上限 400 KB`;
    return;
  }
  try {
    logoUrl.value = (await api<{ logoUrl: string | null }>('PUT', '/settings/logo', { image: await readAsDataUrl(file) })).logoUrl;
    message.value = 'Logo 已更新';
  } catch (e) {
    error.value = (e as Error).message;
  }
}

async function removeLogo() {
  if (!confirm('確定移除 Logo？移除後公開頁面改為顯示文字標題。')) return;
  error.value = '';
  message.value = '';
  try {
    logoUrl.value = (await api<{ logoUrl: string | null }>('DELETE', '/settings/logo')).logoUrl;
    message.value = 'Logo 已移除';
  } catch (e) {
    error.value = (e as Error).message;
  }
}

/** 更新說明彈窗: a picture every driver sees once in the app; a new picture shows again to everyone. */
interface UpdateNotice {
  enabled: boolean;
  version: number;
  images: { hant: string | null; hans: string | null };
  seen: number;
  users: number;
  updatedAt: string;
}
const notice = ref<UpdateNotice | null>(null);

async function uploadNotice(language: 'zh-Hant' | 'zh-Hans', event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  error.value = '';
  message.value = '';
  if (file.size > LOGO_MAX_BYTES) {
    error.value = `圖片檔案太大（${Math.round(file.size / 1024)} KB），上限 400 KB`;
    return;
  }
  if (notice.value?.enabled && !confirm('換了新圖片，所有司機會再看到一次。確定上傳？')) return;
  try {
    notice.value = await api<UpdateNotice>('PUT', '/settings/update-notice/image', { language, image: await readAsDataUrl(file) });
    message.value = language === 'zh-Hans' ? '簡體圖片已更新' : '繁體圖片已更新';
  } catch (e) {
    error.value = (e as Error).message;
  }
}

async function setNoticeEnabled(enabled: boolean) {
  error.value = '';
  message.value = '';
  try {
    notice.value = await api<UpdateNotice>('PUT', '/settings/update-notice', { enabled });
    message.value = enabled ? '更新說明彈窗已開啟' : '更新說明彈窗已關閉';
  } catch (e) {
    error.value = (e as Error).message;
  }
}

/** App 意向問卷: asked once in the driver app; the counts and the notes drivers left. */
type AppInterestChoice = 'MINIPROGRAM' | 'IOS_APP' | 'ANDROID_APP' | 'WEB_ENOUGH';
const APP_INTEREST_NAMES: Record<AppInterestChoice, string> = {
  MINIPROGRAM: '微信小程序',
  IOS_APP: 'iPhone App',
  ANDROID_APP: 'Android App',
  WEB_ENOUGH: '都不用，網頁就夠',
};
interface AppInterest {
  enabled: boolean;
  answered: number;
  skipped: number;
  waiting: number;
  users: number;
  choices: Record<AppInterestChoice, number>;
  notes: { userId: string; name: string | null; phone: string; choices: AppInterestChoice[]; note: string; createdAt: string }[];
}
const interest = ref<AppInterest | null>(null);

/** Of the drivers who answered (not those who skipped), so the shares say what the answers want. */
function share(count: number) {
  const answered = interest.value?.answered ?? 0;
  return answered ? `${Math.round((count / answered) * 100)}%` : '—';
}

async function setInterestEnabled(enabled: boolean) {
  error.value = '';
  message.value = '';
  try {
    interest.value = await api<AppInterest>('PUT', '/settings/app-interest', { enabled });
    message.value = enabled ? 'App 意向問卷已開啟' : 'App 意向問卷已關閉';
  } catch (e) {
    error.value = (e as Error).message;
  }
}

/** App 版本更新提示（Android 與 iOS）: one panel per platform, saved independently. */
type ReleasePlatform = 'android' | 'ios';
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
type ForceMode = 'none' | 'below' | 'all';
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
const savingRelease = reactive<Record<ReleasePlatform, boolean>>({ android: false, ios: false });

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

function setForceMode(platform: ReleasePlatform, mode: ForceMode) {
  const item = releases[platform];
  if (!item) return;
  item.forceMode = mode;
  const latest = Math.max(1, Number(item.latestVersionCode) || 1);
  if (mode === 'none') {
    item.minVersionCode = 0;
  } else if (mode === 'all') {
    item.minVersionCode = latest;
  } else if (item.minVersionCode <= 0 || item.minVersionCode >= latest) {
    item.minVersionCode = Math.max(1, latest - 1);
  }
}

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
    if (min <= 0) {
      lines.push({ kind: 'normal', text: `${codeWord} ≤ ${latest - 1} → 普通更新（可點「稍後再說」）` });
    } else if (min === latest - 1) {
      lines.push({ kind: 'normal', text: `${codeWord} ${min} → 普通更新（可點「稍後再說」）` });
    } else {
      lines.push({ kind: 'normal', text: `${codeWord} ${min} ～ ${latest - 1} → 普通更新（可點「稍後再說」）` });
    }
  }
  lines.push({ kind: 'ok', text: `${codeWord} ≥ ${latest} → 不提示（已是最新）` });
  return lines;
}

function fillRelease(platform: ReleasePlatform, row: AppRelease) {
  releases[platform] = {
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
}

async function saveRelease(platform: ReleasePlatform) {
  const item = releases[platform];
  if (!item) return;
  error.value = '';
  message.value = '';
  const latest = Math.floor(Number(item.latestVersionCode));
  const min = Math.floor(effectiveMinCode(item));
  if (item.forceMode === 'below' && (min < 1 || min >= latest)) {
    error.value = `${platform === 'ios' ? 'iOS' : 'Android'} 指定強制更新的門檻須介於 1 與 ${latest - 1} 之間`;
    return;
  }
  if (min > latest) {
    error.value = `${platform === 'ios' ? 'iOS' : 'Android'} 強制更新最低 Build 不能大於最新 Build / versionCode`;
    return;
  }
  savingRelease[platform] = true;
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
    message.value = `${platform === 'ios' ? 'iOS' : 'Android'} App 更新設定已儲存`;
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    savingRelease[platform] = false;
  }
}

function fill(setting: Setting) {
  const { updatedAt, updatedBy, ...fields } = setting;
  Object.assign(form, Object.fromEntries(Object.keys(form).map((key) => [key, fields[key as keyof typeof fields]])));
  meta.value = { updatedAt, updatedBy };
}

async function save() {
  error.value = '';
  message.value = '';
  try {
    fill(await api<Setting>('PUT', '/settings/general', { ...form }));
    message.value = '已儲存';
  } catch (e) {
    error.value = (e as Error).message;
  }
}

onMounted(async () => {
  try {
    fill(await api<Setting>('GET', '/settings/general'));
    logoUrl.value = (await api<{ logoUrl: string | null }>('GET', '/settings/logo')).logoUrl;
    notice.value = await api<UpdateNotice>('GET', '/settings/update-notice');
    interest.value = await api<AppInterest>('GET', '/settings/app-interest');
    const loadedReleases = await api<{ android: AppRelease; ios: AppRelease }>('GET', '/settings/app-releases');
    fillRelease('android', loadedReleases.android);
    fillRelease('ios', loadedReleases.ios);
  } catch (e) {
    error.value = (e as Error).message;
  }
});
</script>

<template>
  <div class="settings-page">
    <h1>一般設定</h1>
    <div v-if="error" class="notice error">{{ error }}</div>
    <div v-if="message" class="notice">{{ message }}</div>
    <div class="split general-settings__split">
    <div class="card general-settings__card">
      <h2>Logo</h2>
      <p class="muted">顯示在平台首頁、登入頁和搶單頁的頁首。沒有上傳時顯示文字「MasterDriver」。</p>
      <div class="row">
        <img v-if="logoUrl" class="general-settings__logo" :src="logoUrl" alt="目前的 Logo" />
        <span v-else class="hint">尚未上傳</span>
        <label class="button secondary general-settings__upload">
          {{ logoUrl ? '更換 Logo' : '上傳 Logo' }}
          <input type="file" accept="image/png,image/jpeg,image/webp" @change="uploadLogo" />
        </label>
        <button v-if="logoUrl" class="button secondary" type="button" @click="removeLogo">移除</button>
      </div>
      <p class="hint">PNG、JPG 或 WebP，400 KB 以內；建議使用透明背景的 PNG，高度至少 96 px。上傳後立即生效，不用按「儲存全部」。</p>
    </div>

      <div class="card general-settings__card">
        <h2>升級入口</h2>
        <label class="field">
          Master Travel 預約演示連結（所有升級提示和預設廣告都連到這裡）
          <input v-model="form.upgradeUrl" class="input" placeholder="https://" form="general-settings-form" />
        </label>
      </div>
    </div>

    <div v-if="notice" class="card general-settings__card general-settings__notice">
      <div class="general-settings__notice-head">
        <h2>更新說明彈窗</h2>
        <span class="general-settings__notice-state" :class="{ 'general-settings__notice-state--on': notice.enabled }">{{ notice.enabled ? '顯示中' : '已關閉' }}</span>
        <label class="switch" :title="notice.images.hant ? (notice.enabled ? '關閉更新說明彈窗' : '開啟更新說明彈窗') : '先上傳繁體圖片'">
          <input
            type="checkbox"
            :checked="notice.enabled"
            :disabled="!notice.images.hant"
            aria-label="顯示更新說明彈窗"
            @change="setNoticeEnabled(($event.target as HTMLInputElement).checked)"
          />
          <span class="slider"></span>
        </label>
      </div>
      <p class="muted">司機登入後在司機端彈出一張圖片，可以關掉；每個帳號只看一次，換手機也不會再出現。換新圖片後，所有司機會再看到一次。</p>
      <div class="general-settings__notice-images">
        <div v-for="item in ([['zh-Hant', '繁體圖片（必須）', notice.images.hant], ['zh-Hans', '簡體圖片（內地號碼的司機看到；沒有就看繁體）', notice.images.hans]] as const)" :key="item[0]" class="general-settings__notice-image">
          <span class="hint">{{ item[1] }}</span>
          <img v-if="item[2]" :src="item[2]" :alt="item[1]" />
          <span v-else class="general-settings__notice-empty">尚未上傳</span>
          <label class="button secondary general-settings__upload">
            {{ item[2] ? '更換圖片' : '上傳圖片' }}
            <input type="file" accept="image/png,image/jpeg,image/webp" @change="uploadNotice(item[0], $event)" />
          </label>
        </div>
      </div>
      <p class="hint">
        {{ notice.version ? `已有 ${notice.seen} 位司機看過這次的更新說明（共 ${notice.users} 位司機）。` : '還沒有上傳過圖片。' }}
        PNG、JPG 或 WebP，400 KB 以內，建議直向 3:4。上傳和開關都立即生效，不用按「儲存全部」。
      </p>
    </div>

    <div v-if="interest" class="card general-settings__card general-settings__notice">
      <div class="general-settings__notice-head">
        <h2>App 意向問卷</h2>
        <span class="general-settings__notice-state" :class="{ 'general-settings__notice-state--on': interest.enabled }">{{ interest.enabled ? '詢問中' : '已關閉' }}</span>
        <label class="switch" :title="interest.enabled ? '關閉 App 意向問卷' : '開啟 App 意向問卷'">
          <input type="checkbox" :checked="interest.enabled" aria-label="詢問 App 意向問卷" @change="setInterestEnabled(($event.target as HTMLInputElement).checked)" />
          <span class="slider"></span>
        </label>
      </div>
      <p class="muted">
        司機進入司機端時問一次「你希望 MasterDriver 出哪一種」：微信小程序、iPhone App、Android App、都不用網頁就夠，可以多選，可以留建議。按「略過」也算答過，每個帳號只問一次；有更新說明彈窗時，關掉彈窗後接著問。
      </p>
      <table class="table">
        <thead>
          <tr><th>選擇</th><th class="num">人數</th><th class="num">佔答了的司機</th></tr>
        </thead>
        <tbody>
          <tr v-for="(name, choice) in APP_INTEREST_NAMES" :key="choice">
            <td>{{ name }}</td>
            <td class="num">{{ interest.choices[choice] }}</td>
            <td class="num">{{ share(interest.choices[choice]) }}</td>
          </tr>
        </tbody>
      </table>
      <p class="hint">
        {{ interest.answered }} 位司機答了，{{ interest.skipped }} 位略過，{{ interest.waiting }} 位還沒問到（共 {{ interest.users }} 位已建立資料、沒有停用的司機）。可以多選，所以各項加起來會多過答了的人數。開關立即生效，不用按「儲存全部」。
      </p>
      <template v-if="interest.notes.length">
        <h3 class="general-settings__notes-title">司機的建議（最新 {{ interest.notes.length }} 則）</h3>
        <div class="table-wrap">
          <table class="table">
            <thead>
              <tr><th>司機</th><th>選擇</th><th class="wide">建議</th><th>時間</th></tr>
            </thead>
            <tbody>
              <tr v-for="item in interest.notes" :key="item.userId">
                <td class="nowrap"><RouterLink :to="`/users/${item.userId}`">{{ item.name ?? item.phone }}</RouterLink></td>
                <td>{{ item.choices.map((choice) => APP_INTEREST_NAMES[choice]).join('、') }}</td>
                <td class="wide">{{ item.note }}</td>
                <td class="nowrap">{{ dateTime(item.createdAt) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
      <p v-else class="hint">還沒有司機留下建議。</p>
    </div>

    <div v-if="releases.android && releases.ios" class="card general-settings__card general-settings__notice">
      <h2>App 版本更新提示</h2>
      <p class="muted">控制 Android 與 iOS 原生 App 的版本更新提醒。開啟後，當司機安裝的 Build / versionCode 低於設定值時，進入 App 會彈出更新提示；「我的」頁底部也會顯示更新按鈕。</p>
      <div class="general-settings__releases">
        <form
          v-for="metaInfo in RELEASE_META"
          :key="metaInfo.key"
          class="general-settings__release"
          @submit.prevent="saveRelease(metaInfo.key)"
        >
          <div class="general-settings__notice-head">
            <h3>{{ metaInfo.title }}</h3>
            <span class="general-settings__notice-state" :class="{ 'general-settings__notice-state--on': releases[metaInfo.key]!.enabled }">
              {{ releases[metaInfo.key]!.enabled ? '已開啟' : '已關閉' }}
            </span>
            <label class="switch" :title="releases[metaInfo.key]!.enabled ? `關閉 ${metaInfo.title} 更新提示` : `開啟 ${metaInfo.title} 更新提示`">
              <input v-model="releases[metaInfo.key]!.enabled" type="checkbox" :aria-label="`開啟 ${metaInfo.title} 更新提示`" />
              <span class="slider"></span>
            </label>
          </div>
          <div class="general-settings__release-row">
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
            <div class="general-settings__force-modes" role="radiogroup" :aria-label="`${metaInfo.title} 強制更新模式`">
              <button
                v-for="mode in FORCE_MODES"
                :key="mode.value"
                type="button"
                role="radio"
                class="general-settings__force-btn"
                :class="{ 'general-settings__force-btn--on': releases[metaInfo.key]!.forceMode === mode.value }"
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
          <div class="general-settings__rule-box" aria-live="polite">
            <strong>目前生效規則預覽</strong>
            <ul>
              <li
                v-for="line in releaseRuleLines(metaInfo.key)"
                :key="line.text"
                :class="`general-settings__rule--${line.kind}`"
              >
                {{ line.text }}
              </li>
            </ul>
          </div>
          <label class="field">
            下載連結（選填）
            <input v-model.trim="releases[metaInfo.key]!.downloadUrl" class="input" type="url" maxlength="500" :placeholder="metaInfo.urlPlaceholder" />
          </label>
          <label class="field">
            更新說明（選填，自動轉繁簡）
            <textarea v-model="releases[metaInfo.key]!.releaseNotes" class="input general-settings__release-notes" maxlength="500" placeholder="例如：支援多語言名片頁與特價車分享" />
          </label>
          <div class="general-settings__release-foot">
            <button class="button secondary" type="submit" :disabled="savingRelease[metaInfo.key]">
              {{ savingRelease[metaInfo.key] ? '儲存中…' : `儲存 ${metaInfo.key === 'ios' ? 'iOS' : 'Android'} 設定` }}
            </button>
            <span class="hint">
              最後更新：{{ dateTime(releases[metaInfo.key]!.updatedAt) }}
              <template v-if="releases[metaInfo.key]!.updatedBy">（{{ releases[metaInfo.key]!.updatedBy }}）</template>
            </span>
          </div>
        </form>
      </div>
      <p class="hint">僅對已安裝含更新檢查機制的 App 生效；早於此機制的舊版請透過上方的「更新說明彈窗」或「公告」引導更新。</p>
    </div>

    <form id="general-settings-form" class="general-settings" @submit.prevent="save">
      <div class="split">
        <div class="card general-settings__card">
          <h2>客服聯絡</h2>
          <div class="form-grid">
            <label class="field">微信號<input v-model="form.supportWechatId" class="input" /></label>
            <label class="field">WhatsApp 號碼<input v-model="form.supportWhatsapp" class="input" placeholder="+852 …" /></label>
          </div>
        </div>

        <div class="card general-settings__card">
          <h2>公告</h2>
          <label class="field">公告文字（顯示在司機端頂部）<input v-model="form.announcementText" class="input" maxlength="300" /></label>
          <label class="row"><input v-model="form.announcementEnabled" type="checkbox" /> 顯示公告</label>
        </div>
      </div>

      <div class="card general-settings__card">
        <h2>服務條款與私隱政策</h2>
        <div class="form-grid general-settings__texts">
          <label class="field">服務條款<textarea v-model="form.termsText" class="input general-settings__text" /></label>
          <label class="field">私隱政策<textarea v-model="form.privacyText" class="input general-settings__text" /></label>
        </div>
        <p class="hint">上線前請律師審閱條款內容，特別是平台服務費與兩地個人資料的部分。</p>
      </div>

      <div class="form-foot general-settings__foot">
        <button class="button" type="submit">儲存全部</button>
        <span v-if="meta" class="hint">最後修改：{{ dateTime(meta.updatedAt) }}　{{ meta.updatedBy ?? '' }}</span>
      </div>
    </form>
  </div>
</template>

<style scoped>
.general-settings__card {
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
}

/* The card's gap spaces its lines; paragraphs add none of their own. */
.general-settings__card > p,
.general-settings__card > h2 {
  margin: 0;
}

/* Side by side cards are as tall as each other. */
.general-settings__split {
  align-items: stretch;
  margin-bottom: 18px;
}

.general-settings .split {
  align-items: stretch;
}

.general-settings__texts {
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
}

/* 儲存全部 saves every card above, so it sits below them, not inside one. */
.general-settings__foot {
  margin-top: 0;
  padding-top: 0;
  border-top: 0;
}

.general-settings__logo {
  max-height: 64px;
  max-width: 240px;
}

.general-settings__upload {
  cursor: pointer;
}

.general-settings__notice {
  margin-bottom: 18px;
}

.general-settings__notes-title {
  margin: 0;
  font-size: 16px;
}

.general-settings__notice-head {
  display: flex;
  align-items: center;
  gap: var(--space-md);
}

.general-settings__notice-head h2 {
  margin: 0 auto 0 0;
}

.general-settings__notice-state {
  color: var(--color-text-secondary, #556579);
  font-weight: 600;
}

.general-settings__notice-state--on {
  color: var(--color-primary);
}

.general-settings__notice-images {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: var(--space-md);
}

.general-settings__notice-image {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-sm);
}

.general-settings__notice-image img {
  width: 180px;
  border-radius: 12px;
  border: 1px solid var(--color-border, #d3dce7);
}

.general-settings__notice-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 180px;
  height: 224px;
  border: 1px dashed var(--color-border, #d3dce7);
  border-radius: 12px;
  color: var(--color-text-secondary, #556579);
}

.general-settings__upload input {
  display: none;
}

.general-settings__text {
  min-height: 160px;
  resize: vertical;
}

.general-settings__releases {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
  gap: var(--space-lg);
}

.general-settings__release {
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
  padding: var(--space-md);
  border: 1px solid var(--color-border, #d3dce7);
  border-radius: 12px;
}

.general-settings__release h3 {
  margin: 0 auto 0 0;
  font-size: 16px;
}

.general-settings__release-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-md);
}

.general-settings__release-notes {
  min-height: 84px;
  resize: vertical;
}

.general-settings__release-foot {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-md);
}

.general-settings__force-modes {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}

.general-settings__force-btn {
  min-height: 36px;
  padding: 6px 8px;
  border: 1px solid var(--color-border, #d3dce7);
  border-radius: 8px;
  background: var(--color-surface, #ffffff);
  color: var(--color-text-secondary, #556579);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.general-settings__force-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.general-settings__force-btn--on {
  border-color: var(--color-primary);
  background: var(--color-tint, #e5edfb);
  color: var(--color-primary-dark, #1749a8);
}

.general-settings__rule-box {
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--color-bg, #f4f7fb);
  border: 1px solid var(--color-border, #d3dce7);
  font-size: 13px;
  line-height: 1.5;
}

.general-settings__rule-box strong {
  display: block;
  margin-bottom: 4px;
  color: var(--color-text-secondary, #556579);
}

.general-settings__rule-box ul {
  margin: 0;
  padding-left: 18px;
}

.general-settings__rule--forced {
  color: #8c5a00;
  font-weight: 600;
}

.general-settings__rule--normal {
  color: #1749a8;
  font-weight: 600;
}

.general-settings__rule--ok {
  color: var(--color-text-secondary, #556579);
}
</style>
