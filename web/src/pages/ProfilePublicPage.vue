<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch, watchEffect } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { formatPassengerPhone, isValidPassengerPhone, passengerPhoneErrorText } from '@masterdriver/shared/phone';
import {
  formatColorForLocale,
  formatDriverDisplayName,
  formatPlateKindForLocale,
  formatPlateRegionForLocale,
  formatSeatsForLocale,
  formatSpokenLanguagesLine,
  formatVehicleTermForLocale,
} from '@masterdriver/shared/i18n-terms';
import { api, errorText } from '../api';
import { reportFirstScreenData } from '../load-report';
import AppIcon from '../components/AppIcon.vue';
import BrandLogo from '../components/BrandLogo.vue';
import BrandMark from '../components/BrandMark.vue';
import LinkProblem from '../components/LinkProblem.vue';
import PageBack from '../components/PageBack.vue';
import PhoneField from '../components/PhoneField.vue';
import PhotoLightbox from '../components/PhotoLightbox.vue';
import PublicLanguage from '../components/PublicLanguage.vue';
import { dealLimits, dealTime } from '../deal';
import { copyText, inWeChat, whatsappChat } from '../device';
import { fromLocalInput, money, phonePlace, plateKind, toLocalInput, type Money } from '../format';
import { activeLocale, isEnglish, t } from '../i18n';
import { mediaUrl } from '../native';
import {
  QUICK_NEEDS,
  QUICK_PORTS,
  clearSavedContact,
  defaultPickupInput,
  exceedsVehicleSeats,
  hasNoteTag,
  hkDayChipFor,
  isAirportRoute,
  mergeFlightIntoNotes,
  plusHoursInput,
  quickDayPickupInput,
  readSavedContact,
  toggleNoteTag,
  writeSavedContact,
} from '../profile-booking';
import { toast } from '../toast';

interface PublicProfileDeal {
  code: string;
  pickupAt: string;
  pickupUntil: string | null;
  origin: string;
  destination: string;
  price: NonNullable<Money>;
  originalPrice: Money;
  maxPassengers: number | null;
  maxLuggage: number | null;
  autoAccept: boolean;
}

interface Page {
  code: string;
  name: string | null;
  enName?: string;
  vehicleType: string | null;
  seats: number | null;
  color: string | null;
  plateType?: 'SINGLE' | 'DUAL' | 'TRIPLE' | null;
  plateRegions?: string[];
  intro: string;
  enIntro?: string;
  languages: string[];
  /** The driver's numbers: the one they sign in with, then their 港澳 and 內地 numbers. */
  phones: string[];
  wechatId: string | null;
  whatsapp: string | null;
  photos: { id: string; url: string }[];
  completedTrips: number;
  openDeals?: PublicProfileDeal[];
  published: boolean;
  acceptingBookings?: boolean;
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
const introExpanded = ref(false);
const phoneDrawerOpen = ref(false);
const prefilledFromDevice = ref(false);
const openedAt = performance.now();
const companyRef = ref('');
/** The booking form, and whether it is on screen (the bottom button hides while it is). */
const formEl = ref<HTMLFormElement | null>(null);
const formInView = ref(false);
let watcher: IntersectionObserver | undefined;

const minPickupAt = ref(toLocalInput(new Date()));
const form = reactive({
  pickupAt: defaultPickupInput(),
  origin: '',
  destination: '',
  flightNo: '',
  passengers: 1,
  luggage: 0,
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

const locale = computed(() => activeLocale());
const quickPorts = computed(() => QUICK_PORTS[locale.value]);
const quickNeeds = computed(() => QUICK_NEEDS[locale.value]);
const activeDayChip = computed(() => hkDayChipFor(form.pickupAt));
const showFlightField = computed(() =>
  isAirportRoute([form.origin, form.destination, form.returnElsewhere ? form.returnOrigin : '', form.returnElsewhere ? form.returnDestination : '']),
);
const seatCheck = computed(() => exceedsVehicleSeats(form.passengers, page.value?.seats));
const introText = computed(() => {
  if (!page.value) return '';
  return isEnglish() && page.value.enIntro?.trim() ? page.value.enIntro.trim() : t(page.value.intro);
});
const introNeedsToggle = computed(() => {
  const raw = introText.value;
  return raw.length > 90 || (raw.match(/\n/g)?.length ?? 0) >= 2;
});
const hasContactRow = computed(() => Boolean(page.value && (page.value.phones.length || page.value.wechatId || page.value.whatsapp)));
const singlePhone = computed(() => (page.value?.phones.length === 1 ? page.value.phones[0] : null));
const whatsappNumber = computed(() => page.value?.whatsapp || null);

/** 直達, 往返 or 接駁; 往返 suggests coming back 4 hours later. */
function setMode(mode: 'direct' | 'roundTrip' | 'transfer') {
  form.transfer = mode === 'transfer';
  form.roundTrip = mode === 'roundTrip';
  if (form.roundTrip && (!form.returnPickupAt || form.returnPickupAt <= form.pickupAt) && form.pickupAt) {
    form.returnPickupAt = plusHoursInput(form.pickupAt, 4);
  }
}

watch(
  () => form.pickupAt,
  (next) => {
    if (form.roundTrip && next && (!form.returnPickupAt || form.returnPickupAt <= next)) {
      form.returnPickupAt = plusHoursInput(next, 4);
    }
  },
);

function pickDay(daysAhead: 0 | 1 | 2) {
  minPickupAt.value = toLocalInput(new Date());
  form.pickupAt = quickDayPickupInput(daysAhead, form.pickupAt);
  formError.value = '';
}

function swapRoute() {
  const prevOrigin = form.origin;
  form.origin = form.destination;
  form.destination = prevOrigin;
}

function fillQuickPort(port: string) {
  if (!form.origin.trim()) form.origin = port;
  else if (!form.destination.trim() && form.origin.trim() !== port) form.destination = port;
  else form.destination = port;
}

function toggleReturnElsewhere() {
  form.returnElsewhere = !form.returnElsewhere;
  if (!form.returnElsewhere) {
    form.returnOrigin = '';
    form.returnDestination = '';
  }
}

function stepCount(field: 'passengers' | 'luggage', delta: number) {
  const min = field === 'passengers' ? 1 : 0;
  form[field] = Math.max(min, Math.min(60, form[field] + delta));
}

function toggleNeed(tag: string) {
  form.notes = toggleNoteTag(form.notes, tag, locale.value);
}

function clearPrefill() {
  clearSavedContact();
  form.passengerName = '';
  form.passengerCountry = '+852';
  form.passengerPhone = '';
  form.passengerWechat = '';
  prefilledFromDevice.value = false;
}

async function copy(text: string, done: string) {
  toast((await copyText(text)) ? t(done) : t('複製失敗，請長按文字自行複製'));
}

/** Display name and car summary adapted to the active public locale. */
function displayName(shown: Page) {
  const name = formatDriverDisplayName(shown.name, shown.enName, activeLocale());
  return isEnglish() ? name : t(name);
}

/** "7座商務車・黑", or "Alphard · 7-Seater · Black · Cross-Border Dual-Plate" in English. */
function vehicleLine(shown: Page) {
  const current = activeLocale();
  if (current === 'en') {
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
    return;
  }
  if (Date.parse(fromLocalInput(form.pickupAt)) <= Date.now()) {
    formError.value = t('請選擇未來的上車時間');
    return;
  }
  if (form.roundTrip && (!form.returnPickupAt || form.returnPickupAt <= form.pickupAt)) {
    formError.value = t('回程的時間要晚於去程');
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
    const notes = mergeFlightIntoNotes(form.flightNo, form.notes, submitLocale);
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
      notes,
      source,
      locale: submitLocale,
      companyRef: companyRef.value,
      elapsedMs: Math.round(performance.now() - openedAt),
    });
    writeSavedContact({
      passengerName: form.passengerName,
      passengerCountry: form.passengerCountry,
      passengerPhone: form.passengerPhone,
      passengerWechat: form.passengerWechat,
    });
    await router.push({ path: `/b/${sent.code}`, query: { sent: '1', lang: submitLocale } });
  } catch (e) {
    formError.value = errorText(e);
  } finally {
    busy.value = false;
  }
}

/** The bottom button: scroll smoothly to the booking form without forcing focus on datetime input. */
function goToForm() {
  formEl.value?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

watchEffect(() => {
  if (!page.value) return;
  document.title = isEnglish()
    ? `${displayName(page.value)} | MasterDriver`
    : `${t(page.value.name ?? '司機')}｜MasterDriver ${t('司機幫')}`;
});

onMounted(async () => {
  const saved = readSavedContact();
  if (saved) {
    form.passengerName = saved.passengerName;
    form.passengerCountry = saved.passengerCountry;
    form.passengerPhone = saved.passengerPhone;
    form.passengerWechat = saved.passengerWechat;
    prefilledFromDevice.value = true;
  }
  try {
    page.value = await api<Page>('GET', `/public/profiles/${code}`);
    reportFirstScreenData({ cached: false });
  } catch (e) {
    error.value = errorText(e);
    reportFirstScreenData({ cached: false });
  }
  await nextTick();
  if (formEl.value && 'IntersectionObserver' in window) {
    watcher = new IntersectionObserver(([entry]) => (formInView.value = entry.isIntersecting), { threshold: 0.12 });
    watcher.observe(formEl.value);
  }
});
onBeforeUnmount(() => watcher?.disconnect());
</script>

<template>
  <div class="page profile" :class="{ 'has-action-bar': Boolean(page?.published && page.acceptingBookings !== false && !formInView) }">
    <div class="profile__top">
      <PageBack fallback="/app/profile-page" history only-in-app />
      <PublicLanguage class="profile__lang" />
    </div>
    <LinkProblem v-if="error && !page" :message="error" next="請向介紹你來的司機要一條新的連結。" />
    <div v-else-if="error" class="notice error">{{ error }}</div>
    <template v-else-if="!page">
      <section class="card profile__skel-hero-card">
        <div class="skeleton profile__skel-media" />
        <div class="profile__skel-body">
          <span class="skeleton" style="height: 24px; width: 46%" />
          <span class="skeleton" style="height: 16px; width: 72%" />
          <span class="skeleton" style="height: 16px; width: 90%" />
        </div>
      </section>
    </template>

    <template v-if="page">
      <div v-if="page.mine && !page.published" class="notice">
        {{ t('這是預覽，只有你看得到。到「我的」裡的「我的名片頁」公開後，乘客才打得開。') }}
      </div>

      <section class="card profile__hero">
        <div v-if="page.photos.length" class="profile__hero-media">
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
            <span v-if="page.photos.length > 1">{{ photoIndex + 1 }} / {{ page.photos.length }}</span>
            <span v-else>{{ t('看大圖') }}</span>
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
        </div>

        <div class="profile__hero-body">
          <div class="profile__identity">
            <div class="profile__avatar" aria-hidden="true">{{ avatarChar(page) }}</div>
            <div class="profile__identity-text">
              <h1 class="profile__name">{{ displayName(page) }}</h1>
              <p class="profile__car">{{ vehicleLine(page) }}</p>
            </div>
          </div>

          <div v-if="page.plateRegions?.length" class="profile__regions">
            <span
              v-for="region in page.plateRegions"
              :key="region"
              class="profile__plate-region"
              :class="region === '香港' ? 'profile__plate-region--hk' : 'profile__plate-region--black'"
            >
              {{ formatPlateRegionForLocale(region, locale) }}
            </span>
          </div>

          <div v-if="page.completedTrips > 0 || page.languages.length" class="profile__badges">
            <span v-if="page.completedTrips > 0" class="profile__trips">{{ t(`已在 MasterDriver 完成 ${page.completedTrips} 張單`) }}</span>
            <span v-if="page.languages.length" class="profile__lang-pill">
              {{ isEnglish() ? formatSpokenLanguagesLine(page.languages, 'en') : t(formatSpokenLanguagesLine(page.languages, locale)) }}
            </span>
          </div>

          <template v-if="introText">
            <p class="profile__intro" :class="{ 'is-clamped': introNeedsToggle && !introExpanded }">{{ introText }}</p>
            <button
              v-if="introNeedsToggle"
              type="button"
              class="profile__intro-toggle"
              @click="introExpanded = !introExpanded"
            >
              {{ t(introExpanded ? '收合' : '展開全文') }}
            </button>
          </template>

          <div v-if="hasContactRow" class="profile__contact-row">
            <a v-if="singlePhone" class="profile__contact-pill pressable" :href="`tel:${singlePhone.replace(/\s/g, '')}`">
              <AppIcon name="call" :size="15" />
              <span>{{ t('致電') }}</span>
            </a>
            <button
              v-else-if="page.phones.length > 1"
              type="button"
              class="profile__contact-pill pressable"
              :class="{ 'is-active': phoneDrawerOpen }"
              :aria-expanded="phoneDrawerOpen"
              @click="phoneDrawerOpen = !phoneDrawerOpen"
            >
              <AppIcon name="call" :size="15" />
              <span>{{ t('致電') }}</span>
            </button>

            <template v-if="whatsappNumber">
              <button
                v-if="inWeChat"
                type="button"
                class="profile__contact-pill pressable"
                :aria-label="t('複製 WhatsApp 號碼')"
                @click="copy(whatsappNumber, '已複製號碼，到 WhatsApp 找這個號碼')"
              >
                <BrandLogo name="whatsapp" :size="17" />
                <span>WhatsApp</span>
              </button>
              <a
                v-else
                class="profile__contact-pill pressable"
                :href="whatsappChat(whatsappNumber)"
                target="_blank"
                rel="noopener"
                :aria-label="t('用 WhatsApp 聯絡')"
              >
                <BrandLogo name="whatsapp" :size="17" />
                <span>WhatsApp</span>
              </a>
            </template>

            <button
              v-if="page.wechatId"
              type="button"
              class="profile__contact-pill pressable"
              @click="copy(page.wechatId, '已複製微信號，到微信加好友')"
            >
              <BrandLogo name="wechat" :size="17" />
              <span>{{ t('微信') }}</span>
            </button>
          </div>

          <div v-if="phoneDrawerOpen && page.phones.length > 1" class="profile__phone-drawer">
            <div v-for="phone in page.phones" :key="phone" class="profile__phone-item">
              <span class="profile__phone-meta">
                <small>{{ t(phonePlace(phone)) }}</small>
                <strong>{{ phone }}</strong>
              </span>
              <a class="chip" :href="`tel:${phone.replace(/\s/g, '')}`">{{ t('致電') }}</a>
            </div>
          </div>
        </div>
      </section>

      <div v-if="page.openDeals?.length" class="profile__deals">
        <RouterLink
          v-for="deal in page.openDeals"
          :key="deal.code"
          class="card profile__deal pressable"
          :to="`/d/${deal.code}?lang=${locale}`"
        >
          <div class="profile__deal-main">
            <span class="gold-tag">{{ t('限時特價車') }}</span>
            <strong class="profile__deal-route">{{ isEnglish() ? `${deal.origin} → ${deal.destination}` : t(`${deal.origin} 至 ${deal.destination}`) }}</strong>
            <span class="profile__deal-meta">{{ isEnglish() ? dealTime(deal) : t(dealTime(deal)) }}</span>
            <span v-if="dealLimits(deal)" class="profile__deal-meta">{{ isEnglish() ? dealLimits(deal) : t(dealLimits(deal)) }}</span>
          </div>
          <div class="profile__deal-side">
            <strong class="profile__deal-price">{{ money(deal.price) }}</strong>
            <s v-if="deal.originalPrice" class="profile__deal-orig">{{ money(deal.originalPrice) }}</s>
            <AppIcon name="chevron" :size="16" class="profile__deal-arrow" />
          </div>
        </RouterLink>
      </div>

      <form v-if="page.published && page.acceptingBookings !== false" ref="formEl" class="card profile__form" @submit.prevent="submit">
        <div class="hp-field" aria-hidden="true">
          <label for="profile-company-ref">Company Ref</label>
          <input id="profile-company-ref" v-model="companyRef" type="text" autocomplete="new-password" tabindex="-1" />
        </div>
        <span class="section-label">{{ t('預約行程') }}</span>
        <p class="hint profile__form-hint">{{ t('送出後司機會回覆報價。不用註冊，也不用先付款。') }}</p>
        <div v-if="formError" class="notice error">{{ formError }}</div>

        <div class="profile__step profile__step--first">
          <span class="profile__step-num">1</span>
          <span>{{ t('行程資料') }}</span>
        </div>

        <div class="segment segment--block profile__mode" role="group" :aria-label="t('直達、往返或接駁')">
          <button type="button" :aria-pressed="!form.transfer && !form.roundTrip" @click="setMode('direct')">{{ t('直達') }}</button>
          <button type="button" :aria-pressed="form.roundTrip" @click="setMode('roundTrip')">{{ t('往返') }}</button>
          <button type="button" :aria-pressed="form.transfer" @click="setMode('transfer')">{{ t('接駁') }}</button>
        </div>
        <p v-if="form.transfer" class="hint profile__mode-hint">{{ t('中途換一次車，由兩位司機接送，你只付一個價錢。在哪裡換車由司機安排。') }}</p>
        <p v-else-if="form.roundTrip" class="hint profile__mode-hint">{{ t('去程到目的地，回程預設原路回來，一個價錢。') }}</p>

        <div class="profile__quick-row" role="group">
          <button type="button" class="chip" :class="{ 'profile__chip--active': activeDayChip === 0 }" @click="pickDay(0)">{{ t('今天') }}</button>
          <button type="button" class="chip" :class="{ 'profile__chip--active': activeDayChip === 1 }" @click="pickDay(1)">{{ t('明天') }}</button>
          <button type="button" class="chip" :class="{ 'profile__chip--active': activeDayChip === 2 }" @click="pickDay(2)">{{ t('後天') }}</button>
        </div>

        <label class="line-field">
          <span>{{ form.roundTrip ? t('去程日期時間（香港時間）') : t('日期時間（香港時間）') }}</span>
          <input id="booking-pickup" v-model="form.pickupAt" class="line-input" type="datetime-local" :min="minPickupAt" required />
        </label>

        <label v-if="form.roundTrip" class="line-field">
          <span>{{ t('回程時間（香港時間）') }}</span>
          <input id="booking-return" v-model="form.returnPickupAt" class="line-input" type="datetime-local" :min="form.pickupAt" required />
        </label>

        <div class="profile__route-wrap">
          <ol class="route-inputs profile__route">
            <li class="route-inputs__stop route-inputs__stop--origin">
              <input v-model="form.origin" class="line-input" maxlength="120" :aria-label="t('出發地')" :placeholder="t('從哪裡出發，例如：香港國際機場')" required />
            </li>
            <li class="route-inputs__stop route-inputs__stop--destination">
              <input v-model="form.destination" class="line-input" maxlength="120" :aria-label="t('目的地')" :placeholder="t('去哪裡，例如：深圳灣口岸')" required />
            </li>
          </ol>
          <button type="button" class="profile__swap pressable" :aria-label="t('互換出發地與目的地')" @click="swapRoute">
            <AppIcon name="swap" :size="18" />
          </button>
        </div>

        <div class="profile__quick-row profile__quick-row--gap">
          <button v-for="port in quickPorts" :key="port" type="button" class="chip" @click="fillQuickPort(port)">{{ port }}</button>
        </div>

        <!-- 往返: the way back is the way there reversed unless the passenger says otherwise. -->
        <template v-if="form.roundTrip">
          <button
            class="chip profile__return-toggle"
            :class="{ 'profile__chip--active': form.returnElsewhere }"
            type="button"
            @click="toggleReturnElsewhere"
          >
            {{ form.returnElsewhere ? t('改回原路返回') : t('回程地點不同？') }}
          </button>
          <template v-if="form.returnElsewhere">
            <span class="section-label">{{ t('回程路線（不填就是原路回來）') }}</span>
            <ol class="route-inputs profile__route profile__route--return">
              <li class="route-inputs__stop route-inputs__stop--origin">
                <input v-model="form.returnOrigin" class="line-input" maxlength="120" :aria-label="t('回程上車地點')" :placeholder="form.destination ? t(`回程從哪裡上車，不填就是 ${form.destination}`) : t('回程從哪裡上車')" />
              </li>
              <li class="route-inputs__stop route-inputs__stop--destination">
                <input v-model="form.returnDestination" class="line-input" maxlength="120" :aria-label="t('回程目的地')" :placeholder="form.origin ? t(`回程去哪裡，不填就是 ${form.origin}`) : t('回程去哪裡')" />
              </li>
            </ol>
          </template>
        </template>

        <div v-if="showFlightField" class="profile__flight">
          <label class="line-field profile__flight-field">
            <span class="profile__flight-label">
              <AppIcon name="flight" :size="14" />
              <span>{{ t('航班號（選填，方便司機查詢延誤）') }}</span>
            </span>
            <input v-model="form.flightNo" class="line-input profile__flight-input" maxlength="20" autocapitalize="characters" :placeholder="t('例如：CX888')" />
          </label>
        </div>

        <div class="profile__load">
          <div class="profile__stepper">
            <span class="profile__stepper-label">{{ t('人數') }}</span>
            <div class="profile__stepper-ctrl">
              <button type="button" class="profile__step-btn pressable" :disabled="form.passengers <= 1" :aria-label="`${t('減少')} ${t('人數')}`" @click="stepCount('passengers', -1)">−</button>
              <strong class="profile__step-val">{{ form.passengers }}</strong>
              <button type="button" class="profile__step-btn pressable" :disabled="form.passengers >= 60" :aria-label="`${t('增加')} ${t('人數')}`" @click="stepCount('passengers', 1)">+</button>
            </div>
          </div>
          <div class="profile__stepper">
            <span class="profile__stepper-label">{{ t('行李') }}</span>
            <div class="profile__stepper-ctrl">
              <button type="button" class="profile__step-btn pressable" :disabled="form.luggage <= 0" :aria-label="`${t('減少')} ${t('行李')}`" @click="stepCount('luggage', -1)">−</button>
              <strong class="profile__step-val">{{ form.luggage }}</strong>
              <button type="button" class="profile__step-btn pressable" :disabled="form.luggage >= 60" :aria-label="`${t('增加')} ${t('行李')}`" @click="stepCount('luggage', 1)">+</button>
            </div>
          </div>
        </div>
        <p v-if="seatCheck.exceeded && page.seats" class="profile__seat-warn" role="note">
          {{ t(`超出此車座位數（${page.seats}座車建議最多 ${seatCheck.recommendedMax} 位乘客），送出後司機可協助安排大車或多車報價。`) }}
        </p>

        <div class="profile__form-divider" />
        <div class="profile__step">
          <span class="profile__step-num">2</span>
          <span>{{ t('聯絡方式') }}</span>
        </div>

        <div v-if="prefilledFromDevice" class="profile__prefill">
          <span>{{ t('已自動帶入上次聯絡資料，可隨時修改') }}</span>
          <button type="button" class="profile__prefill-clear" @click="clearPrefill">{{ t('清除') }}</button>
        </div>

        <label class="line-field">
          <span>{{ t('稱呼') }}</span>
          <input v-model.trim="form.passengerName" class="line-input" maxlength="40" autocomplete="name" :placeholder="t('怎樣稱呼你，例如：王小姐')" required />
        </label>

        <div class="line-field">
          <label for="booking-phone">{{ t('你的電話，只有這位司機看得到') }}</label>
          <PhoneField id="booking-phone" v-model:country="form.passengerCountry" v-model:phone="form.passengerPhone" autocomplete="tel-national" />
        </div>

        <label class="line-field">
          <span>{{ t('微信號（選填）') }}</span>
          <input v-model="form.passengerWechat" class="line-input" maxlength="60" />
        </label>

        <div class="line-field">
          <label for="booking-notes">{{ t('備註（選填）') }}</label>
          <div class="profile__quick-row profile__quick-row--needs">
            <button
              v-for="need in quickNeeds"
              :key="need"
              type="button"
              class="chip"
              :class="{ 'profile__chip--active': hasNoteTag(form.notes, need) }"
              :aria-pressed="hasNoteTag(form.notes, need)"
              @click="toggleNeed(need)"
            >
              {{ need }}
            </button>
          </div>
          <textarea id="booking-notes" v-model="form.notes" class="line-input" maxlength="500" :placeholder="t('例如：航班號碼、需要兒童座椅')" />
        </div>

        <button class="button block large" type="submit" :disabled="busy">{{ busy ? t('送出中…') : t('送出預約') }}</button>
      </form>
      <section v-else-if="page.published && page.acceptingBookings === false" class="card profile__paused">
        <strong>{{ t('目前暫停線上預約') }}</strong>
        <p class="hint">{{ t('司機暫時關閉了網頁表單，如需預約請直接致電、WhatsApp 或加微信聯絡。') }}</p>
        <div class="profile__paused-actions">
          <a v-if="page.phones.length" class="button" :href="`tel:${page.phones[0].replace(/\s/g, '')}`">{{ t('致電司機') }}</a>
          <a
            v-if="whatsappNumber && !inWeChat"
            class="button secondary"
            :href="whatsappChat(whatsappNumber)"
            target="_blank"
            rel="noopener"
          >
            WhatsApp
          </a>
          <button
            v-if="page.wechatId"
            type="button"
            class="button secondary"
            @click="copy(page.wechatId, '已複製微信號，到微信加好友')"
          >
            {{ t('複製微信號') }}
          </button>
        </div>
      </section>

      <footer class="profile__footer hint">
        <p>{{ t('這是司機自己的頁面。MasterDriver 不審核司機，也不擔保服務；車費和行程由你和司機自行約定，平台不收款。') }}</p>
        <p>
          <RouterLink to="/support">{{ t('檢舉這個頁面') }}</RouterLink>
        </p>
        <RouterLink to="/" class="profile__brand"><BrandMark :name="false" :size="24" /><span>{{ t('由 MasterDriver 司機幫提供') }}</span></RouterLink>
      </footer>

      <div v-if="page.published && page.acceptingBookings !== false && !formInView" class="action-bar">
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
.profile__skel-hero-card {
  padding: 0;
  overflow: hidden;
}
.profile__skel-media {
  width: 100%;
  aspect-ratio: 4 / 3;
  border-radius: 0;
}
.profile__skel-body {
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
  padding: var(--space-lg);
}

/* Integrated Hero Card */
.profile__hero {
  padding: 0;
  overflow: hidden;
}
.profile__hero-media {
  position: relative;
  background: var(--color-divider);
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
  aspect-ratio: 4 / 3;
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
  padding: 4px 10px;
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
.profile__hero-body {
  padding: var(--space-lg);
}
.profile__identity {
  display: flex;
  align-items: center;
  gap: var(--space-md);
}
.profile__avatar {
  width: 50px;
  height: 50px;
  border-radius: 50%;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, var(--color-primary) 0%, var(--color-teal) 100%);
  color: var(--color-on-primary);
  font-size: 21px;
  font-weight: 800;
}
.profile__identity-text {
  min-width: 0;
}
.profile__name {
  margin: 0;
  font-size: 22px;
  line-height: 1.25;
}
.profile__car {
  margin: 3px 0 0;
  color: var(--color-label);
  font-size: var(--font-label);
  font-weight: 600;
}
.profile__regions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: var(--space-md);
}
.profile__plate-region {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 5px;
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.03em;
  line-height: 1.35;
}
.profile__plate-region--hk {
  background: var(--plate-gold);
  color: #171717;
  box-shadow: inset 0 0 0 1px rgba(23, 23, 23, 0.32);
}
.profile__plate-region--black {
  background: var(--plate-black);
  color: var(--color-on-primary);
}
.profile__badges {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xs);
  margin-top: var(--space-sm);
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
  color: var(--color-text-secondary);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.profile__intro.is-clamped {
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.profile__intro-toggle {
  margin-top: var(--space-xs);
  padding: 2px 0;
  border: none;
  background: transparent;
  color: var(--color-primary);
  font: inherit;
  font-size: var(--font-caption);
  font-weight: 600;
  cursor: pointer;
}
.profile__contact-row {
  display: flex;
  gap: var(--space-sm);
  margin-top: var(--space-md);
  padding-top: var(--space-md);
  border-top: 1px solid var(--color-divider);
}
.profile__contact-pill {
  flex: 1;
  min-width: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 38px;
  padding: 0 var(--space-sm);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-pill);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-caption);
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}
.profile__contact-pill.is-active {
  border-color: var(--color-primary);
  background: var(--color-tint);
  color: var(--color-primary-dark);
}
.profile__phone-drawer {
  margin-top: var(--space-sm);
  padding: var(--space-sm) var(--space-md);
  border-radius: var(--radius-input);
  background: #f5f8fc;
  border: 1px solid var(--color-divider);
}
.profile__phone-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
  padding: 6px 0;
}
.profile__phone-item + .profile__phone-item {
  border-top: 1px solid var(--color-divider);
}
.profile__phone-meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
  font-variant-numeric: tabular-nums;
}
.profile__phone-meta small {
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
  line-height: 1.25;
}

/* Open deals (Batch 2) */
.profile__deals {
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
  margin-bottom: var(--space-lg);
}
.profile__deal {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-md);
  margin-bottom: 0;
  padding: var(--space-md) var(--space-lg);
  border-color: rgba(230, 162, 6, 0.36);
  color: inherit;
}
.profile__deal-main {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  min-width: 0;
}
.profile__deal-route {
  margin-top: 2px;
  font-size: var(--font-label);
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.profile__deal-meta {
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
  font-variant-numeric: tabular-nums;
}
.profile__deal-side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  flex-shrink: 0;
}
.profile__deal-price {
  color: var(--color-gold-ink);
  font-size: 18px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.profile__deal-orig {
  color: var(--color-text-muted);
  font-size: var(--font-caption);
  font-variant-numeric: tabular-nums;
}
.profile__deal-arrow {
  margin-top: 2px;
  color: var(--color-text-muted);
}

/* Booking Form */
.profile__form {
  scroll-margin-top: var(--space-lg);
}
.profile__form-hint {
  margin: 0 0 var(--space-md);
}
.profile__step {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  margin: var(--space-md) 0 var(--space-md);
  font-size: var(--font-label);
  font-weight: 700;
  color: var(--color-text);
}
.profile__step--first {
  margin-top: 0;
}
.profile__step-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--color-tint);
  color: var(--color-primary-dark);
  font-size: 12px;
  font-weight: 800;
}
.profile__form-divider {
  height: 1px;
  margin: var(--space-lg) 0 var(--space-sm);
  background: var(--color-divider);
}
.profile__mode {
  margin-bottom: var(--space-md);
}
.profile__mode-hint {
  margin: calc(var(--space-sm) * -1) 0 var(--space-md);
}
.profile__quick-row {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 2px;
  margin-bottom: var(--space-sm);
  scrollbar-width: none;
}
.profile__quick-row::-webkit-scrollbar {
  display: none;
}
.profile__quick-row .chip {
  flex-shrink: 0;
  white-space: nowrap;
  font-size: var(--font-caption);
  min-height: 30px;
}
.profile__quick-row--gap {
  margin-bottom: var(--space-lg);
}
.profile__quick-row--needs {
  margin-top: 6px;
  margin-bottom: 4px;
}
.profile__chip--active {
  border-color: var(--color-primary);
  background: var(--color-tint);
  color: var(--color-primary-dark);
  font-weight: 600;
}
.profile__route-wrap {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  margin-bottom: var(--space-sm);
}
.profile__route {
  flex: 1;
  min-width: 0;
}
.profile__route--return {
  margin-bottom: var(--space-lg);
}
.profile__swap {
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--color-border);
  border-radius: 50%;
  background: var(--color-surface);
  color: var(--color-primary);
  cursor: pointer;
}
.profile__return-toggle {
  margin: calc(var(--space-sm) * -1) 0 var(--space-md);
}
.profile__flight {
  margin-bottom: var(--space-lg);
  padding: var(--space-sm) var(--space-md);
  border-radius: var(--radius-input);
  background: var(--color-teal-tint);
  border: 1px solid rgba(14, 159, 154, 0.25);
}
.profile__flight-field {
  margin-bottom: 0;
}
.profile__flight-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--color-teal-ink);
}
.profile__flight-input {
  border-bottom-color: rgba(14, 159, 154, 0.35);
  font-weight: 600;
  text-transform: uppercase;
}
.profile__load {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-md);
  margin-bottom: var(--space-md);
}
.profile__stepper {
  padding: var(--space-sm) var(--space-md);
  border-radius: var(--radius-input);
  background: #f5f8fc;
  border: 1px solid var(--color-divider);
}
.profile__stepper-label {
  display: block;
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
  font-weight: 600;
}
.profile__stepper-ctrl {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 4px;
}
.profile__step-btn {
  width: 32px;
  height: 32px;
  padding: 0;
  border: 1px solid var(--color-border);
  border-radius: 50%;
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: 18px;
  font-weight: 700;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.profile__step-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.profile__step-val {
  font-size: var(--font-body-large);
  font-variant-numeric: tabular-nums;
}
.profile__seat-warn {
  margin: calc(var(--space-xs) * -1) 0 var(--space-md);
  padding: var(--space-sm) var(--space-md);
  border-radius: var(--radius-input);
  background: var(--color-gold-tint);
  color: var(--color-gold-ink);
  font-size: var(--font-caption);
  font-weight: 600;
  line-height: 1.45;
}
.profile__prefill {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
  margin-bottom: var(--space-md);
  padding: var(--space-sm) var(--space-md);
  border-radius: var(--radius-input);
  background: var(--color-tint);
  color: var(--color-primary-dark);
  font-size: var(--font-caption);
  font-weight: 600;
}
.profile__prefill-clear {
  flex-shrink: 0;
  padding: 2px 8px;
  border: none;
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.72);
  color: var(--color-primary-dark);
  font: inherit;
  font-size: var(--font-caption);
  font-weight: 700;
  cursor: pointer;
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
.profile__paused {
  text-align: center;
  padding: var(--space-xl) var(--space-lg);
}
.profile__paused p {
  margin: var(--space-sm) 0 var(--space-md);
}
.profile__paused-actions {
  display: flex;
  justify-content: center;
  flex-wrap: wrap;
  gap: var(--space-sm);
}
.hp-field {
  position: absolute;
  left: -9999px;
  width: 1px;
  height: 1px;
  overflow: hidden;
  opacity: 0;
  pointer-events: none;
}
</style>
