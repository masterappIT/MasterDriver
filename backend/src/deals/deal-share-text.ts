import {
  formatDriverDisplayName,
  formatSeatsForLocale,
  formatVehicleTermForLocale,
  toSimplified,
  type PublicLocale,
} from '@masterdriver/shared';
import { formatPickup } from '../common/hong-kong-time';
import { formatPrice } from '../orders/share-text';

type Currency = 'HKD' | 'CNY' | 'MOP';

const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad2 = (n: number) => String(n).padStart(2, '0');

function formatEnDate(date: Date): { day: string; time: string } {
  const hk = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  return {
    day: `${MONTHS_EN[hk.getUTCMonth()]} ${hk.getUTCDate()} (${DAYS_EN[hk.getUTCDay()]})`,
    time: `${pad2(hk.getUTCHours())}:${pad2(hk.getUTCMinutes())}`,
  };
}

export interface ShareDeal {
  pickupAt: Date;
  pickupUntil: Date | null;
  origin: string;
  destination: string;
  priceMinor: number;
  currency: Currency;
  originalPriceMinor: number | null;
  maxPassengers: number | null;
  maxLuggage: number | null;
  notes: string | null;
}

export interface ShareDealDriver {
  name: string | null;
  enName?: string | null;
  vehicleType: string | null;
  seats: number | null;
}

/**
 * When the deal leaves: 「10/25（六）16:00」, or its 時段 「10/25（六）14:00–18:00」, with the end's
 * date too when the 時段 runs into the next day. In English: "Oct 25 (Sun) 16:00 (HK Time)".
 */
export function formatDealTime(deal: Pick<ShareDeal, 'pickupAt' | 'pickupUntil'>, locale: PublicLocale = 'zh-Hant') {
  if (locale === 'en') {
    const start = formatEnDate(deal.pickupAt);
    if (!deal.pickupUntil) return `${start.day} ${start.time} (HK Time)`;
    const end = formatEnDate(deal.pickupUntil);
    return start.day === end.day
      ? `${start.day} ${start.time}–${end.time} (HK Time)`
      : `${start.day} ${start.time} – ${end.day} ${end.time} (HK Time)`;
  }
  const start = formatPickup(deal.pickupAt);
  if (!deal.pickupUntil) return start;
  const end = formatPickup(deal.pickupUntil);
  const day = (text: string) => text.slice(0, text.indexOf('）') + 1);
  return day(start) === day(end) ? `${start}–${end.slice(day(end).length)}` : `${start} – ${end}`;
}

/** 「包車 RMB¥350（原價 RMB¥500）」 / 「包车 ...」 / "Private Car RMB¥350 (Reg. RMB¥500)". */
export function dealPriceText(deal: Pick<ShareDeal, 'priceMinor' | 'currency' | 'originalPriceMinor'>, locale: PublicLocale = 'zh-Hant') {
  const amount = formatPrice(deal.priceMinor, deal.currency);
  if (locale === 'en') {
    const price = `Private Car ${amount}`;
    return deal.originalPriceMinor !== null ? `${price} (Reg. ${formatPrice(deal.originalPriceMinor, deal.currency)})` : price;
  }
  if (locale === 'zh-Hans') {
    const price = `包车 ${amount}`;
    return deal.originalPriceMinor !== null ? `${price}（原价 ${formatPrice(deal.originalPriceMinor, deal.currency)}）` : price;
  }
  const price = `包車 ${amount}`;
  return deal.originalPriceMinor !== null ? `${price}（原價 ${formatPrice(deal.originalPriceMinor, deal.currency)}）` : price;
}

/**
 * What the driver sends with the deal link: when, where, the car and the price, and that booking
 * needs no account. It must read on its own, since WeChat usually shows the link bare.
 */
export function dealShareText(deal: ShareDeal, driver: ShareDealDriver, url: string, locale: PublicLocale = 'zh-Hant') {
  if (locale === 'en') {
    const heading = `[Special Deal] ${formatDealTime(deal, 'en')} ${deal.origin} → ${deal.destination}`;
    const vehicle = formatVehicleTermForLocale(driver.vehicleType, 'en');
    const seats = driver.seats && !vehicle.toLowerCase().includes(`${driver.seats}-seater`) ? formatSeatsForLocale(driver.seats, 'en') : null;
    const car = [vehicle || null, seats].filter(Boolean).join(' · ');
    const limits = [
      deal.maxPassengers !== null ? `${deal.maxPassengers} pax` : null,
      deal.maxLuggage !== null ? `${deal.maxLuggage} ${deal.maxLuggage === 1 ? 'bag' : 'bags'}` : null,
    ].filter(Boolean);
    const driverName = driver.name || driver.enName ? formatDriverDisplayName(driver.name, driver.enName, 'en', { compact: true }) : '';
    const body = [
      [car || null, dealPriceText(deal, 'en')].filter(Boolean).join(' | '),
      limits.length ? `Up to ${limits.join(', ')}` : null,
      deal.pickupUntil ? 'Flexible pickup within this window' : null,
      deal.notes ? `Notes: ${deal.notes}` : null,
      `${driverName ? `${driverName}'s special deal. ` : ''}Book online, no sign-up needed: ${url}`,
    ].filter((line): line is string => line !== null);
    return { wechat: [heading, ...body].join('\n'), whatsapp: [`*${heading}*`, ...body].join('\n') };
  }
  if (locale === 'zh-Hans') {
    const heading = `【特价车】${formatDealTime(deal, 'zh-Hans')} ${toSimplified(deal.origin)} → ${toSimplified(deal.destination)}`;
    const seats = driver.seats && !driver.vehicleType?.includes(`${driver.seats}座`) ? `${driver.seats}座` : null;
    const car = [driver.vehicleType ? toSimplified(driver.vehicleType) : null, seats].filter(Boolean).join('・');
    const limits = [deal.maxPassengers !== null ? `${deal.maxPassengers} 人` : null, deal.maxLuggage !== null ? `${deal.maxLuggage} 件行李` : null].filter(Boolean);
    const driverName = driver.name ? toSimplified(driver.name) : '';
    const body = [
      [car || null, dealPriceText(deal, 'zh-Hans')].filter(Boolean).join('｜'),
      limits.length ? `最多 ${limits.join('、')}` : null,
      deal.pickupUntil ? '时段内任选出发时间' : null,
      deal.notes ? `备注：${toSimplified(deal.notes)}` : null,
      `${driverName ? `${driverName}的特价车，` : ''}点开预约，不用注册：${url}`,
    ].filter((line): line is string => line !== null);
    return { wechat: [heading, ...body].join('\n'), whatsapp: [`*${heading}*`, ...body].join('\n') };
  }
  const heading = `【特價車】${formatDealTime(deal)} ${deal.origin} → ${deal.destination}`;
  const seats = driver.seats && !driver.vehicleType?.includes(`${driver.seats}座`) ? `${driver.seats}座` : null;
  const car = [driver.vehicleType, seats].filter(Boolean).join('・');
  const limits = [deal.maxPassengers !== null ? `${deal.maxPassengers} 人` : null, deal.maxLuggage !== null ? `${deal.maxLuggage} 件行李` : null].filter(Boolean);
  const body = [
    [car || null, dealPriceText(deal)].filter(Boolean).join('｜'),
    limits.length ? `最多 ${limits.join('、')}` : null,
    deal.pickupUntil ? '時段內任選出發時間' : null,
    deal.notes ? `備註：${deal.notes}` : null,
    `${driver.name ? `${driver.name}的特價車，` : ''}點開預約，不用註冊：${url}`,
  ].filter((line): line is string => line !== null);
  return { wechat: [heading, ...body].join('\n'), whatsapp: [`*${heading}*`, ...body].join('\n') };
}

/** Share URLs and texts for all three public locales, each link carrying ?lang=. */
export function dealShareByLocale(deal: ShareDeal, driver: ShareDealDriver, baseUrl: string) {
  const clean = baseUrl.split('?')[0];
  const build = (locale: PublicLocale) => {
    const url = `${clean}?lang=${locale}`;
    return { url, ...dealShareText(deal, driver, url, locale) };
  };
  return {
    'zh-Hant': build('zh-Hant'),
    'zh-Hans': build('zh-Hans'),
    en: build('en'),
  };
}
