<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '../api';
import { ask, notify } from '../feedback';
import { dateTime } from '../format';

type Tab = 'brand' | 'legal' | 'seo';
const TABS: { key: Tab; label: string }[] = [
  { key: 'brand', label: '品牌與聯絡' },
  { key: 'legal', label: '服務條款與私隱' },
  { key: 'seo', label: 'SEO' },
];

const route = useRoute();
const router = useRouter();
const tab = ref<Tab>(TABS.some((item) => item.key === route.query.tab) ? (route.query.tab as Tab) : 'brand');
watch(tab, (value) => void router.replace({ query: { ...route.query, tab: value } }));
watch(
  () => route.query.tab,
  (value) => {
    if (typeof value === 'string' && TABS.some((item) => item.key === value)) tab.value = value as Tab;
  },
);

const LOGO_MAX_BYTES = 400 * 1024;
function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

// --------------------------------------------------------- Brand & Legal
interface GeneralSetting {
  upgradeUrl: string;
  supportWechatId: string;
  supportWhatsapp: string;
  termsText: string;
  privacyText: string;
  updatedAt: string;
  updatedBy: string | null;
}

const brand = reactive({ upgradeUrl: '', supportWechatId: '', supportWhatsapp: '' });
const brandSaved = reactive({ upgradeUrl: '', supportWechatId: '', supportWhatsapp: '' });
const brandSaving = ref(false);
const brandDirty = computed(
  () =>
    brand.upgradeUrl !== brandSaved.upgradeUrl ||
    brand.supportWechatId !== brandSaved.supportWechatId ||
    brand.supportWhatsapp !== brandSaved.supportWhatsapp,
);

const legal = reactive({ termsText: '', privacyText: '' });
const legalSaved = reactive({ termsText: '', privacyText: '' });
const legalSaving = ref(false);
const legalDirty = computed(() => legal.termsText !== legalSaved.termsText || legal.privacyText !== legalSaved.privacyText);

const generalMeta = ref<{ updatedAt: string; updatedBy: string | null } | null>(null);
const logoUrl = ref<string | null>(null);

function fillGeneral(setting: GeneralSetting) {
  Object.assign(brand, { upgradeUrl: setting.upgradeUrl, supportWechatId: setting.supportWechatId, supportWhatsapp: setting.supportWhatsapp });
  Object.assign(brandSaved, { ...brand });
  Object.assign(legal, { termsText: setting.termsText, privacyText: setting.privacyText });
  Object.assign(legalSaved, { ...legal });
  generalMeta.value = { updatedAt: setting.updatedAt, updatedBy: setting.updatedBy };
}

async function saveBrand() {
  brandSaving.value = true;
  try {
    fillGeneral(await api<GeneralSetting>('PUT', '/settings/general', { ...brand }));
    notify('品牌與聯絡設定已儲存');
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    brandSaving.value = false;
  }
}

async function saveLegal() {
  legalSaving.value = true;
  try {
    fillGeneral(await api<GeneralSetting>('PUT', '/settings/general', { ...legal }));
    notify('服務條款與私隱政策已儲存');
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    legalSaving.value = false;
  }
}

async function uploadLogo(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (file.size > LOGO_MAX_BYTES) {
    notify(`Logo 檔案太大（${Math.round(file.size / 1024)} KB），上限 400 KB`, true);
    return;
  }
  try {
    logoUrl.value = (await api<{ logoUrl: string | null }>('PUT', '/settings/logo', { image: await readAsDataUrl(file) })).logoUrl;
    notify('Logo 已更新（即時生效）');
  } catch (e) {
    notify((e as Error).message, true);
  }
}

async function removeLogo() {
  const ok = await ask({
    title: '移除 Logo',
    text: '移除後公開頁面會改為顯示文字標題「MasterDriver」。',
    confirm: '確定移除',
    danger: true,
  });
  if (ok === null) return;
  try {
    logoUrl.value = (await api<{ logoUrl: string | null }>('DELETE', '/settings/logo')).logoUrl;
    notify('Logo 已移除（即時生效）');
  } catch (e) {
    notify((e as Error).message, true);
  }
}

// --------------------------------------------------------- SEO
interface SiteSeo {
  canonicalOrigin: string;
  googleVerification: string;
  bingVerification: string;
  baiduVerification: string;
  baiduTongjiId: string;
  allowIndexing: boolean;
  sitemapEnabled: boolean;
}
interface PageSeo {
  title: string;
  description: string;
  keywords: string;
  shareImageUrl: string;
}
interface Seo {
  site: SiteSeo;
  pages: Record<'HOME' | 'PROFILE', PageSeo>;
}
const PAGE_LABEL = { HOME: '官網首頁', PROFILE: '司機名片頁（範本）' } as const;

const seoSite = reactive<SiteSeo>({
  canonicalOrigin: '',
  googleVerification: '',
  bingVerification: '',
  baiduVerification: '',
  baiduTongjiId: '',
  allowIndexing: false,
  sitemapEnabled: false,
});
const seoPages = reactive<Record<'HOME' | 'PROFILE', PageSeo>>({
  HOME: { title: '', description: '', keywords: '', shareImageUrl: '' },
  PROFILE: { title: '', description: '', keywords: '', shareImageUrl: '' },
});

const seoSiteSaved = ref('');
const seoPagesSaved = reactive<Record<'HOME' | 'PROFILE', string>>({ HOME: '', PROFILE: '' });
const seoSiteSaving = ref(false);
const seoPageSaving = reactive<Record<'HOME' | 'PROFILE', boolean>>({ HOME: false, PROFILE: false });
const seoSiteDirty = computed(() => seoSiteSaved.value !== '' && JSON.stringify(seoSite) !== seoSiteSaved.value);
const isSeoPageDirty = (key: 'HOME' | 'PROFILE') => seoPagesSaved[key] !== '' && JSON.stringify(seoPages[key]) !== seoPagesSaved[key];

function fillSeo(seo: Seo) {
  Object.assign(seoSite, seo.site);
  seoSiteSaved.value = JSON.stringify(seoSite);
  for (const key of ['HOME', 'PROFILE'] as const) {
    const { title, description, keywords, shareImageUrl } = seo.pages[key];
    Object.assign(seoPages[key], { title, description, keywords, shareImageUrl });
    seoPagesSaved[key] = JSON.stringify(seoPages[key]);
  }
}

function resetSeoSite() {
  if (!seoSiteSaved.value) return;
  Object.assign(seoSite, JSON.parse(seoSiteSaved.value));
}

function resetSeoPage(key: 'HOME' | 'PROFILE') {
  if (!seoPagesSaved[key]) return;
  Object.assign(seoPages[key], JSON.parse(seoPagesSaved[key]));
}

async function saveSeoSite() {
  if (seoSite.allowIndexing && !seoSite.canonicalOrigin) {
    notify('開放收錄前，請先填寫正式網域', true);
    return;
  }
  seoSiteSaving.value = true;
  try {
    fillSeo(await api<Seo>('PUT', '/seo/site', { ...seoSite }));
    notify('網站 SEO 設定已儲存');
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    seoSiteSaving.value = false;
  }
}

async function saveSeoPage(key: 'HOME' | 'PROFILE') {
  seoPageSaving[key] = true;
  try {
    fillSeo(await api<Seo>('PUT', `/seo/pages/${key}`, { ...seoPages[key] }));
    notify(`「${PAGE_LABEL[key]}」已儲存`);
  } catch (e) {
    notify((e as Error).message, true);
  } finally {
    seoPageSaving[key] = false;
  }
}

const loadError = ref('');
async function loadAll() {
  loadError.value = '';
  try {
    const [general, logo, seo] = await Promise.all([
      api<GeneralSetting>('GET', '/settings/general'),
      api<{ logoUrl: string | null }>('GET', '/settings/logo'),
      api<Seo>('GET', '/seo'),
    ]);
    fillGeneral(general);
    logoUrl.value = logo.logoUrl;
    fillSeo(seo);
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
        <h1>品牌與網站</h1>
        <p class="page-head__desc">管理平台 Logo、升級入口、客服聯絡方式、條款內容與搜尋引擎 SEO。</p>
      </div>
    </div>

    <div class="mt-tabs" role="tablist" aria-label="品牌與網站分類">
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

    <!-- Tab 1: 品牌與聯絡 -->
    <template v-if="tab === 'brand'">
      <section class="mt-card">
        <div class="mt-card-head">
          <div>
            <h2>Logo</h2>
            <p>顯示在平台首頁、登入頁和搶單頁的頁首；未上傳時顯示文字「MasterDriver」。</p>
          </div>
          <span class="mt-instant-tag">即時生效</span>
        </div>
        <div class="row">
          <img v-if="logoUrl" class="site-settings__logo" :src="logoUrl" alt="目前的 Logo" />
          <span v-else class="hint">尚未上傳</span>
          <label class="button secondary site-settings__upload">
            {{ logoUrl ? '更換 Logo' : '上傳 Logo' }}
            <input type="file" accept="image/png,image/jpeg,image/webp" @change="uploadLogo" />
          </label>
          <button v-if="logoUrl" class="button secondary" type="button" @click="removeLogo">移除</button>
        </div>
        <p class="hint" style="margin: 0">PNG、JPG 或 WebP，400 KB 以內；建議使用透明背景的 PNG，高度至少 96 px。</p>
      </section>

      <form class="mt-card" @submit.prevent="saveBrand">
        <div class="mt-card-head">
          <div>
            <h2>升級入口與客服聯絡</h2>
            <p>修改後需按「儲存」才會更新至所有頁面。</p>
          </div>
        </div>
        <label class="field">
          Master Travel 預約演示連結（所有升級提示與預設廣告均連至此處）
          <input v-model="brand.upgradeUrl" class="input" placeholder="https://" />
        </label>
        <div class="mt-grid-2">
          <label class="field">客服微信號<input v-model="brand.supportWechatId" class="input" /></label>
          <label class="field">客服 WhatsApp 號碼<input v-model="brand.supportWhatsapp" class="input" placeholder="+852 …" /></label>
        </div>
        <div class="mt-save-bar">
          <span v-if="brandDirty" class="mt-save-bar__dirty">有未儲存的修改</span>
          <span v-else-if="generalMeta" class="mt-save-bar__meta">
            最後修改：{{ dateTime(generalMeta.updatedAt) }} {{ generalMeta.updatedBy ?? '' }}
          </span>
          <div class="mt-save-bar__actions">
            <button v-if="brandDirty" type="button" class="button secondary" @click="Object.assign(brand, brandSaved)">還原</button>
            <button type="submit" class="button" :disabled="brandSaving || !brandDirty">{{ brandSaving ? '儲存中…' : '儲存' }}</button>
          </div>
        </div>
      </form>
    </template>

    <!-- Tab 2: 服務條款與私隱 -->
    <template v-else-if="tab === 'legal'">
      <form class="mt-card" @submit.prevent="saveLegal">
        <div class="mt-card-head">
          <div>
            <h2>服務條款與私隱政策</h2>
            <p>修改涉及兩地個人資料與平台服務費時，請先經律師審閱。</p>
          </div>
        </div>
        <div class="mt-grid-2">
          <label class="field">服務條款<textarea v-model="legal.termsText" class="input site-settings__text" /></label>
          <label class="field">私隱政策<textarea v-model="legal.privacyText" class="input site-settings__text" /></label>
        </div>
        <div class="mt-save-bar">
          <span v-if="legalDirty" class="mt-save-bar__dirty">有未儲存的修改</span>
          <span v-else-if="generalMeta" class="mt-save-bar__meta">
            最後修改：{{ dateTime(generalMeta.updatedAt) }} {{ generalMeta.updatedBy ?? '' }}
          </span>
          <div class="mt-save-bar__actions">
            <button v-if="legalDirty" type="button" class="button secondary" @click="Object.assign(legal, legalSaved)">還原</button>
            <button type="submit" class="button" :disabled="legalSaving || !legalDirty">{{ legalSaving ? '儲存中…' : '儲存條款' }}</button>
          </div>
        </div>
      </form>
    </template>

    <!-- Tab 3: SEO -->
    <template v-else>
      <div class="mt-banner is-info">
        <span>搶單頁、乘客確認頁、拼車、特價車、司機端、後台和 API 含行程或帳號資料，<strong>一律不讓搜尋引擎收錄</strong>。開放收錄後僅首頁與司機自願公開的名片頁（不含電話）會被收錄。Facebook、WhatsApp 連結預覽不受此處影響。</span>
      </div>

      <form class="mt-card" @submit.prevent="saveSeoSite">
        <h2>網站設定</h2>
        <label class="row"><input v-model="seoSite.allowIndexing" type="checkbox" /> 開放搜尋引擎收錄（確認網域後才開啟）</label>
        <label class="row"><input v-model="seoSite.sitemapEnabled" type="checkbox" /> 提供 sitemap（正式網域 + /sitemap.xml）</label>
        <label class="field">正式網域<input v-model="seoSite.canonicalOrigin" class="input" placeholder="https://example.com（結尾不要加 /）" /></label>
        <div class="mt-grid-2">
          <label class="field">Google 驗證碼<input v-model="seoSite.googleVerification" class="input" /></label>
          <label class="field">Bing 驗證碼<input v-model="seoSite.bingVerification" class="input" /></label>
          <label class="field">百度驗證碼<input v-model="seoSite.baiduVerification" class="input" /></label>
          <label class="field">百度統計 ID<input v-model="seoSite.baiduTongjiId" class="input" /></label>
        </div>
        <p class="hint" style="margin: 0">只填驗證碼或 ID 本身，不要貼整段程式碼。Google Analytics 在內地無法使用，統計改用百度統計。</p>
        <div class="mt-save-bar">
          <span v-if="seoSiteDirty" class="mt-save-bar__dirty">有未儲存的修改</span>
          <span v-else class="mt-save-bar__meta">修改後按「儲存網站設定」生效</span>
          <div class="mt-save-bar__actions">
            <button v-if="seoSiteDirty" type="button" class="button secondary" :disabled="seoSiteSaving" @click="resetSeoSite">還原</button>
            <button class="button" type="submit" :disabled="seoSiteSaving || !seoSiteDirty">
              {{ seoSiteSaving ? '儲存中…' : '儲存網站設定' }}
            </button>
          </div>
        </div>
      </form>

      <div class="mt-grid-2">
        <form v-for="key in (['HOME', 'PROFILE'] as const)" :key="key" class="mt-card" @submit.prevent="saveSeoPage(key)">
          <h2>{{ PAGE_LABEL[key] }}</h2>
          <p v-if="key === 'PROFILE'" class="hint" style="margin: 0">可用變數：{司機} {路線} {車型} {地區}。</p>
          <label class="field">標題<input v-model="seoPages[key].title" class="input" maxlength="120" /></label>
          <label class="field">描述<textarea v-model="seoPages[key].description" class="input" rows="3" maxlength="300" /></label>
          <label class="field">關鍵字（以逗號分隔）<input v-model="seoPages[key].keywords" class="input" maxlength="200" placeholder="跨境包車, 中港車, 深圳灣接送" /></label>
          <label class="field">分享圖網址<input v-model="seoPages[key].shareImageUrl" class="input" placeholder="https://" /></label>
          <div class="mt-save-bar">
            <span v-if="isSeoPageDirty(key)" class="mt-save-bar__dirty">有未儲存的修改</span>
            <span v-else class="mt-save-bar__meta">已同步</span>
            <div class="mt-save-bar__actions">
              <button v-if="isSeoPageDirty(key)" type="button" class="button secondary" :disabled="seoPageSaving[key]" @click="resetSeoPage(key)">還原</button>
              <button class="button" type="submit" :disabled="seoPageSaving[key] || !isSeoPageDirty(key)">
                {{ seoPageSaving[key] ? '儲存中…' : '儲存' }}
              </button>
            </div>
          </div>
        </form>
      </div>
    </template>
  </section>
</template>

<style scoped>
.site-settings__logo {
  max-height: 64px;
  max-width: 240px;
}

.site-settings__upload {
  cursor: pointer;
}

.site-settings__upload input {
  display: none;
}

.site-settings__text {
  min-height: 260px;
  resize: vertical;
}
</style>
