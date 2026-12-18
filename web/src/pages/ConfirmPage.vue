<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import {
  formatColorForLocale,
  formatDriverDisplayName,
  formatPlateKindForLocale,
  formatVehicleTermForLocale,
} from '@masterdriver/shared/i18n-terms';
import { api, errorText } from '../api';
import ContactLines from '../components/ContactLines.vue';
import PlateTag from '../components/PlateTag.vue';
import PublicLanguage from '../components/PublicLanguage.vue';
import TripGroupJoin, { type TripGroup } from '../components/TripGroupJoin.vue';
import RoutePoints from '../components/RoutePoints.vue';
import { copyText } from '../device';
import { loadLine, money, pickup, plateKind, shortTime } from '../format';
import { isReversed, progressLine, type TripProgress } from '../journey';
import { activeLocale, adoptPublicFallbackLanguage, isEnglish, t } from '../i18n';
import { mediaUrl } from '../native';
import { PAYMENT_KINDS, type PassengerPayment } from '../payment';
import { toast } from '../toast';
import type { PlateType } from '@masterdriver/shared/vehicle-plate';
import LinkProblem from '../components/LinkProblem.vue';
import CharterRules from '../components/CharterRules.vue';
import { charterHours } from '@masterdriver/shared/charter';
import type { PassengerCharter } from '../charter';

interface TripDriver {
  name: string | null;
  enName?: string | null;
  hkPlate: string | null;
  macauPlate: string | null;
  mainlandPlate: string | null;
  plateType?: PlateType | null;
  vehicleType: string | null;
  color: string | null;
  phone: string | null;
  /** Every number of the driver: the first is `phone`, then their other side of the border. None once the leg is over. */
  phones: string[];
  /** The driver chose not to show their plates to passengers. */
  platesHidden?: boolean;
  /** The driver's vehicle photos, when they uploaded any. */
  photos: string[];
}

/**
 * 接駁: one leg of the trip and its driver. The passenger is not told where the cars meet.
 * 往返: the way there or back, with its own time and places.
 */
interface TripLeg {
  legIndex: number;
  /** 往返 only. */
  pickupAt?: string;
  origin?: string;
  destination?: string;
  flightNo?: string | null;
  status: string;
  passengerConfirmedAt: string | null;
  driver: TripDriver | null;
  progress: TripProgress;
}

interface PassengerView {
  status: string;
  locale?: string | null;
  pickupAt: string;
  origin: string;
  destination: string;
  waypoints: string[];
  passengers: number;
  luggage: number;
  vehicleType: string | null;
  passengerName: string | null;
  /** 航班號 the person who arranged the trip noted. */
  flightNo: string | null;
  /** 行程進度 of the leg under way, as its driver reported it. */
  progress: TripProgress;
  price: { amount: number; currency: string } | null;
  /** 包鐘 (按小時計費): the hours and the rules; the prices an hour only when the price is shown. */
  charter: PassengerCharter | null;
  dispatcherName: string | null;
  dispatcherEnName?: string | null;
  /** Who arranged the trip and how to reach them; null when they are the driver. */
  dispatcher: {
    name: string | null;
    enName?: string | null;
    phone: string;
    phones: string[];
    wechatId: string | null;
    whatsapp: string | null;
    /** Their 名片頁, when public: the passenger books them directly next time. */
    pageCode: string | null;
  } | null;
  passengerConfirmedAt: string | null;
  /** 出單者代確認: the person who arranged the trip confirmed it for the passenger. */
  confirmedByDispatcher?: boolean;
  /** 行程群: the group made for this trip, when the person who arranged it gave one. */
  tripGroup: TripGroup | null;
  driver: TripDriver | null;
  /** 接駁: the car changes on the way; `legs` then holds both legs and their drivers. */
  transfer?: boolean;
  /** 往返: there and back; `legs` then holds both legs with their times and drivers. */
  roundTrip?: boolean;
  /** 往返: one driver takes both legs (同一位司機來回), so one driver is shown. */
  sameDriver?: boolean;
  legs: TripLeg[] | null;
  /** 收款: how to pay the dispatcher, when they chose to show it. */
  payment: PassengerPayment | null;
}

/** "13:50": the time of day only, for the driver's progress. */
const clock = (iso: string) => shortTime(iso).split(' ')[1] ?? '';

/**
 * 往返: the drivers to show. 同一位司機來回 is one driver for both legs: the leg still to drive
 * (for its progress), or the last one.
 */
const roundTripDrivers = computed(() => {
  const view = trip.value;
  if (!view?.roundTrip || !view.legs) return [];
  if (!view.sameDriver) return view.legs.map((leg) => ({ leg, label: leg.legIndex === 1 ? '去程司機' : '回程司機' }));
  const current = view.legs.find((leg) => leg.status === 'ASSIGNED' || leg.status === 'OPEN') ?? view.legs[view.legs.length - 1];
  return [{ leg: current, label: '接送司機（去程和回程）' }];
});

/** The passenger's page: no sign-in, no ads, never the driver price. */
const route = useRoute();
const confirmCode = String(route.params.confirmCode);
const trip = ref<PassengerView | null>(null);
const error = ref('');
const busy = ref(false);
const ended = ref<HTMLElement | null>(null);
/** Under the driver's tag: who this is to the passenger. */
const DRIVER_NOTE = '開車來接你的人，上車前認這輛車。';
/** Who arranged the trip, by name: the one the fare goes to. */
const arranger = computed(() =>
  trip.value?.dispatcherName || trip.value?.dispatcherEnName
    ? formatDriverDisplayName(trip.value.dispatcherName, trip.value.dispatcherEnName, activeLocale(), { compact: true })
    : isEnglish()
      ? 'your coordinator'
      : '為你安排的人',
);
const arrangerNotice = computed(() =>
  trip.value?.dispatcherName || trip.value?.dispatcherEnName
    ? formatDriverDisplayName(trip.value.dispatcherName, trip.value.dispatcherEnName, activeLocale(), { compact: true })
    : isEnglish()
      ? 'Your coordinator'
      : '為你安排的人',
);

function driverDisplay(driver: TripDriver) {
  const name = formatDriverDisplayName(driver.name, driver.enName, activeLocale());
  return isEnglish() ? name : t(name);
}

function driverVehicleLine(driver: TripDriver) {
  if (isEnglish()) {
    return [
      formatVehicleTermForLocale(driver.vehicleType, 'en'),
      formatColorForLocale(driver.color, 'en'),
      formatPlateKindForLocale(driver.plateType, 'en'),
    ]
      .filter(Boolean)
      .join(' · ');
  }
  return [driver.vehicleType, driver.color, plateKind(driver)].filter(Boolean).map((part) => t(part as string)).join(' · ');
}

async function load() {
  try {
    const before = trip.value?.status;
    trip.value = await api<PassengerView>('GET', `/c/${confirmCode}`);
    adoptPublicFallbackLanguage(trip.value.locale);
    error.value = '';
    // The trip ended while the page was open: bring the passenger to the notice that says so.
    if (before && before !== 'COMPLETED' && trip.value.status === 'COMPLETED') {
      await nextTick();
      ended.value?.scrollIntoView({ block: 'start' });
      window.scrollTo(0, 0);
    }
  } catch (e) {
    // A failed refresh keeps what is on screen; only a first load that fails is an error.
    if (!trip.value) error.value = errorText(e);
  }
}

/**
 * The trip changes after the passenger opens the link (a driver takes it, the driver changes,
 * the fare is marked received), so the page reads it again every 10 seconds while it is on
 * screen and at once when the passenger comes back to it. Not once the trip is over.
 */
const REFRESH_MS = 10_000;
let timer: ReturnType<typeof setInterval> | undefined;

function refresh() {
  const status = trip.value?.status;
  if (document.visibilityState !== 'visible' || busy.value || status === 'COMPLETED' || status === 'CANCELLED') return;
  void load();
}

async function confirm() {
  busy.value = true;
  try {
    trip.value = await api<PassengerView>('POST', `/c/${confirmCode}/confirm`);
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}

async function copyAccount(account: string) {
  toast((await copyText(account)) ? t('已複製') : t('複製失敗，請長按文字自行複製'));
}

onMounted(() => {
  void load();
  timer = setInterval(refresh, REFRESH_MS);
  document.addEventListener('visibilitychange', refresh);
});
onBeforeUnmount(() => {
  clearInterval(timer);
  document.removeEventListener('visibilitychange', refresh);
});
</script>

<template>
  <div class="page confirm-page" :class="{ 'has-action-bar': Boolean(trip && !trip.passengerConfirmedAt && trip.status !== 'CANCELLED' && trip.status !== 'COMPLETED') }">
    <div class="confirm-page__lang-row">
      <PublicLanguage />
    </div>
    <LinkProblem v-if="error && !trip" :message="error" next="請聯絡為你安排行程的司機，取得新的連結。" />
    <div v-else-if="error" class="notice error">{{ error }}</div>
    <template v-if="trip">
      <h1 class="confirm-page__title">
        {{
          trip.dispatcherName || trip.dispatcherEnName
            ? t(`${formatDriverDisplayName(trip.dispatcherName, trip.dispatcherEnName, activeLocale(), { compact: true })} 為你安排的行程`)
            : t('你的行程')
        }}
      </h1>

      <div v-if="trip.status === 'CANCELLED'" class="notice error">{{ t('這個行程已取消，如有疑問請聯絡為你安排的司機。') }}</div>
      <div v-if="trip.status === 'COMPLETED'" ref="ended" class="confirm-page__ended">
        <strong>{{ t('行程已完成') }}</strong>
        <span class="confirm-page__ended-trip">{{ t(`${pickup(trip.pickupAt)}　${trip.origin} ${trip.roundTrip && trip.legs && isReversed(trip.legs.map((leg) => ({ origin: leg.origin ?? '', destination: leg.destination ?? '' }))) ? '往返' : '至'} ${trip.destination}`) }}</span>
        <span>{{ t('多謝乘搭。遺留物品或其他問題，請聯絡為你安排的人。') }}</span>
      </div>
      <p v-else-if="trip.passengerConfirmedAt" class="notice confirm-page__done">
        {{
          trip.confirmedByDispatcher
            ? t(`${arrangerNotice} 已於 ${shortTime(trip.passengerConfirmedAt)} 幫你確認行程。`)
            : t(`你已於 ${shortTime(trip.passengerConfirmedAt)} 確認行程。`)
        }}
      </p>

      <!-- A finished trip shows only that it is over and who arranged it. -->
      <template v-if="trip.status === 'COMPLETED'" />
      <!-- 往返: one price; each leg's time and places, and who drives. -->
      <template v-else-if="trip.roundTrip && trip.legs">
        <section class="card">
          <p class="confirm-page__transfer confirm-page__round-title">{{ t('往返行程') }}</p>
          <div v-for="leg in trip.legs" :key="leg.legIndex" class="confirm-page__round-leg">
            <p class="confirm-page__label confirm-page__round-name">{{ t(leg.legIndex === 1 ? '去程' : '回程') }}</p>
            <div class="confirm-page__time">{{ pickup(leg.pickupAt ?? trip.pickupAt) }}</div>
            <RoutePoints :origin="leg.origin ?? ''" :destination="leg.destination ?? ''" :waypoints="leg.legIndex === 1 ? trip.waypoints : []" />
            <p v-if="leg.flightNo" class="confirm-page__leg-flight">{{ t(`航班：${leg.flightNo}`) }}</p>
          </div>
          <p class="confirm-page__load">{{ t(loadLine(trip.passengers, trip.luggage, trip.vehicleType)) }}</p>
          <div v-if="trip.price" class="confirm-page__price"><span>{{ t('費用（來回）') }}</span><strong>{{ money(trip.price) }}</strong></div>
        </section>
        <section v-for="{ leg, label } in roundTripDrivers" :key="leg.legIndex" class="card">
          <span class="role-tag role-tag--teal">{{ t(label) }}</span>
          <p class="confirm-page__role-note">{{ t(DRIVER_NOTE) }}</p>
          <p v-if="leg.status === 'ASSIGNED' && progressLine(leg.progress, clock)" class="confirm-page__progress">{{ t(progressLine(leg.progress, clock)) }}</p>
          <div v-if="leg.driver" class="confirm-page__driver">
            <strong>{{ driverDisplay(leg.driver) }}</strong>
            <span class="muted">{{ driverVehicleLine(leg.driver) }}</span>
            <p v-if="leg.driver.platesHidden" class="confirm-page__no-plate">{{ t('司機沒有公開車牌。上車前請先打給司機，或向為你安排的人確認是哪一輛車。') }}</p>
            <div v-else class="confirm-page__plates">
              <PlateTag :hk="leg.driver.hkPlate" :macau="leg.driver.macauPlate" :mainland="leg.driver.mainlandPlate" />
            </div>
            <div v-if="leg.driver.photos.length" class="confirm-page__photos">
              <img v-for="photo in leg.driver.photos" :key="photo" :src="mediaUrl(photo)" :alt="t('司機的車')" loading="lazy" />
            </div>
            <ContactLines :phones="leg.driver.phones" />
          </div>
          <p v-else class="muted">{{ t('司機安排中，安排好後這裡會顯示司機和車牌。') }}</p>
        </section>
      </template>
      <!-- 接駁: one trip and one price; the passenger only needs to know the car changes on the way. -->
      <template v-else-if="trip.legs && trip.legs.length > 1">
        <section class="card">
          <div class="confirm-page__time">{{ pickup(trip.pickupAt) }}</div>
          <RoutePoints :origin="trip.origin" :destination="trip.destination" :waypoints="trip.waypoints" />
          <p class="confirm-page__load">{{ t(loadLine(trip.passengers, trip.luggage, trip.vehicleType)) }}</p>
          <p v-if="trip.flightNo" class="confirm-page__load">{{ t(`航班：${trip.flightNo}`) }}</p>
          <p class="confirm-page__transfer">{{ t('接駁行程：中途會換車，由兩位司機接送。') }}</p>
          <div v-if="trip.price" class="confirm-page__price"><span>{{ t('費用') }}</span><strong>{{ money(trip.price) }}</strong></div>
        </section>
        <template v-for="leg in trip.legs" :key="leg.legIndex">
          <section class="card">
            <span class="role-tag role-tag--teal">{{ t(`第 ${leg.legIndex} 段司機`) }}</span>
            <p class="confirm-page__role-note">{{ leg.legIndex === 1 ? t('先來接你的車，上車前認這輛車。') : t('換車後接你的車，換車時認這輛車。') }}</p>
            <p v-if="leg.status === 'ASSIGNED' && progressLine(leg.progress, clock)" class="confirm-page__progress">{{ t(progressLine(leg.progress, clock)) }}</p>
            <div v-if="leg.driver" class="confirm-page__driver">
              <strong>{{ driverDisplay(leg.driver) }}</strong>
              <span class="muted">{{ driverVehicleLine(leg.driver) }}</span>
              <p v-if="leg.driver.platesHidden" class="confirm-page__no-plate">{{ t('司機沒有公開車牌。上車前請先打給司機，或向為你安排的人確認是哪一輛車。') }}</p>
              <div v-else class="confirm-page__plates">
                <PlateTag :hk="leg.driver.hkPlate" :macau="leg.driver.macauPlate" :mainland="leg.driver.mainlandPlate" />
              </div>
              <div v-if="leg.driver.photos.length" class="confirm-page__photos">
                <img v-for="photo in leg.driver.photos" :key="photo" :src="mediaUrl(photo)" :alt="t('司機的車')" loading="lazy" />
              </div>
              <ContactLines :phones="leg.driver.phones" />
            </div>
            <p v-else class="muted">{{ t('司機安排中，安排好後這裡會顯示司機和車牌。') }}</p>
          </section>
        </template>
      </template>

      <template v-else>
        <section class="card">
          <!-- 「按小時計」: the passenger may not know the word 包鐘. -->
          <span v-if="trip.charter" class="leg-tag">{{ t(`包鐘 ${charterHours(trip.charter.minutes)}（按小時計）`) }}</span>
          <div class="confirm-page__time">{{ trip.charter ? t(`${pickup(trip.pickupAt)} 起`) : pickup(trip.pickupAt) }}</div>
          <RoutePoints :origin="trip.origin" :destination="trip.destination" :waypoints="trip.waypoints" :charter="Boolean(trip.charter)" />
          <p class="confirm-page__load">{{ t(loadLine(trip.passengers, trip.luggage, trip.vehicleType)) }}</p>
          <p v-if="trip.flightNo" class="confirm-page__load">{{ t(`航班：${trip.flightNo}`) }}</p>
          <!-- 包鐘: until when, and how 超時 and 另計 are paid, as the person who arranged it set them. -->
          <CharterRules
            v-if="trip.charter"
            :minutes="trip.charter.minutes"
            :start="trip.pickupAt"
            :hourly="trip.charter.hourly"
            :total="trip.price"
            :overtime-hourly="trip.charter.overtimeHourly"
            :overtime-unit-minutes="trip.charter.overtimeUnitMinutes"
            :overtime-grace-minutes="trip.charter.overtimeGraceMinutes"
            :extras="trip.charter.extras"
          />
          <div v-if="trip.price" class="confirm-page__price">
            <span>{{ trip.charter ? t(`費用（${charterHours(trip.charter.minutes)}）`) : t('費用') }}</span><strong>{{ money(trip.price) }}</strong>
          </div>
        </section>

        <section v-if="trip.driver" class="card">
          <span class="role-tag role-tag--teal">{{ t('接送司機') }}</span>
          <p class="confirm-page__role-note">{{ t(DRIVER_NOTE) }}</p>
          <p v-if="trip.status === 'ASSIGNED' && progressLine(trip.progress, clock)" class="confirm-page__progress">{{ t(progressLine(trip.progress, clock)) }}</p>
          <div class="confirm-page__driver">
            <strong>{{ driverDisplay(trip.driver) }}</strong>
            <span class="muted">{{ driverVehicleLine(trip.driver) }}</span>
            <p v-if="trip.driver.platesHidden" class="confirm-page__no-plate">{{ t('司機沒有公開車牌。上車前請先打給司機，或向為你安排的人確認是哪一輛車。') }}</p>
            <div v-else class="confirm-page__plates">
              <PlateTag :hk="trip.driver.hkPlate" :macau="trip.driver.macauPlate" :mainland="trip.driver.mainlandPlate" />
            </div>
            <div v-if="trip.driver.photos.length" class="confirm-page__photos">
              <img v-for="photo in trip.driver.photos" :key="photo" :src="mediaUrl(photo)" :alt="t('司機的車')" loading="lazy" />
            </div>
            <ContactLines :phones="trip.driver.phones" />
          </div>
        </section>
        <section v-else-if="trip.status === 'OPEN'" class="card muted">{{ t('司機安排中，安排好後這裡會顯示司機和車牌。') }}</section>
      </template>

      <!-- Who arranged the trip: the one to ask about changes, the price or anything else. -->
      <section v-if="trip.dispatcher" class="card">
        <span class="role-tag role-tag--blue">{{ t('為你安排的人') }}</span>
        <p class="confirm-page__role-note">{{ t('幫你安排這趟車。行程有問題、要更改或付車費，都找這位。') }}</p>
        <strong class="confirm-page__arranger">
          {{
            trip.dispatcher.name || trip.dispatcher.enName
              ? (isEnglish()
                  ? formatDriverDisplayName(trip.dispatcher.name, trip.dispatcher.enName, 'en')
                  : t(formatDriverDisplayName(trip.dispatcher.name, trip.dispatcher.enName, activeLocale())))
              : t('安排行程的人')
          }}
        </strong>
        <ContactLines :phones="trip.dispatcher.phones" :wechat-id="trip.dispatcher.wechatId" :whatsapp="trip.dispatcher.whatsapp" />
        <!-- The customer stays the dispatcher's whoever drives: their page is where to book next time. -->
        <RouterLink v-if="trip.dispatcher.pageCode" class="button secondary block confirm-page__their-page" :to="`/p/${trip.dispatcher.pageCode}?lang=${activeLocale()}`">
          {{
            trip.dispatcher.name || trip.dispatcher.enName
              ? t(`看${formatDriverDisplayName(trip.dispatcher.name, trip.dispatcher.enName, activeLocale(), { compact: true })}的名片頁，下次直接約`)
              : t('看他的名片頁，下次直接約')
          }}
        </RouterLink>
      </section>

      <section v-if="trip.tripGroup && trip.status !== 'CANCELLED'" class="card">
        <p class="confirm-page__label">{{ t('行程群：你、司機和為你安排的人都在裡面') }}</p>
        <TripGroupJoin :group="trip.tripGroup" />
      </section>

      <!-- 收款: the dispatcher's own ways to be paid; the money goes straight to them. -->
      <section v-if="trip.payment && trip.status !== 'COMPLETED'" class="card confirm-page__pay">
        <span class="confirm-page__label">{{ trip.payment.payee ? t(`付款給 ${trip.payment.payee}`) : t('付款方式') }}</span>
        <strong v-if="trip.payment.amount" class="confirm-page__pay-amount">{{ money(trip.payment.amount) }}</strong>
        <p v-if="trip.payment.paid" class="confirm-page__paid">{{ t('已確認收到你的付款') }}</p>
        <div v-for="method in trip.payment.methods" :key="method.id" class="confirm-page__method">
          <div class="confirm-page__method-head">
            <strong>{{ t(method.label) }}</strong>
            <span v-if="method.label !== PAYMENT_KINDS[method.kind].name" class="hint">{{ t(PAYMENT_KINDS[method.kind].name) }}</span>
          </div>
          <img v-if="method.qrUrl" :src="mediaUrl(method.qrUrl)" :alt="t(`${method.label}收款碼`)" class="confirm-page__method-qr" />
          <p v-if="method.qrUrl" class="hint confirm-page__method-hint">{{ t('長按圖片可以儲存，再到對應的 App 掃碼付款') }}</p>
          <div v-if="method.account" class="confirm-page__method-account">
            <span>{{ method.account }}</span>
            <button class="chip" type="button" @click="copyAccount(method.account)">{{ t('複製') }}</button>
          </div>
        </div>
      </section>

      <!-- The fare goes to whoever arranged the trip, named, never "the driver": the passenger
           would take that for the driver above. -->
      <p v-if="trip.status !== 'COMPLETED'" class="confirm-page__note">
        {{ trip.payment ? t(`車費付給 ${arranger}，平台不經手。付款後請告訴 ${arranger}。`) : t(`車費按你和 ${arranger} 的約定支付，平台不收款。`) }}
      </p>

      <footer class="confirm-page__footer">
        <span>{{ t('由 MasterDriver 司機幫 提供') }}</span>
      </footer>

      <div v-if="!trip.passengerConfirmedAt && trip.status !== 'CANCELLED' && trip.status !== 'COMPLETED'" class="action-bar">
        <button class="button block large" type="button" :disabled="busy" @click="confirm">{{ busy ? t('確認中…') : t('確認行程') }}</button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.confirm-page__lang-row {
  display: flex;
  justify-content: flex-end;
  margin-bottom: var(--space-xs);
}
.confirm-page__title {
  margin: var(--space-sm) 0 var(--space-lg);
  font-size: 20px;
  text-wrap: balance;
}
.confirm-page__done {
  font-weight: 600;
}
.confirm-page__progress {
  margin: 0 0 var(--space-sm);
  color: var(--status-confirmed);
  font-weight: 600;
}
.confirm-page__label {
  margin: 0 0 var(--space-sm);
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
}
/* Under a role tag: who this person is to the passenger, so the driver and the arranger are never mixed up. */
.confirm-page__role-note {
  margin: 0 0 var(--space-sm);
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
}
/* The driver's car, side by side, so the passenger can spot it. */
.confirm-page__photos {
  display: flex;
  gap: var(--space-sm);
  width: 100%;
  margin-bottom: var(--space-sm);
  overflow-x: auto;
}
.confirm-page__photos img {
  flex: 1 1 0;
  min-width: 96px;
  max-width: 100%;
  aspect-ratio: 4 / 3;
  object-fit: cover;
  border-radius: var(--radius-input);
  background: var(--color-tint);
}
.confirm-page__no-plate {
  margin: var(--space-xs) 0 var(--space-sm);
  padding: var(--space-sm) var(--space-md);
  border-radius: var(--radius-input);
  background: var(--color-gold-tint);
  color: var(--color-gold-ink);
  font-size: var(--font-label);
}
.confirm-page__ended {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
  margin-bottom: var(--space-lg);
  padding: var(--space-lg);
  border-radius: var(--radius-card);
  background: var(--status-confirmed-tint);
}
.confirm-page__ended-trip {
  font-weight: 600;
}
.confirm-page__ended strong {
  color: var(--status-confirmed);
  font-size: 20px;
}
.confirm-page__their-page {
  margin-top: var(--space-md);
}
.confirm-page__arranger {
  display: block;
  margin-bottom: var(--space-sm);
  font-size: 17px;
}
.confirm-page__time {
  margin-bottom: var(--space-lg);
  font-size: 24px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
/* 往返: a leg's flight, right under its route. */
.confirm-page__leg-flight {
  margin: var(--space-sm) 0 0;
  color: var(--color-label);
  font-weight: 600;
}
.confirm-page__load {
  margin: var(--space-lg) 0 0;
  padding-top: var(--space-md);
  border-top: 1px solid var(--color-divider);
  color: var(--color-label);
  font-weight: 600;
}
.confirm-page__price {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-top: var(--space-md);
}
.confirm-page__price span {
  color: var(--color-text-secondary);
}
.confirm-page__price strong {
  color: var(--color-gold-ink);
  font-size: 20px;
}
.confirm-page__driver {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
  margin-top: var(--space-sm);
}
.confirm-page__driver strong {
  font-size: 20px;
}
/* Plates large enough to read at the kerb. */
.confirm-page__plates {
  margin: var(--space-sm) 0;
  font-size: 22px;
}
.confirm-page__round-title {
  margin: 0 0 var(--space-sm);
}
.confirm-page__round-name {
  margin-bottom: var(--space-xs);
}
.confirm-page__round-leg + .confirm-page__round-leg {
  margin-top: var(--space-md);
  padding-top: var(--space-md);
  border-top: 1px solid var(--color-border);
}
.confirm-page__transfer {
  margin: var(--space-sm) 0 0;
  color: var(--color-primary);
  font-weight: 600;
}
.confirm-page__pay {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
}
.confirm-page__pay-amount {
  color: var(--color-gold-ink);
  font-size: 24px;
  font-variant-numeric: tabular-nums;
}
.confirm-page__paid {
  margin: 0;
  color: var(--status-confirmed);
  font-weight: 700;
}
.confirm-page__method {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-xs);
  padding-top: var(--space-md);
  margin-top: var(--space-sm);
  border-top: 1px solid var(--color-divider);
}
.confirm-page__method-head {
  display: flex;
  align-items: baseline;
  gap: var(--space-sm);
}
.confirm-page__method-qr {
  align-self: center;
  width: 200px;
  max-width: 100%;
  border-radius: var(--radius-input);
  background: var(--color-surface);
}
.confirm-page__method-hint {
  align-self: center;
  margin: 0;
}
.confirm-page__method-account {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-md);
  align-self: stretch;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.confirm-page__note {
  margin: 0 0 var(--space-md);
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
  text-align: center;
}
.confirm-page__footer {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-sm);
  padding-top: var(--space-md);
  border-top: 1px dashed var(--color-border);
  color: var(--color-text-muted);
  font-size: var(--font-caption);
}
</style>
