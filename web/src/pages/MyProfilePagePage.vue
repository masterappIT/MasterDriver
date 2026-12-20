<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { api, apiFetch, errorText } from '../api';
import { copyText, inWeChat } from '../device';
import { canShareUrl, mediaUrl, shareUrl } from '../native';
import PageBack from '../components/PageBack.vue';
import AppIcon from '../components/AppIcon.vue';
import GroupText from '../components/GroupText.vue';
import PhotoCrop from '../components/PhotoCrop.vue';
import NameCardSheet from '../components/NameCardSheet.vue';
import { EN_INTRO_PRESETS, type PublicLocale } from '@masterdriver/shared/i18n-terms';
import { language, t } from '../i18n';
import { plateKind } from '../format';
import { toast } from '../toast';

interface MyPage {
  code: string;
  /** From the driver profile, as the public page shows it. */
  name: string | null;
  vehicleType: string | null;
  seats: number | null;
  color: string | null;
  plateType: 'SINGLE' | 'DUAL' | 'TRIPLE' | null;
  /** Where their plates are from (「香港」「粵Z」), never the numbers: for the 名片圖. */
  plateRegions: string[];
  url: string;
  /** A few lines about the driver and the link, to paste where the page is shared. */
  shareText: string;
  shareByLocale?: Record<PublicLocale, { url: string; text: string }>;
  published: boolean;
  /** 接受線上預約: toggle the web booking form while keeping the page visible. */
  acceptingBookings: boolean;
  /** 讓搜尋引擎找到我 (2026-10-22). */
  searchable: boolean;
  /** 下架 by the platform after a complaint; it cannot be published until restored. */
  blocked: { at: string; reason: string } | null;
  hasDriverProfile: boolean;
  intro: string;
  enName?: string;
  enIntro?: string;
  routes: string[];
  languages: string[];
  regions: string[];
  wechatId: string | null;
  whatsapp: string | null;
  photos: { id: string; url: string }[];
  completedTrips: number;
  photoLimit: number;
  photosAvailable: boolean;
}

const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const COMMON_LANGUAGES = ['粵語', '普通話', 'English'];

/** The driver edits their own 名片頁 here. Lists are typed one item per line. */
const page = ref<MyPage | null>(null);
const error = ref('');
const busy = ref(false);
const picker = ref<HTMLInputElement | null>(null);
/** The photo just picked, while the driver places it in the frame. */
const cropping = ref<File | null>(null);
/** 名片圖: the square picture with the QR code, made on the phone when asked for. */
const nameCardOpen = ref(false);
/** 名片圖: the car's type and colour in the text; its plates and seats go in the band under the photo. */
const vehicleSummary = computed(() => [page.value?.vehicleType, page.value?.color].filter(Boolean).join('・') || null);
const plateLabel = computed(() => {
  const shown = page.value;
  if (!shown) return null;
  return [plateKind(shown), shown.seats ? `${shown.seats}座` : ''].filter(Boolean).join('・') || null;
});
/** Target language for the outgoing link, share copy and QR card (isolated from the driver app UI). */
const shareLang = ref<PublicLocale>(language.value);
const SHARE_LANGS: { value: PublicLocale; label: string }[] = [
  { value: 'zh-Hant', label: '繁體' },
  { value: 'zh-Hans', label: '简体' },
  { value: 'en', label: 'English' },
];
const activeShare = computed(() => {
  const shown = page.value;
  if (!shown) return { url: '', text: '' };
  return shown.shareByLocale?.[shareLang.value] ?? { url: `${shown.url}?lang=${shareLang.value}`, text: shown.shareText };
});

const form = reactive({ intro: '', enName: '', enIntro: '', languages: [] as string[], otherLanguages: '', wechatId: '', whatsapp: '' });

/**
 * The page opens on sharing: the content and the photos are folded into one line each, and open
 * by themselves only while nothing is filled in yet. Saving folds the content again.
 */
const contentOpen = ref(false);
const photosOpen = ref(false);
const contentSummary = computed(() => {
  const shown = page.value;
  if (!shown) return '';
  const parts = [
    shown.intro ? '介紹' : '',
    shown.enIntro || shown.enName ? '英文版' : '',
    shown.languages.length ? `${shown.languages.length} 種語言` : '',
    shown.wechatId ? '微信號' : '',
    shown.whatsapp ? 'WhatsApp' : '',
  ].filter(Boolean);
  return parts.length ? parts.join('、') : '還沒填寫';
});

const lines = (text: string) => text.split(/\n|、|,|，/).map((item) => item.trim()).filter(Boolean);

function toggleLanguage(language: string) {
  form.languages = form.languages.includes(language) ? form.languages.filter((item) => item !== language) : [...form.languages, language];
}

function fill(loaded: MyPage) {
  page.value = loaded;
  form.intro = loaded.intro;
  form.enName = loaded.enName ?? '';
  form.enIntro = loaded.enIntro ?? '';
  form.languages = loaded.languages.filter((language) => COMMON_LANGUAGES.includes(language));
  form.otherLanguages = loaded.languages.filter((language) => !COMMON_LANGUAGES.includes(language)).join('、');
  form.wechatId = loaded.wechatId ?? '';
  form.whatsapp = loaded.whatsapp ?? '';
}

async function save(published?: boolean) {
  error.value = '';
  busy.value = true;
  try {
    const wasEditing = published === undefined;
    fill(
      await api<MyPage>('PUT', '/me/profile-page', {
        intro: form.intro,
        enName: form.enName,
        enIntro: form.enIntro,
        // 常走路線 and 服務地區 are no longer asked for or shown; what was saved is left as it is.
        routes: page.value?.routes ?? [],
        regions: page.value?.regions ?? [],
        languages: [...form.languages, ...lines(form.otherLanguages)],
        wechatId: form.wechatId,
        whatsapp: form.whatsapp,
        ...(published === undefined ? {} : { published }),
      }),
    );
    if (wasEditing) contentOpen.value = false;
    toast(published === true ? '已公開，乘客可以打開了' : published === false ? '已改為不公開' : '已儲存');
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}

/**
 * 讓搜尋引擎找到我: saved at once, apart from the page's words. Off by default: the page shows the
 * driver's phones, and being found by strangers is the driver's choice.
 */
async function setAcceptingBookings(acceptingBookings: boolean) {
  error.value = '';
  busy.value = true;
  try {
    fill(await api<MyPage>('PUT', '/me/profile-page', { acceptingBookings }));
    toast(acceptingBookings ? '已開啟線上預約' : '已暫停線上預約，名片與聯絡方式仍保持顯示');
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}

async function setSearchable(searchable: boolean) {
  error.value = '';
  busy.value = true;
  try {
    fill(await api<MyPage>('PUT', '/me/profile-page', { searchable }));
    toast(searchable ? '已打開，搜尋引擎之後可以找到你的名片頁' : '已關閉，搜尋引擎不會再收錄你的名片頁');
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}

/** A picked photo is placed in the 4:3 frame first; what is uploaded is the framed part. */
function picked(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  error.value = '';
  cropping.value = file;
}

function cropFailed() {
  cropping.value = null;
  error.value = t('這張圖片打不開，請換一張 JPG 或 PNG 照片。');
}

async function upload(image: Blob) {
  cropping.value = null;
  busy.value = true;
  try {
    if (image.size > PHOTO_MAX_BYTES) throw new Error('圖片太大，上限 5 MB');
    const response = await apiFetch('POST', '/me/profile-page/photos', { headers: { 'content-type': image.type || 'image/jpeg' }, body: image });
    const updated = (await response.json()) as MyPage;
    if (page.value) page.value.photos = updated.photos;
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}

async function removePhoto(id: string) {
  if (!confirm(t('確定刪除這張照片？'))) return;
  try {
    const updated = await api<MyPage>('DELETE', `/me/profile-page/photos/${id}`);
    if (page.value) page.value.photos = updated.photos;
  } catch (e) {
    error.value = errorText(e);
  }
}

/** The link with a few lines saying whose page it is, or the link alone. */
async function copyShare() {
  if (!page.value) return;
  toast((await copyText(activeShare.value.text)) ? '已複製名片文字和連結，到群裡或聊天長按貼上' : '複製失敗，請長按文字自行複製');
}

/**
 * The phone's own share menu with the link alone: picking WeChat there sends a card with this
 * page's picture and words, which pasting a link into WeChat never does. WeChat's own browser has
 * no share menu, so there it says how to open the page in the phone's browser instead.
 */
const canShare = canShareUrl();
const shareHint = ref(false);
async function sharePage() {
  if (!page.value) return;
  if (inWeChat || !canShare) {
    shareHint.value = true;
    return;
  }
  const outcome = await shareUrl(activeShare.value.url);
  if (outcome === 'failed') await copyLink();
}

async function copyLink() {
  if (!page.value) return;
  toast((await copyText(activeShare.value.url)) ? '已複製名片頁連結' : '複製失敗，請長按連結自行複製');
}

onMounted(async () => {
  try {
    fill(await api<MyPage>('GET', '/me/profile-page'));
    contentOpen.value = contentSummary.value === '還沒填寫';
    photosOpen.value = Boolean(page.value?.photosAvailable && !page.value.photos.length);
  } catch (e) {
    error.value = errorText(e);
  }
});
</script>

<template>
  <div class="page my-page">
    <!-- Opened from 首頁, 我的, 等我報價, the guide and the share page: 返回 goes back to whichever it was. -->
    <PageBack :title="t('我的名片頁')" fallback="/app/me" history />
    <div v-if="error" class="notice error">{{ error }}</div>
    <RouterLink class="my-page__guide" to="/guide/profile-page">{{ t('名片頁可以做什麼？連結放在哪裡？看教學') }}</RouterLink>

    <template v-if="page">
      <section class="card">
        <div class="my-page__head">
          <span class="my-page__state" :class="{ 'my-page__state--on': page.published }">{{ page.blocked ? t('已被下架') : page.published ? t('已公開') : t('未公開') }}</span>
          <span class="hint">{{ page.published ? t('有連結的人都打得開') : t('現在只有你看得到') }}</span>
        </div>
        <div v-if="page.blocked" class="notice error">
          {{ t(`平台收到投訴後下架了你的名片頁，原因：${page.blocked.reason}。修改內容後請聯絡客服恢復，恢復前不能公開。`) }}
          <RouterLink to="/support">{{ t('聯絡客服') }}</RouterLink>
        </div>
        <div class="my-page__lang-bar">
          <span class="my-page__lang-label">{{ t('發送語言') }}</span>
          <div class="segment my-page__lang-segment" role="group" :aria-label="t('發送語言')">
            <button
              v-for="item in SHARE_LANGS"
              :key="item.value"
              type="button"
              :aria-pressed="shareLang === item.value"
              @click="shareLang = item.value"
            >
              {{ item.label }}
            </button>
          </div>
        </div>
        <GroupText :text="activeShare.text" verbatim :link-note="t('藍色是你的名片頁連結，會和文字一起複製')" />
        <template v-if="canShare || inWeChat">
          <button class="button block my-page__share" type="button" @click="sharePage">{{ t('分享名片頁') }}</button>
          <p v-if="shareHint" class="my-page__share-hint">{{ t('在微信裡不能直接分享卡片：點右上角「…」→「在瀏覽器打開」，再按「分享名片頁」。') }}</p>
        </template>
        <div class="my-page__actions">
          <button class="button" :class="{ secondary: canShare || inWeChat }" type="button" @click="copyShare">{{ t('複製名片') }}</button>
          <RouterLink class="button secondary" :to="`/p/${page.code}?lang=${shareLang}`">{{ t('預覽') }}</RouterLink>
        </div>
        <button class="my-page__link-only" type="button" @click="copyLink">{{ t('只複製連結') }}</button>
        <!-- For where a link shows no preview: WeChat, 朋友圈, 小紅書. -->
        <button class="button secondary block my-page__name-card" type="button" @click="nameCardOpen = true">{{ t('做成名片圖') }}</button>
        <p v-if="!page.hasDriverProfile" class="my-page__notice">{{ t('公開之前，請先在「我的」填寫司機資料（姓名、車型）。') }}</p>
        <p class="hint my-page__from">{{ t('姓名、車型、電話取自司機資料，公開後名片頁會顯示你的港澳和內地號碼。完成單數由系統計算。') }}</p>
      </section>

      <details class="card my-page__fold" :open="contentOpen" @toggle="contentOpen = ($event.target as HTMLDetailsElement).open">
        <summary>
          <span class="my-page__fold-text">
            <strong>{{ t('名片內容') }}</strong>
            <span class="hint">{{ t(contentSummary) }}</span>
          </span>
          <AppIcon name="chevron" class="my-page__fold-arrow" />
        </summary>
      <form @submit.prevent="save()">
        <label class="line-field">
          <span>{{ t('介紹自己') }}</span>
          <textarea v-model="form.intro" class="line-input" maxlength="500" :placeholder="t('例如：十年跨境接送經驗，準時、車廂整潔')" />
        </label>
        <label class="line-field">
          <span>{{ t('英文稱呼（選填，給外語客看）') }}</span>
          <input v-model="form.enName" class="line-input" maxlength="60" :placeholder="t('例如：Mr. Chan')" />
        </label>
        <div class="line-field">
          <span>{{ t('英文介紹（選填，給外語客看）') }}</span>
          <div class="chips my-page__languages">
            <button
              v-for="preset in EN_INTRO_PRESETS"
              :key="preset.id"
              class="chip"
              :class="{ 'chip--on': form.enIntro === preset.text }"
              type="button"
              @click="form.enIntro = preset.text"
            >
              {{ t(preset.label) }}
            </button>
          </div>
          <textarea v-model="form.enIntro" class="line-input" maxlength="500" :placeholder="t('可點上方範本一鍵填入，再依需要微調')" />
        </div>
        <div class="line-field">
          <span>{{ t('會說的語言') }}</span>
          <div class="chips my-page__languages">
            <button
              v-for="language in COMMON_LANGUAGES"
              :key="language"
              class="chip"
              :class="{ 'chip--on': form.languages.includes(language) }"
              type="button"
              :aria-pressed="form.languages.includes(language)"
              @click="toggleLanguage(language)"
            >
              {{ t(language) }}
            </button>
          </div>
          <input v-model="form.otherLanguages" class="line-input" :aria-label="t('其他語言')" :placeholder="t('其他語言（選填）')" />
        </div>
        <label class="line-field">
          <span>{{ t('微信號（選填）') }}</span>
          <input v-model="form.wechatId" class="line-input" maxlength="60" />
        </label>
        <label class="line-field">
          <span>{{ t('WhatsApp 號碼（選填）') }}</span>
          <input v-model="form.whatsapp" class="line-input" maxlength="30" placeholder="+852 …" />
        </label>
        <p class="hint">{{ t('微信號和 WhatsApp：公開後顯示在名片頁；不公開時，和你有單往來的司機也看得到。') }}</p>
        <button class="button block" type="submit" :disabled="busy">{{ t('儲存') }}</button>
      </form>
      </details>

      <details class="card my-page__fold" :open="photosOpen" @toggle="photosOpen = ($event.target as HTMLDetailsElement).open">
        <summary>
          <span class="my-page__fold-text">
            <strong>{{ t('車輛照片') }}</strong>
            <span class="hint">{{ page.photos.length > page.photoLimit ? t(`只會顯示最新的 ${page.photoLimit} 張，請刪除其餘的`) : page.photos.length ? t('已上傳') : t(`還沒有照片，可以放 ${page.photoLimit} 張`) }}</span>
          </span>
          <AppIcon name="chevron" class="my-page__fold-arrow" />
        </summary>
        <p v-if="!page.photosAvailable" class="muted">{{ t('暫時無法上傳照片。') }}</p>
        <div class="my-page__photos">
          <div v-for="photo in page.photos" :key="photo.id" class="my-page__photo">
            <img :src="mediaUrl(photo.url)" :alt="t('車輛照片')" />
            <button class="my-page__remove" type="button" :aria-label="t('刪除這張照片')" @click="removePhoto(photo.id)">
              <AppIcon name="close" :size="16" />
            </button>
          </div>
          <button
            v-if="page.photosAvailable && page.photos.length < page.photoLimit"
            class="my-page__add"
            type="button"
            :disabled="busy"
            @click="picker?.click()"
          >
            <AppIcon name="add" :size="24" />
            <span>{{ t('加照片') }}</span>
          </button>
        </div>
        <input ref="picker" class="my-page__picker" type="file" accept="image/*" @change="picked" />
        <PhotoCrop v-if="cropping" :file="cropping" @done="upload" @cancel="cropping = null" @failed="cropFailed" />
        <p class="hint">{{ t('只放一張自己車輛的照片，不要拍到他人車牌；要換請先刪除現有的。你接單後，乘客在確認頁也看得到，方便認車。') }}</p>
      </details>

      <section class="card">
        <label class="my-page__switch">
          <span>
            {{ t('接受線上預約') }}
            <small>
              {{
                page.acceptingBookings
                  ? t('開啟中：乘客可在名片頁直接提交詢價表單。')
                  : t('已暫停：仍顯示名片與聯絡方式，隱藏網頁預約表單。')
              }}
            </small>
          </span>
          <input
            class="switch"
            type="checkbox"
            :checked="page.acceptingBookings"
            :disabled="busy"
            @change="setAcceptingBookings(($event.target as HTMLInputElement).checked)"
          />
        </label>
        <hr class="my-page__switch-divider" />
        <label class="my-page__switch">
          <span>
            {{ t('讓 Google、百度找到我的名片頁') }}
            <small>
              {{
                page.published
                  ? t('打開後，名片頁的姓名、車型、語言和介紹可能出現在搜尋結果；電話不會放進搜尋結果。平台開放收錄後才生效，搜尋引擎收錄要幾天到幾星期。')
                  : t('名片頁公開後才可以打開。')
              }}
            </small>
          </span>
          <input
            class="switch"
            type="checkbox"
            :checked="page.searchable"
            :disabled="busy || !page.published || Boolean(page.blocked)"
            @change="setSearchable(($event.target as HTMLInputElement).checked)"
          />
        </label>
      </section>

      <button v-if="!page.published" class="button block large" type="button" :disabled="busy || !page.hasDriverProfile || Boolean(page.blocked)" @click="save(true)">
        {{ t('儲存並公開') }}
      </button>
      <button v-else class="my-page__unpublish" type="button" :disabled="busy" @click="save(false)">{{ t('改為不公開') }}</button>
    </template>

    <NameCardSheet
      v-if="nameCardOpen && page"
      v-model:locale="shareLang"
      :name="page.name ?? t('司機')"
      :en-name="page.enName ?? ''"
      :vehicle-type="page.vehicleType"
      :color="page.color"
      :seats="page.seats"
      :plate-type="page.plateType"
      :vehicle="vehicleSummary"
      :languages="page.languages"
      :plate-regions="page.plateRegions"
      :plate-label="plateLabel"
      :contacts="{ whatsapp: Boolean(page.whatsapp), wechat: Boolean(page.wechatId), phone: true }"
      :completed-trips="page.completedTrips"
      :photo-url="page.photos[0]?.url ?? null"
      :url="page.url"
      :published="page.published"
      @close="nameCardOpen = false"
    />
  </div>
</template>

<style scoped>
.my-page__switch-divider {
  border: 0;
  border-top: 1px solid var(--color-divider);
  margin: var(--space-md) 0;
}
.my-page__lang-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
  margin-bottom: var(--space-md);
}
.my-page__lang-label {
  color: var(--color-text-secondary);
  font-size: var(--font-label);
  font-weight: 600;
  white-space: nowrap;
}
.my-page__lang-segment {
  flex: 1;
  max-width: 240px;
}
.my-page__switch {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-md);
  min-height: 48px;
  font-weight: 600;
}
.my-page__switch > span {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.my-page__switch small {
  margin-top: 2px;
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
  font-weight: 400;
  line-height: 1.5;
}
.my-page__name-card {
  margin-top: var(--space-md);
}

.my-page__guide {
  display: block;
  margin: 0 var(--space-xs) var(--space-md);
  font-size: var(--font-label);
  font-weight: 600;
}
.my-page__head {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  margin-bottom: var(--space-sm);
}
.my-page__state {
  padding: 2px var(--space-sm);
  border-radius: var(--radius-pill);
  background: var(--color-divider);
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
  font-weight: 700;
}
.my-page__state--on {
  background: var(--status-confirmed-tint);
  color: var(--status-confirmed);
}
.my-page__share {
  margin-bottom: var(--space-sm);
}
.my-page__share-hint {
  margin: 0 0 var(--space-sm);
  padding: var(--space-sm) var(--space-md);
  border-radius: var(--radius-input);
  background: var(--color-gold-tint);
  color: var(--color-gold-ink);
  font-size: var(--font-label);
  line-height: 1.5;
}
.my-page__actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-sm);
}
.my-page__link-only {
  display: block;
  margin: var(--space-sm) auto 0;
  min-height: 44px;
  padding: 0 var(--space-lg);
  border: none;
  background: none;
  color: var(--color-primary);
  font: inherit;
  font-size: var(--font-label);
  font-weight: 600;
  cursor: pointer;
}
.my-page__notice {
  margin: var(--space-md) 0 0;
  color: var(--color-gold-ink);
  font-size: var(--font-label);
}
.my-page__from {
  margin: var(--space-md) 0 0;
}
.my-page__fold summary {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  cursor: pointer;
  list-style: none;
}
.my-page__fold summary::-webkit-details-marker {
  display: none;
}
.my-page__fold[open] summary {
  margin-bottom: var(--space-md);
}
.my-page__fold-text {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
}
.my-page__fold-arrow {
  color: var(--color-text-muted);
  transition: transform 0.15s;
}
.my-page__fold[open] .my-page__fold-arrow {
  transform: rotate(90deg);
}
.my-page__languages {
  margin: var(--space-sm) 0 var(--space-xs);
}
.my-page__photos {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--space-sm);
  margin-bottom: var(--space-md);
}
.my-page__photo {
  position: relative;
}
.my-page__photo img,
.my-page__add {
  display: block;
  width: 100%;
  aspect-ratio: 4 / 3;
  border-radius: var(--radius-input);
}
.my-page__photo img {
  object-fit: cover;
  background: var(--color-divider);
}
.my-page__remove {
  position: absolute;
  top: 4px;
  right: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: rgba(20, 32, 51, 0.6);
  color: var(--color-on-primary);
  cursor: pointer;
}
.my-page__add {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  border: 1.5px dashed var(--color-border);
  background: transparent;
  color: var(--color-primary);
  font: inherit;
  font-size: var(--font-caption);
  font-weight: 600;
  cursor: pointer;
}
.my-page__picker {
  display: none;
}
.my-page__unpublish {
  display: block;
  margin: 0 auto;
  min-height: 44px;
  padding: 0 var(--space-xl);
  border: none;
  background: none;
  color: var(--color-text-secondary);
  font: inherit;
  cursor: pointer;
}
</style>
