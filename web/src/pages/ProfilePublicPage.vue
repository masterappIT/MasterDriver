<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, reactive, ref, watchEffect } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { formatPassengerPhone, isValidPassengerPhone, passengerPhoneErrorText } from '@masterdriver/shared/phone';
import {
  formatColorForLocale,
  formatDriverDisplayName,
  formatPlateKindForLocale,
  formatSeatsForLocale,
  formatSpokenLanguagesLine,
  formatVehicleTermForLocale,
} from '@masterdriver/shared/i18n-terms';
import { api, errorText } from '../api';
import AppIcon from '../components/AppIcon.vue';
import BrandMark from '../components/BrandMark.vue';
import ContactLines from '../components/ContactLines.vue';
import { fromLocalInput, plateKind, toLocalInput } from '../format';
import PageBack from '../components/PageBack.vue';
import PhoneField from '../components/PhoneField.vue';
import PhotoLightbox from '../components/PhotoLightbox.vue';
import PublicLanguage from '../components/PublicLanguage.vue';
import { activeLocale, isEnglish, t } from '../i18n';
import { mediaUrl } from '../native';
import LinkProblem from '../components/LinkProblem.vue';

interface Page {
  code: string;
  name: string | null;
  enName?: string;
  vehicleType: string | null;
  seats: number | null;
  color: string | null;
  plateType?: 'SINGLE' | 'DUAL' | 'TRIPLE' | null;
  intro: string;
  enIntro?: string;
  languages: string[];
  /** The driver's numbers: the one they sign in with, then their 港澳 and 內地 numbers. */
  phones: string[];
  wechatId: string | null;
  whatsapp: string | null;
  photos: { id: string; url: string }[];
  completedTrips: number;
  published: boolean;
  mine: boolean;
}

/** 名片頁: a driver's own public page. A passenger reads it and may ask for a trip, without an account. */
const route = useRoute();
const router = useRouter();
const code = String(route.params.code);
const page = ref<Page | null>(null);
const error = ref('');
const formError = ref('');
const busy = ref(false);
const photoIndex = ref(0);
const lightboxOpen = ref(false);
/** The booking form, and whether it is on screen (the bottom button hides while it is). */
const formEl = ref<HTMLFormElement | null>(null);
const formInView = ref(false);
let watcher: IntersectionObserver | undefined;
const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
const form = reactive({
  pickupAt: toLocalInput(tomorrow),
  origin: '',
  destination: '',
  passengers: '1',
  luggage: '0',
  /** 接駁 (中途換車) rather than 直達; the driver decides where the cars change. */
  transfer: false,
  /** 往返 (there and back) rather than 直達; returnPickupAt is the way back. */
  roundTrip: false,
  returnPickupAt: '',
  /** 往返 back from or to somewhere else (選填); empty means the way there reversed. */
  returnElsewhere: false,
  returnOrigin: '',
  returnDestination: '',
  passengerName: '',
  // A phone is required so the driver can always reach the passenger and make the trip an order.
  passengerCountry: '+852',
  passengerPhone: '',
  passengerWechat: '',
  notes: '',
});

/** 直達, 往返 or 接駁; 往返 suggests coming back the same day, a few hours later. */
function setMode(mode: 'direct' | 'roundTrip' | 'transfer') {
  form.transfer = mode === 'transfer';
  form.roundTrip = mode === 'roundTrip';
  if (form.roundTrip && !form.returnPickupAt && form.pickupAt) {
    form.returnPickupAt = toLocalInput(new Date(new Date(fromLocalInput(form.pickupAt)).getTime() + 4 * 60 * 60 * 1000));
  }
}

/** Display name, intro and car summary adapted to the active public locale. */
function displayName(shown: Page) {
  const name = formatDriverDisplayName(shown.name, shown.enName, activeLocale());
  return isEnglish() ? name : t(name);
}

function displayIntro(shown: Page) {
  if (isEnglish() && shown.enIntro?.trim()) return shown.enIntro.trim();
  return shown.intro;
}

/** "7座商務車・黑", or "Alphard · 7-Seater · Black · Cross-Border Dual-Plate" in English. */
function vehicleLine(shown: Page) {
  const locale = activeLocale();
  if (locale === 'en') {
    const vehicle = formatVehicleTermForLocale(shown.vehicleType, 'en');
    const seats = formatSeatsForLocale(shown.seats, 'en');
    const seatsPart = seats && !vehicle.toLowerCase().includes(`${shown.seats}-seater`) ? seats : '';
    const color = formatColorForLocale(shown.color, 'en');
    const kind = formatPlateKindForLocale(shown.plateType, 'en');
    return [vehicle, seatsPart, color, kind].filter(Boolean).join(' · ');
  }
  const seats = shown.seats ? `${shown.seats}座` : '';
  return t([shown.vehicleType, shown.vehicleType?.includes(seats) ? '' : seats, shown.color, plateKind(shown)].filter(Boolean).join('・'));
}

function movePhoto(delta: number) {
  const len = page.value?.photos.length ?? 0;
  if (len <= 1) return;
  photoIndex.value = (photoIndex.value + delta + len) % len;
}

function avatarChar(shown: Page) {
  const name = displayName(shown).trim();
  return name ? name.slice(0, 1).toUpperCase() : 'D';
}

async function submit() {
  formError.value = '';
  if (!form.pickupAt) {
    formError.value = t('請選擇時間');
    document.getElementById('booking-pickup')?.focus();
    return;
  }
  if (form.roundTrip && (!form.returnPickupAt || form.returnPickupAt <= form.pickupAt)) {
    formError.value = t('回程的時間要晚於去程');
    document.getElementById('booking-return')?.focus();
    return;
  }
  if (!isValidPassengerPhone(form.passengerCountry, form.passengerPhone)) {
    formError.value = t(passengerPhoneErrorText(form.passengerCountry));
    document.getElementById('booking-phone')?.focus();
    return;
  }
  busy.value = true;
  try {
    const source = typeof route.query.from === 'string' && /^[A-Za-z0-9_-]{1,30}$/.test(route.query.from) ? route.query.from : undefined;
    const submitLocale = activeLocale();
    const sent = await api<{ code: string }>('POST', `/public/profiles/${code}/bookings`, {
      pickupAt: fromLocalInput(form.pickupAt),
      origin: form.origin,
      destination: form.destination,
      passengers: Number(form.passengers),
      luggage: Number(form.luggage),
      transfer: form.transfer,
      roundTrip: form.roundTrip,
      returnPickupAt: form.roundTrip ? fromLocalInput(form.returnPickupAt) : undefined,
      returnOrigin: form.roundTrip && form.returnElsewhere ? form.returnOrigin : undefined,
      returnDestination: form.roundTrip && form.returnElsewhere ? form.returnDestination : undefined,
      passengerName: form.passengerName,
      passengerContact: formatPassengerPhone(form.passengerCountry, form.passengerPhone),
      passengerWechat: form.passengerWechat,
      notes: form.notes,
      source,
      locale: submitLocale,
    });
    await router.push({ path: `/b/${sent.code}`, query: { sent: '1', lang: submitLocale } });
  } catch (e) {
    formError.value = errorText(e);
  } finally {
    busy.value = false;
  }
}

/** The bottom button: bring the form up and put the cursor in its first field. */
function goToForm() {
  formEl.value?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  formEl.value?.querySelector('input')?.focus({ preventScroll: true });
}

watchEffect(() => {
  if (!page.value) return;
  document.title = isEnglish()
    ? `${displayName(page.value)} | MasterDriver`
    : `${t(page.value.name ?? '司機')}｜MasterDriver ${t('司機幫')}`;
});

onMounted(async () => {
  try {
    page.value = await api<Page>('GET', `/public/profiles/${code}`);
  } catch (e) {
    error.value = errorText(e);
  }
  await nextTick();
  if (formEl.value && 'IntersectionObserver' in window) {
    watcher = new IntersectionObserver(([entry]) => (formInView.value = entry.isIntersecting), { threshold: 0.15 });
    watcher.observe(formEl.value);
  }
});
onBeforeUnmount(() => watcher?.disconnect());
</script>

<template>
  <div class="page profile" :class="{ 'has-action-bar': Boolean(page?.published && !formInView) }">
    <div class="profile__top">
      <PageBack fallback="/app/profile-page" history only-in-app />
      <PublicLanguage class="profile__lang" />
    </div>
    <LinkProblem v-if="error && !page" :message="error" next="請向介紹你來的司機要一條新的連結。" />
    <div v-else-if="error" class="notice error">{{ error }}</div>
    <template v-else-if="!page">
      <div class="skeleton profile__skel-hero" />
      <section class="card profile__skel-card">
        <span class="skeleton" style="height: 26px; width: 48%" />
        <span class="skeleton" style="height: 16px; width: 72%" />
        <span class="skeleton" style="height: 16px; width: 92%" />
      </section>
    </template>

    <template v-if="page">
      <div v-if="page.mine && !page.published" class="notice">
        {{ t('這是預覽，只有你看得到。到「我的」裡的「我的名片頁」公開後，乘客才打得開。') }}
      </div>

      <section v-if="page.photos.length" class="profile__carousel">
        <button type="button" class="profile__carousel-main pressable" :aria-label="t('點圖看大圖')" @click="lightboxOpen = true">
          <img
            class="profile__photo"
            :src="mediaUrl(page.photos[photoIndex]?.url ?? page.photos[0].url)"
            :alt="t('車輛照片')"
          />
        </button>
        <button v-if="page.photos.length > 1" type="button" class="profile__carousel-nav profile__carousel-nav--prev pressable" :aria-label="t('上一張')" @click="movePhoto(-1)">
          <AppIcon name="back" :size="18" />
        </button>
        <button v-if="page.photos.length > 1" type="button" class="profile__carousel-nav profile__carousel-nav--next pressable" :aria-label="t('下一張')" @click="movePhoto(1)">
          <AppIcon name="chevron" :size="18" />
        </button>
        <button type="button" class="profile__carousel-count pressable" :aria-label="t('點圖看大圖')" @click="lightboxOpen = true">
          <AppIcon name="zoom" :size="14" />
          <span>{{ photoIndex + 1 }} / {{ page.photos.length }}</span>
        </button>
        <div v-if="page.photos.length > 1" class="profile__carousel-dots" aria-hidden="true">
          <button
            v-for="(photo, i) in page.photos"
            :key="photo.id"
            type="button"
            class="profile__carousel-dot"
            :class="{ 'is-on': i === photoIndex }"
            @click="photoIndex = i"
          />
        </div>
      </section>

      <section class="card">
        <div class="profile__identity">
          <div class="profile__avatar" aria-hidden="true">{{ avatarChar(page) }}</div>
          <div class="profile__identity-text">
            <h1 class="profile__name">{{ displayName(page) }}</h1>
            <p class="profile__car">{{ vehicleLine(page) }}</p>
          </div>
        </div>
        <div v-if="page.completedTrips > 0 || page.languages.length" class="profile__badges">
          <span v-if="page.completedTrips > 0" class="profile__trips">{{ t(`已在 MasterDriver 完成 ${page.completedTrips} 張單`) }}</span>
          <span v-if="page.languages.length" class="profile__lang-pill">
            {{ isEnglish() ? formatSpokenLanguagesLine(page.languages, 'en') : t(formatSpokenLanguagesLine(page.languages, activeLocale())) }}
          </span>
        </div>
        <p v-if="displayIntro(page)" class="profile__intro">{{ isEnglish() && page.enIntro?.trim() ? page.enIntro.trim() : t(page.intro) }}</p>
      </section>

      <section v-if="page.phones.length || page.wechatId || page.whatsapp" class="card">
        <span class="section-label">{{ t('直接聯絡') }}</span>
        <ContactLines :phones="page.phones" :wechat-id="page.wechatId" :whatsapp="page.whatsapp" />
      </section>

      <form v-if="page.published" ref="formEl" class="card profile__form" @submit.prevent="submit">
        <span class="section-label">{{ t('預約行程') }}</span>
        <p class="hint profile__form-hint">{{ t('送出後司機會回覆報價。不用註冊，也不用先付款。') }}</p>
        <div v-if="formError" class="notice error">{{ formError }}</div>
        <label class="line-field">
          <span>{{ form.roundTrip ? t('去程日期時間（香港時間）') : t('日期時間（香港時間）') }}</span>
          <input id="booking-pickup" v-model="form.pickupAt" class="line-input" type="datetime-local" required />
        </label>
        <div class="segment segment--block profile__mode" role="group" :aria-label="t('直達、往返或接駁')">
          <button type="button" :aria-pressed="!form.transfer && !form.roundTrip" @click="setMode('direct')">{{ t('直達') }}</button>
          <button type="button" :aria-pressed="form.roundTrip" @click="setMode('roundTrip')">{{ t('往返') }}</button>
          <button type="button" :aria-pressed="form.transfer" @click="setMode('transfer')">{{ t('接駁') }}</button>
        </div>
        <p v-if="form.transfer" class="hint profile__mode-hint">{{ t('中途換一次車，由兩位司機接送，你只付一個價錢。在哪裡換車由司機安排。') }}</p>
        <template v-if="form.roundTrip">
          <p class="hint profile__mode-hint">{{ t('去程到目的地，回程預設原路回來，一個價錢。') }}</p>
          <label class="line-field">
            <span>{{ t('回程時間（香港時間）') }}</span>
            <input id="booking-return" v-model="form.returnPickupAt" class="line-input" type="datetime-local" :min="form.pickupAt" required />
          </label>
        </template>
        <ol class="route-inputs profile__route">
          <li class="route-inputs__stop route-inputs__stop--origin">
            <input v-model="form.origin" class="line-input" maxlength="120" :aria-label="t('出發地')" :placeholder="t('從哪裡出發，例如：香港國際機場')" required />
          </li>
          <li class="route-inputs__stop route-inputs__stop--destination">
            <input v-model="form.destination" class="line-input" maxlength="120" :aria-label="t('目的地')" :placeholder="t('去哪裡，例如：深圳灣口岸')" required />
          </li>
        </ol>
        <!-- 往返: the way back is the way there reversed unless the passenger says otherwise. -->
        <template v-if="form.roundTrip">
          <button v-if="!form.returnElsewhere" class="chip profile__return-toggle" type="button" @click="form.returnElsewhere = true">
            {{ t('回程地點不同？') }}
          </button>
          <template v-else>
            <span class="section-label">{{ t('回程路線（不填就是原路回來）') }}</span>
            <ol class="route-inputs profile__route">
              <li class="route-inputs__stop route-inputs__stop--origin">
                <input v-model="form.returnOrigin" class="line-input" maxlength="120" :aria-label="t('回程上車地點')" :placeholder="form.destination ? t(`回程從哪裡上車，不填就是 ${form.destination}`) : t('回程從哪裡上車')" />
              </li>
              <li class="route-inputs__stop route-inputs__stop--destination">
                <input v-model="form.returnDestination" class="line-input" maxlength="120" :aria-label="t('回程目的地')" :placeholder="form.origin ? t(`回程去哪裡，不填就是 ${form.origin}`) : t('回程去哪裡')" />
              </li>
            </ol>
          </template>
        </template>
        <div class="profile__load">
          <label class="line-field">
            <span>{{ t('人數') }}</span>
            <input v-model="form.passengers" class="line-input" type="number" min="1" max="60" inputmode="numeric" required />
          </label>
          <label class="line-field">
            <span>{{ t('行李') }}</span>
            <input v-model="form.luggage" class="line-input" type="number" min="0" max="60" inputmode="numeric" />
          </label>
        </div>
        <input v-model.trim="form.passengerName" class="line-input profile__gap" maxlength="40" :aria-label="t('稱呼')" :placeholder="t('怎樣稱呼你，例如：王小姐')" required />
        <div class="line-field">
          <label for="booking-phone">{{ t('你的電話，只有這位司機看得到') }}</label>
          <PhoneField id="booking-phone" v-model:country="form.passengerCountry" v-model:phone="form.passengerPhone" />
        </div>
        <label class="line-field">
          <span>{{ t('微信號（選填）') }}</span>
          <input v-model="form.passengerWechat" class="line-input" maxlength="60" />
        </label>
        <label class="line-field">
          <span>{{ t('備註（選填）') }}</span>
          <textarea v-model="form.notes" class="line-input" maxlength="500" :placeholder="t('例如：航班號碼、需要兒童座椅')" />
        </label>
        <button class="button block large" type="submit" :disabled="busy">{{ t('送出預約') }}</button>
      </form>

      <footer class="profile__footer hint">
        <p>{{ t('這是司機自己的頁面。MasterDriver 不審核司機，也不擔保服務；車費和行程由你和司機自行約定，平台不收款。') }}</p>
        <p>
          <RouterLink to="/support">{{ t('檢舉這個頁面') }}</RouterLink>
        </p>
        <RouterLink to="/" class="profile__brand"><BrandMark :name="false" :size="24" /><span>{{ t('由 MasterDriver 司機幫提供') }}</span></RouterLink>
      </footer>

      <div v-if="page.published && !formInView" class="action-bar">
        <button class="button block large" type="button" @click="goToForm">{{ t('預約這位師傅') }}</button>
      </div>
      <PhotoLightbox
        :photos="page.photos.map((p) => p.url)"
        :start-index="photoIndex"
        :open="lightboxOpen"
        alt="車輛照片"
        @close="lightboxOpen = false"
      />
    </template>
  </div>
</template>

<style scoped>
.profile__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
  margin-bottom: var(--space-sm);
}
.profile__lang {
  margin-left: auto;
}
.profile__form {
  scroll-margin-top: var(--space-lg);
}
.profile__name {
  margin: 0;
  font-size: 24px;
}
.profile__car {
  margin: var(--space-xs) 0 0;
  color: var(--color-label);
  font-weight: 600;
}
.profile__skel-hero {
  height: 220px;
  border-radius: var(--radius-card);
  margin-bottom: var(--space-lg);
}
.profile__skel-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
}
.profile__identity {
  display: flex;
  align-items: center;
  gap: var(--space-md);
}
.profile__avatar {
  width: 52px;
  height: 52px;
  border-radius: 50%;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, var(--color-primary) 0%, var(--color-teal) 100%);
  color: var(--color-on-primary);
  font-size: 22px;
  font-weight: 800;
}
.profile__identity-text {
  min-width: 0;
}
.profile__badges {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xs);
  margin-top: var(--space-md);
}
.profile__lang-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px var(--space-md);
  border-radius: var(--radius-pill);
  background: var(--color-tint);
  color: var(--color-primary-dark);
  font-size: var(--font-caption);
  font-weight: 600;
}
.profile__trips {
  display: inline-flex;
  align-items: center;
  padding: 2px var(--space-md);
  border-radius: var(--radius-pill);
  background: var(--color-gold-tint);
  color: var(--color-gold-ink);
  font-size: var(--font-caption);
  font-weight: 700;
}
.profile__intro {
  margin: var(--space-md) 0 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.profile__carousel {
  position: relative;
  margin-bottom: var(--space-lg);
  border-radius: var(--radius-card);
  overflow: hidden;
  background: var(--color-divider);
  box-shadow: var(--shadow-card);
}
.profile__carousel-main {
  display: block;
  width: 100%;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
}
.profile__photo {
  display: block;
  width: 100%;
  aspect-ratio: 16 / 10;
  object-fit: cover;
}
.profile__carousel-nav {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 34px;
  height: 34px;
  border: none;
  border-radius: 50%;
  background: rgba(15, 23, 42, 0.52);
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.profile__carousel-nav--prev {
  left: 10px;
}
.profile__carousel-nav--next {
  right: 10px;
}
.profile__carousel-count {
  position: absolute;
  right: 10px;
  top: 10px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 9px;
  border: none;
  border-radius: var(--radius-pill);
  background: rgba(15, 23, 42, 0.58);
  color: #ffffff;
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}
.profile__carousel-dots {
  position: absolute;
  left: 50%;
  bottom: 10px;
  transform: translateX(-50%);
  display: flex;
  gap: 5px;
}
.profile__carousel-dot {
  width: 6px;
  height: 6px;
  padding: 0;
  border: none;
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.5);
  cursor: pointer;
  transition: width 0.2s ease, background 0.2s ease;
}
.profile__carousel-dot.is-on {
  width: 16px;
  background: #ffffff;
}
.profile__form-hint {
  margin: 0 0 var(--space-lg);
}
.profile__mode {
  margin-bottom: var(--space-lg);
}
.profile__mode-hint {
  margin: calc(var(--space-sm) * -1) 0 var(--space-lg);
}
.profile__return-toggle {
  margin: calc(var(--space-sm) * -1) 0 var(--space-lg);
}
.profile__route {
  margin-bottom: var(--space-lg);
}
.profile__load {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-md);
}
.profile__gap {
  margin-bottom: var(--space-lg);
}
.profile__footer {
  margin-top: var(--space-lg);
}
.profile__brand {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  color: var(--color-text-muted);
}
</style>
