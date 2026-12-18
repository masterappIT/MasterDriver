<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '../api';
import AdminSelect from '../components/AdminSelect.vue';
import GuideLinksPanel from '../components/GuideLinksPanel.vue';
import { ask, notify } from '../feedback';
import { dateTime, fromLocalInput, toLocalInput } from '../format';

type Tab = 'notices' | 'ads' | 'guides' | 'survey';
const TABS: { key: Tab; label: string }[] = [
  { key: 'notices', label: '公告與彈窗' },
  { key: 'ads', label: '廣告欄位' },
  { key: 'guides', label: '教學連結' },
  { key: 'survey', label: '意向問卷' },
];

const route = useRoute();
const router = useRouter();
const tab = ref<Tab>(TABS.some((item) => item.key === route.query.tab) ? (route.query.tab as Tab) : 'notices');
watch(tab, (value) => void router.replace({ query: { ...route.query, tab: value } }));
watch(
  () => route.query.tab,
  (value) => {
    if (typeof value === 'string' && TABS.some((item) => item.key === value)) tab.value = value as Tab;
  },
);

const MAX_IMAGE_BYTES = 400 * 1024;
function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

// --------------------------------------------------------- Tab 1: 公告與彈窗
const announcement = reactive({ text: '', enabled: false });
const announcementSaved = reactive({ text: '', enabled: false });
const announcementMeta = ref<{ updatedAt: string; updatedBy: string | null } | null>(null);
const announcementSaving = ref(false);
const announcementDirty = computed(() => announcement.text !== announcementSaved.text || announcement.enabled !== announcementSaved.enabled);

function fillAnnouncement(setting: { announcementText: string; announcementEnabled: boolean; updatedAt: string; updatedBy: string | null }) {
  announcement.text = setting.announcementText;
  announcement.enabled = setting.announcementEnabled;
  announcementSaved.text = setting.announcementText;
  announcementSaved.enabled = setting.announcementEnabled;
  announcementMeta.value = { updatedAt: setting.updatedAt, updatedBy: setting.updatedBy };
}

function resetAnnouncement() {
  announcement.text = announcementSaved.text;
  announcement.enabled = announcementSaved.enabled;
}

async function saveAnnouncement() {
  if (announcement.enabled && !announcement.text.trim()) {
    notify('開啟顯示前請先填寫公告文字', true);
    return;
  }
  announcementSaving.value = true;
  try {
    const updated = await api<{ announcementText: string; announcementEnabled: boolean; updatedAt: string; updatedBy: string | null }>(
      'PUT',
      '/settings/general',
      { announcementText: announcement.text, announcementEnabled: announcement.enabled },
    );
    fillAnnouncement(updated);
    notify('頂部公告已儲存');
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    announcementSaving.value = false;
  }
}

interface UpdateNotice {
  enabled: boolean;
  version: number;
  images: { hant: string | null; hans: string | null };
  seen: number;
  users: number;
  updatedAt: string;
}
const notice = ref<UpdateNotice | null>(null);
const noticeUploading = reactive<Record<'zh-Hant' | 'zh-Hans', boolean>>({ 'zh-Hant': false, 'zh-Hans': false });

async function setNoticeEnabled(enabled: boolean) {
  try {
    notice.value = await api<UpdateNotice>('PUT', '/settings/update-notice', { enabled });
    notify(enabled ? '更新說明彈窗已開啟（即時生效）' : '更新說明彈窗已關閉（即時生效）');
  } catch (e) {
    notify((e as Error).message, true);
  }
}

async function uploadNotice(language: 'zh-Hant' | 'zh-Hans', event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (file.size > MAX_IMAGE_BYTES) {
    notify(`圖片檔案太大（${Math.round(file.size / 1024)} KB），上限 400 KB`, true);
    return;
  }
  if (notice.value?.enabled) {
    const ok = await ask({
      title: '更換更新說明圖片',
      text: '換了新圖片後，所有司機會再看到一次這個彈窗。確定上傳？',
      confirm: '確定上傳',
    });
    if (ok === null) return;
  }
  noticeUploading[language] = true;
  try {
    notice.value = await api<UpdateNotice>('PUT', '/settings/update-notice/image', { language, image: await readAsDataUrl(file) });
    notify(language === 'zh-Hans' ? '簡體圖片已更新（即時生效）' : '繁體圖片已更新（即時生效）');
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    noticeUploading[language] = false;
  }
}

// --------------------------------------------------------- Tab 2: 廣告欄位
type Position = 'CLAIM_PAGE' | 'HOME' | 'MY_ORDERS';
interface Ad {
  id: string;
  position: Position;
  title: string;
  body: string;
  imageUrl: string;
  linkUrl: string;
  priority: number;
  active: boolean;
  startsAt: string;
  endsAt: string | null;
  live: boolean;
  last30Days: { impressions: number; clicks: number };
}
const POSITION: Record<Position, string> = {
  CLAIM_PAGE: '搶單頁（內容下方）',
  HOME: '司機端首頁底部',
  MY_ORDERS: '我的接單／我的派單',
};
const POSITION_FILTER_OPTIONS = [
  { value: '', label: '全部位置' },
  ...Object.entries(POSITION).map(([value, label]) => ({ value, label })),
];
const POSITION_OPTIONS = Object.entries(POSITION).map(([value, label]) => ({ value, label }));

const ads = ref<Ad[]>([]);
const adPosFilter = ref('');
const filteredAds = computed(() => (adPosFilter.value ? ads.value.filter((ad) => ad.position === adPosFilter.value) : ads.value));
const adModalOpen = ref(false);
const editingAdId = ref<string | null>(null);
const adSaving = ref(false);
const adForm = reactive({
  position: 'CLAIM_PAGE' as Position,
  title: '',
  body: '',
  imageUrl: '',
  linkUrl: '',
  priority: 0,
  endsAt: '',
});

function openCreateAd() {
  editingAdId.value = null;
  Object.assign(adForm, { position: 'CLAIM_PAGE', title: '', body: '', imageUrl: '', linkUrl: '', priority: 0, endsAt: '' });
  adModalOpen.value = true;
}

function openEditAd(ad: Ad) {
  editingAdId.value = ad.id;
  Object.assign(adForm, {
    position: ad.position,
    title: ad.title,
    body: ad.body,
    imageUrl: ad.imageUrl,
    linkUrl: ad.linkUrl,
    priority: ad.priority,
    endsAt: toLocalInput(ad.endsAt),
  });
  adModalOpen.value = true;
}

async function saveAd() {
  adSaving.value = true;
  try {
    const payload = {
      position: adForm.position,
      title: adForm.title,
      body: adForm.body,
      imageUrl: adForm.imageUrl,
      linkUrl: adForm.linkUrl,
      priority: Number(adForm.priority),
      endsAt: fromLocalInput(adForm.endsAt) ?? null,
    };
    if (editingAdId.value) {
      ads.value = await api<Ad[]>('PATCH', `/ads/${editingAdId.value}`, payload);
      notify('廣告已更新（統計數據保留）');
    } else {
      ads.value = await api<Ad[]>('POST', '/ads', payload);
      notify('已新增廣告');
    }
    adModalOpen.value = false;
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    adSaving.value = false;
  }
}

async function setAdActive(ad: Ad, active: boolean) {
  try {
    ads.value = await api<Ad[]>('PATCH', `/ads/${ad.id}`, { active });
    notify(active ? '廣告已上架' : '廣告已下架');
  } catch (e) {
    notify((e as Error).message, true);
  }
}

async function removeAd(ad: Ad) {
  const ok = await ask({
    title: '刪除廣告',
    text: `刪除「${ad.title}」後，近 30 天統計數字會一併刪除。如果只想暫停顯示，請用「下架」。`,
    confirm: '刪除廣告',
    danger: true,
  });
  if (ok === null) return;
  try {
    ads.value = await api<Ad[]>('DELETE', `/ads/${ad.id}`);
    notify('廣告已刪除');
  } catch (e) {
    notify((e as Error).message, true);
  }
}

const ctr = (ad: Ad) =>
  ad.last30Days.impressions === 0 ? '—' : `${((ad.last30Days.clicks / ad.last30Days.impressions) * 100).toFixed(1)}%`;

// --------------------------------------------------------- Tab 4: App 意向問卷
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

function share(count: number) {
  const answered = interest.value?.answered ?? 0;
  return answered ? `${Math.round((count / answered) * 100)}%` : '—';
}

async function setInterestEnabled(enabled: boolean) {
  try {
    interest.value = await api<AppInterest>('PUT', '/settings/app-interest', { enabled });
    notify(enabled ? 'App 意向問卷已開啟（即時生效）' : 'App 意向問卷已關閉（即時生效）');
  } catch (e) {
    notify((e as Error).message, true);
  }
}

// --------------------------------------------------------- 載入
const loadError = ref('');
async function loadAll() {
  loadError.value = '';
  try {
    const [general, noticeRes, adsRes, interestRes] = await Promise.all([
      api<{ announcementText: string; announcementEnabled: boolean; updatedAt: string; updatedBy: string | null }>('GET', '/settings/general'),
      api<UpdateNotice>('GET', '/settings/update-notice'),
      api<Ad[]>('GET', '/ads'),
      api<AppInterest>('GET', '/settings/app-interest'),
    ]);
    fillAnnouncement(general);
    notice.value = noticeRes;
    ads.value = adsRes;
    interest.value = interestRes;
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
        <h1>司機端觸達</h1>
        <p class="page-head__desc">統一管理給司機看的公告、更新彈窗、廣告、教學連結與一次性意向問卷。</p>
      </div>
    </div>

    <div class="mt-tabs" role="tablist" aria-label="司機端觸達分類">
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
      </button>
    </div>

    <div v-if="loadError" class="mt-banner is-danger">
      <span>{{ loadError }}</span>
      <button type="button" class="mt-action" @click="loadAll">重試</button>
    </div>

    <!-- Tab 1: 公告與彈窗 -->
    <template v-if="tab === 'notices'">
      <form class="mt-card" @submit.prevent="saveAnnouncement">
        <div class="mt-card-head">
          <div>
            <h2>司機端頂部公告</h2>
            <p>顯示在司機端頁首的文字橫幅；需按「儲存公告」才會生效。</p>
          </div>
          <span class="mt-status" :class="announcementSaved.enabled ? 'confirmed' : ''">
            {{ announcementSaved.enabled ? '顯示中' : '已關閉' }}
          </span>
        </div>
        <label class="field">
          公告文字
          <input v-model="announcement.text" class="input" maxlength="300" placeholder="例如：系統將於今晚 02:00 進行 10 分鐘維護" />
        </label>
        <label class="row">
          <input v-model="announcement.enabled" type="checkbox" />
          <span>在司機端顯示這則公告</span>
        </label>
        <div class="mt-save-bar">
          <span v-if="announcementDirty" class="mt-save-bar__dirty">有未儲存的修改</span>
          <span v-else-if="announcementMeta" class="mt-save-bar__meta">
            最後修改：{{ dateTime(announcementMeta.updatedAt) }} {{ announcementMeta.updatedBy ?? '' }}
          </span>
          <div class="mt-save-bar__actions">
            <button v-if="announcementDirty" type="button" class="button secondary" @click="resetAnnouncement">還原</button>
            <button type="submit" class="button" :disabled="announcementSaving || !announcementDirty">
              {{ announcementSaving ? '儲存中…' : '儲存公告' }}
            </button>
          </div>
        </div>
      </form>

      <section v-if="notice" class="mt-card">
        <div class="mt-card-head">
          <div>
            <h2>更新說明彈窗</h2>
            <p>每位司機登入後彈出一張圖片一次，換手機也不會重彈；換新圖片後所有司機會再看一次。</p>
          </div>
          <div class="mt-switch-row">
            <span class="mt-instant-tag">即時生效</span>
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
        </div>
        <div class="outreach__images">
          <div
            v-for="item in ([['zh-Hant', '繁體圖片（必須）', notice.images.hant], ['zh-Hans', '簡體圖片（選填；沒有就看繁體）', notice.images.hans]] as const)"
            :key="item[0]"
            class="outreach__image"
          >
            <span class="hint">{{ item[1] }}</span>
            <img v-if="item[2]" :src="item[2]" :alt="item[1]" />
            <span v-else class="outreach__empty">尚未上傳</span>
            <label class="button secondary outreach__upload" :class="{ 'is-disabled': noticeUploading[item[0]] }">
              {{ noticeUploading[item[0]] ? '上傳中…' : item[2] ? '更換圖片' : '上傳圖片' }}
              <input type="file" accept="image/png,image/jpeg,image/webp" :disabled="noticeUploading[item[0]]" @change="uploadNotice(item[0], $event)" />
            </label>
          </div>
        </div>
        <p class="hint" style="margin: 0">
          {{ notice.version ? `已有 ${notice.seen} 位司機看過這次的更新說明（共 ${notice.users} 位司機）。` : '還沒有上傳過圖片。' }}
          PNG、JPG 或 WebP，400 KB 以內，建議直向 3:4。
        </p>
      </section>
    </template>

    <!-- Tab 2: 廣告欄位 -->
    <template v-else-if="tab === 'ads'">
      <div class="mt-banner is-info">
        <span>廣告只出現在司機看到的頁面；乘客確認頁和名片頁<strong>不放廣告</strong>。每個位置最多同時顯示 3 則，依優先度排序。</span>
      </div>
      <div class="mt-panel">
        <div class="mt-toolbar">
          <div class="mt-filters">
            <AdminSelect v-model="adPosFilter" :options="POSITION_FILTER_OPTIONS" aria-label="篩選位置" />
            <span class="mt-muted">共 {{ filteredAds.length }} 則</span>
          </div>
          <button type="button" class="button" @click="openCreateAd">新增廣告</button>
        </div>
        <div class="mt-table-wrap">
          <table class="mt-table">
            <thead>
              <tr>
                <th>位置</th>
                <th>標題與連結</th>
                <th class="num">優先度</th>
                <th>期間</th>
                <th class="num">近 30 天曝光／點擊</th>
                <th class="num">點擊率</th>
                <th>狀態</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="ad in filteredAds" :key="ad.id">
                <td class="mt-nowrap">{{ POSITION[ad.position] }}</td>
                <td>
                  <a :href="ad.linkUrl" target="_blank" rel="noopener noreferrer"><strong>{{ ad.title }}</strong></a>
                  <small v-if="ad.body" class="mt-muted" style="display: block">{{ ad.body }}</small>
                </td>
                <td class="num">{{ ad.priority }}</td>
                <td class="mt-nowrap">
                  {{ dateTime(ad.startsAt) }}
                  <small class="mt-muted" style="display: block">至 {{ ad.endsAt ? dateTime(ad.endsAt) : '不限' }}</small>
                </td>
                <td class="num mt-nowrap">{{ ad.last30Days.impressions }} / {{ ad.last30Days.clicks }}</td>
                <td class="num">{{ ctr(ad) }}</td>
                <td>
                  <span class="mt-status" :class="ad.live ? 'completed' : ad.active ? 'warning' : ''">
                    {{ ad.live ? '顯示中' : ad.active ? '未到或已過期' : '已下架' }}
                  </span>
                </td>
                <td class="mt-actions mt-nowrap">
                  <button type="button" @click="openEditAd(ad)">編輯</button>
                  <button v-if="ad.active" type="button" @click="setAdActive(ad, false)">下架</button>
                  <button v-else type="button" class="is-restore" @click="setAdActive(ad, true)">上架</button>
                  <button type="button" class="is-danger" @click="removeAd(ad)">刪除</button>
                </td>
              </tr>
              <tr v-if="filteredAds.length === 0">
                <td colspan="8" class="mt-empty">
                  <strong>還沒有廣告</strong>
                  <span>點擊右上角「新增廣告」建立。</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- 新增／編輯廣告彈窗 -->
      <div v-if="adModalOpen" class="mt-modal-backdrop" @click.self="!adSaving && (adModalOpen = false)" @keydown.esc="!adSaving && (adModalOpen = false)">
        <form class="mt-modal mt-modal--wide" role="dialog" aria-modal="true" aria-labelledby="ad-modal-title" @submit.prevent="saveAd">
          <div class="mt-form-heading">
            <div>
              <h3 id="ad-modal-title">{{ editingAdId ? '編輯廣告' : '新增廣告' }}</h3>
              <p class="mt-muted">{{ editingAdId ? '修改內容不會清除既有的曝光與點擊統計。' : '建立後預設上架，依優先度與有效期間顯示。' }}</p>
            </div>
            <button type="button" class="mt-close" aria-label="關閉" :disabled="adSaving" @click="adModalOpen = false">×</button>
          </div>
          <div class="mt-grid-2">
            <label class="mt-field">
              位置
              <AdminSelect v-model="adForm.position" :options="POSITION_OPTIONS" aria-label="位置" block />
            </label>
            <label class="mt-field">
              優先度（數字越大越靠前）
              <input v-model.number="adForm.priority" type="number" min="0" max="1000" />
            </label>
          </div>
          <label class="mt-field">
            標題
            <input v-model="adForm.title" maxlength="60" placeholder="例如：想要自己品牌的小程序？" required />
          </label>
          <label class="mt-field">
            說明（選填）
            <input v-model="adForm.body" maxlength="200" />
          </label>
          <div class="mt-grid-2">
            <label class="mt-field">
              連結網址
              <input v-model="adForm.linkUrl" placeholder="https://（例如 Master Travel 預約演示）" required />
            </label>
            <label class="mt-field">
              圖片網址（選填）
              <input v-model="adForm.imageUrl" placeholder="https://" />
            </label>
          </div>
          <div class="mt-field">
            <span>下架時間（留空為不限，香港時間 UTC+8）</span>
            <div class="row" style="flex-wrap: nowrap; gap: 8px">
              <input v-model="adForm.endsAt" type="datetime-local" style="flex: 1" />
              <button v-if="adForm.endsAt" type="button" class="button secondary" @click="adForm.endsAt = ''">設為不限</button>
            </div>
          </div>
          <div class="mt-form-actions">
            <button type="button" class="secondary" :disabled="adSaving" @click="adModalOpen = false">取消</button>
            <button type="submit" class="primary" :disabled="adSaving">{{ adSaving ? '儲存中…' : editingAdId ? '儲存變更' : '新增廣告' }}</button>
          </div>
        </form>
      </div>
    </template>

    <!-- Tab 3: 教學連結 -->
    <template v-else-if="tab === 'guides'">
      <GuideLinksPanel />
    </template>

    <!-- Tab 4: App 意向問卷 -->
    <template v-else-if="tab === 'survey'">
      <div class="mt-banner is-info">
        <span>此為一次性產品調研工具，只在需要收集司機意見時開啟，完成後可關閉。</span>
      </div>
      <section v-if="interest" class="mt-card">
        <div class="mt-card-head">
          <div>
            <h2>App 意向問卷</h2>
            <p>司機進入司機端時問一次希望推出微信小程序、iPhone App 或 Android App；每個帳號只問一次。</p>
          </div>
          <div class="mt-switch-row">
            <span class="mt-instant-tag">即時生效</span>
            <label class="switch" :title="interest.enabled ? '關閉 App 意向問卷' : '開啟 App 意向問卷'">
              <input type="checkbox" :checked="interest.enabled" aria-label="詢問 App 意向問卷" @change="setInterestEnabled(($event.target as HTMLInputElement).checked)" />
              <span class="slider"></span>
            </label>
          </div>
        </div>
        <div class="mt-table-wrap">
          <table class="mt-table">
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
        </div>
        <p class="hint" style="margin: 0">
          {{ interest.answered }} 位司機答了，{{ interest.skipped }} 位略過，{{ interest.waiting }} 位還沒問到（共 {{ interest.users }} 位有效司機）。
        </p>
        <template v-if="interest.notes.length">
          <h3 style="margin: 8px 0 0; font-size: 15px">司機的建議（最新 {{ interest.notes.length }} 則）</h3>
          <div class="mt-table-wrap">
            <table class="mt-table">
              <thead>
                <tr><th>司機</th><th>選擇</th><th>建議</th><th>時間</th></tr>
              </thead>
              <tbody>
                <tr v-for="item in interest.notes" :key="item.userId">
                  <td class="mt-nowrap"><RouterLink :to="`/users/${item.userId}`">{{ item.name ?? item.phone }}</RouterLink></td>
                  <td>{{ item.choices.map((choice) => APP_INTEREST_NAMES[choice]).join('、') }}</td>
                  <td>{{ item.note }}</td>
                  <td class="mt-nowrap">{{ dateTime(item.createdAt) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>
        <p v-else class="mt-muted" style="margin: 0">還沒有司機留下建議。</p>
      </section>
      <div v-else-if="!loadError" class="mt-card"><span class="mt-muted">載入中…</span></div>
    </template>
  </section>
</template>

<style scoped>
.outreach__images {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 16px;
}

.outreach__image {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}

.outreach__image img {
  width: 180px;
  border-radius: 12px;
  border: 1px solid #d3dce7;
}

.outreach__empty {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 180px;
  height: 224px;
  border: 1px dashed #d3dce7;
  border-radius: 12px;
  color: var(--color-text-secondary);
}

.outreach__upload {
  cursor: pointer;
}

.outreach__upload.is-disabled {
  opacity: 0.6;
  pointer-events: none;
}

.outreach__upload input {
  display: none;
}
</style>
