<script setup lang="ts">
import { ref } from 'vue';
import {
  formatColorForLocale,
  formatDriverDisplayName,
  formatPlateKindForLocale,
  formatSeatsForLocale,
  formatVehicleTermForLocale,
} from '@masterdriver/shared/i18n-terms';
import type { CarpoolCar } from '../carpool';
import { plateKind } from '../format';
import { activeLocale, isEnglish, t } from '../i18n';
import { mediaUrl } from '../native';
import AppIcon from './AppIcon.vue';
import ContactLines from './ContactLines.vue';
import PhotoLightbox from './PhotoLightbox.vue';
import PlateTag from './PlateTag.vue';

/**
 * The car a 拼車 passenger looks for: who drives, the vehicle and its photo, the plates unless
 * the driver keeps them from passengers, and how to reach the driver when the page may say.
 */
defineProps<{ car: CarpoolCar; showPlates?: boolean }>();

const lightboxOpen = ref(false);
const lightboxIndex = ref(0);

function openPhoto(index: number) {
  lightboxIndex.value = index;
  lightboxOpen.value = true;
}

const displayName = (car: CarpoolCar) => {
  const name = formatDriverDisplayName(car.name, car.enName, activeLocale());
  return isEnglish() ? name : t(name);
};

const avatarChar = (car: CarpoolCar) => {
  const name = displayName(car).trim();
  return name ? name.slice(0, 1).toUpperCase() : 'D';
};

const vehicleLine = (car: CarpoolCar) => {
  if (isEnglish()) {
    const vehicle = formatVehicleTermForLocale(car.vehicleType, 'en');
    const seats = formatSeatsForLocale(car.seats, 'en');
    const seatsPart = seats && !vehicle.toLowerCase().includes(`${car.seats}-seater`) ? seats : '';
    const color = formatColorForLocale(car.color, 'en');
    const kind = formatPlateKindForLocale(car.plateType, 'en');
    return [vehicle, seatsPart, color, kind].filter(Boolean).join(' · ');
  }
  const seats = car.seats ? `${car.seats}座` : '';
  return t([car.vehicleType, car.vehicleType?.includes(seats) ? '' : seats, car.color, plateKind(car)].filter(Boolean).join('・'));
};
</script>

<template>
  <div class="carpool-car">
    <div v-if="car.photos.length" class="carpool-car__photos">
      <button type="button" class="carpool-car__photo-btn pressable" :aria-label="t('點圖看大圖')" @click="openPhoto(0)">
        <img :src="mediaUrl(car.photos[0])" :alt="t('司機的車')" loading="lazy" />
        <span class="carpool-car__zoom">
          <AppIcon name="zoom" :size="13" />
          <span v-if="car.photos.length > 1">1 / {{ car.photos.length }}</span>
        </span>
      </button>
    </div>
    <div class="carpool-car__identity">
      <div class="carpool-car__avatar" aria-hidden="true">{{ avatarChar(car) }}</div>
      <div class="carpool-car__identity-text">
        <strong class="carpool-car__name">{{ displayName(car) }}</strong>
        <span class="carpool-car__vehicle">{{ vehicleLine(car) }}</span>
      </div>
    </div>
    <span v-if="car.completedTrips > 0" class="carpool-car__trips">{{ t(`已在 MasterDriver 完成 ${car.completedTrips} 張單`) }}</span>
    <template v-if="showPlates">
      <p v-if="car.platesHidden" class="carpool-car__no-plate">{{ t('司機沒有公開車牌。上車前請先打給司機，確認是哪一輛車。') }}</p>
      <div v-else class="carpool-car__plates"><PlateTag :hk="car.hkPlate" :macau="car.macauPlate" :mainland="car.mainlandPlate" /></div>
    </template>
    <ContactLines v-if="car.phones.length || car.wechatId || car.whatsapp" :phones="car.phones" :wechat-id="car.wechatId" :whatsapp="car.whatsapp" />
    <RouterLink v-if="car.pageCode" class="carpool-car__page" :to="`/p/${car.pageCode}?lang=${activeLocale()}`">{{ t('看司機的名片頁') }}</RouterLink>
    <PhotoLightbox :photos="car.photos" :start-index="lightboxIndex" :open="lightboxOpen" alt="司機的車" @close="lightboxOpen = false" />
  </div>
</template>

<style scoped>
.carpool-car {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-xs);
}
.carpool-car__photos {
  display: flex;
  width: 100%;
  margin-bottom: var(--space-sm);
}
.carpool-car__photo-btn {
  position: relative;
  display: block;
  width: 100%;
  padding: 0;
  border: none;
  border-radius: var(--radius-input);
  overflow: hidden;
  background: var(--color-tint);
  cursor: pointer;
}
.carpool-car__photo-btn img {
  display: block;
  width: 100%;
  aspect-ratio: 4 / 3;
  object-fit: cover;
}
.carpool-car__zoom {
  position: absolute;
  right: 8px;
  top: 8px;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px 8px;
  border-radius: var(--radius-pill);
  background: rgba(15, 23, 42, 0.56);
  color: #ffffff;
  font-size: 12px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.carpool-car__identity {
  display: flex;
  align-items: center;
  gap: var(--space-md);
}
.carpool-car__avatar {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, var(--color-primary) 0%, var(--color-teal) 100%);
  color: var(--color-on-primary);
  font-size: 18px;
  font-weight: 800;
}
.carpool-car__identity-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.carpool-car__name {
  font-size: 19px;
}
.carpool-car__vehicle {
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
}
.carpool-car__trips {
  margin-top: var(--space-xs);
  padding: 2px var(--space-sm);
  border-radius: var(--radius-pill);
  background: var(--color-gold-tint);
  color: var(--color-gold-ink);
  font-size: var(--font-caption);
  font-weight: 700;
}
.carpool-car__plates {
  margin: var(--space-sm) 0;
  font-size: 22px;
}
.carpool-car__no-plate {
  margin: var(--space-xs) 0;
  color: var(--color-gold-ink);
}
.carpool-car__page {
  margin-top: var(--space-xs);
  font-weight: 600;
}
</style>
