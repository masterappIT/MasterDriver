import {
  formatDriverDisplayName,
  formatPlateKindForLocale,
  formatSeatsForLocale,
  formatVehicleTermForLocale,
  toSimplified,
  type PublicLocale,
} from '@masterdriver/shared';

const PLATE_KIND = { SINGLE: '單牌', DUAL: '兩地牌', TRIPLE: '三地牌' } as const;

export interface ShareProfile {
  name: string | null;
  enName?: string | null;
  vehicleType: string | null;
  seats: number | null;
  plateType: keyof typeof PLATE_KIND | null;
}

/**
 * Text the driver pastes with their 名片頁 link (a group, a chat, 朋友圈, WhatsApp). It must say who
 * they are on its own, because WeChat usually shows our link without a preview card. The name,
 * the car and the link; no phone number, the link leads to those.
 */
export function profileShareText(profile: ShareProfile, url: string, locale: PublicLocale = 'zh-Hant'): string {
  if (locale === 'en') {
    const driverName = formatDriverDisplayName(profile.name, profile.enName, 'en', { compact: true });
    const vehicle = formatVehicleTermForLocale(profile.vehicleType, 'en');
    const seats = formatSeatsForLocale(profile.seats, 'en');
    const seatsPart = seats && !vehicle.toLowerCase().includes(`${profile.seats}-seater`) ? seats : null;
    const car = [vehicle || null, seatsPart, formatPlateKindForLocale(profile.plateType, 'en') || null].filter(Boolean).join(' | ');
    return [`[Cross-Border Private Car] ${driverName}`, car || null, `Book direct here, no sign-up required: ${url}`]
      .filter((line): line is string => line !== null)
      .join('\n');
  }
  if (locale === 'zh-Hans') {
    const driverName = toSimplified(profile.name?.trim() || '司機');
    const vehicle = profile.vehicleType ? toSimplified(profile.vehicleType.trim()) : null;
    const seats = formatSeatsForLocale(profile.seats, 'zh-Hans');
    const car = [vehicle, seats || null, formatPlateKindForLocale(profile.plateType, 'zh-Hans') || null].filter(Boolean).join('｜');
    return [`【跨境接送】${driverName}`, car || null, `要用车直接在这里约我，不用注册：${url}`]
      .filter((line): line is string => line !== null)
      .join('\n');
  }
  const car = [profile.vehicleType, profile.seats ? `${profile.seats}座` : null, profile.plateType ? PLATE_KIND[profile.plateType] : null]
    .filter(Boolean)
    .join('｜');
  return [`【跨境接送】${profile.name ?? '司機'}`, car || null, `要用車直接在這裡約我，不用註冊：${url}`]
    .filter((line): line is string => line !== null)
    .join('\n');
}
