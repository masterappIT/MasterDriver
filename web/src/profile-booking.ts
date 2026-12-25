import type { PublicLocale } from '@masterdriver/shared/i18n-terms';

export const QUICK_PORTS: Record<PublicLocale, readonly string[]> = {
  'zh-Hant': ['香港國際機場', '深圳灣口岸', '西九龍高鐵站', '皇崗口岸', '港珠澳大橋口岸', '澳門機場'],
  'zh-Hans': ['香港国际机场', '深圳湾口岸', '西九龙高铁站', '皇岗口岸', '港珠澳大桥口岸', '澳门机场'],
  en: ['HK Intl Airport', 'Shenzhen Bay Port', 'West Kowloon Station', 'Huanggang Port', 'HZMB HK Port', 'Macau Airport'],
};

export const QUICK_NEEDS: Record<PublicLocale, readonly string[]> = {
  'zh-Hant': ['需要兒童座椅', '大件行李', '舉牌接機', '帶寵物'],
  'zh-Hans': ['需要儿童座椅', '大件行李', '举牌接机', '带宠物'],
  en: ['Child seat needed', 'Large luggage', 'Meet & greet sign', 'Traveling with pet'],
};

export const SAVED_CONTACT_KEY = 'md-public-booking-contact';

export interface SavedBookingContact {
  passengerName: string;
  passengerCountry: string;
  passengerPhone: string;
  passengerWechat: string;
}

const HK_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const MAX_NOTES_LENGTH = 500;
const LOCAL_INPUT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

const pad = (value: number) => String(value).padStart(2, '0');

function toHkInput(date: Date): string {
  const hk = new Date(date.getTime() + HK_OFFSET_MS);
  return `${hk.getUTCFullYear()}-${pad(hk.getUTCMonth() + 1)}-${pad(hk.getUTCDate())}T${pad(hk.getUTCHours())}:${pad(hk.getUTCMinutes())}`;
}

function parseHkInput(localInput: string): Date | null {
  const match = LOCAL_INPUT_RE.exec(localInput.trim());
  if (!match) return null;
  const [, y, m, d, h, min] = match;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), Number(h), Number(min)) - HK_OFFSET_MS);
  return Number.isNaN(date.getTime()) ? null : date;
}

function hkDayAt(now: Date, daysAhead: number, hour: number, minute: number): Date {
  const hk = new Date(now.getTime() + HK_OFFSET_MS);
  return new Date(Date.UTC(hk.getUTCFullYear(), hk.getUTCMonth(), hk.getUTCDate() + daysAhead, hour, minute) - HK_OFFSET_MS);
}

/** Tomorrow at 09:00 Hong Kong time (UTC+8). */
export function defaultPickupInput(now = new Date()): string {
  return toHkInput(hkDayAt(now, 1, 9, 0));
}

/**
 * Computes a quick Today / Tomorrow / Day-after pickup value in Hong Kong time (UTC+8).
 * Keeps the user's current HH:MM when valid and sufficiently in the future.
 */
export function quickDayPickupInput(daysAhead: 0 | 1 | 2, currentPickup = '', now = new Date()): string {
  const current = parseHkInput(currentPickup);
  const currentHk = current ? new Date(current.getTime() + HK_OFFSET_MS) : null;
  const hour = currentHk ? currentHk.getUTCHours() : 9;
  const minute = currentHk ? currentHk.getUTCMinutes() : 0;

  if (daysAhead === 0) {
    const candidate = hkDayAt(now, 0, hour, minute);
    if (candidate.getTime() > now.getTime() + 30 * MINUTE_MS) return toHkInput(candidate);
    const soon = new Date(now.getTime() + 2 * HOUR_MS);
    const soonHk = new Date(soon.getTime() + HK_OFFSET_MS);
    const rounded = new Date(Date.UTC(soonHk.getUTCFullYear(), soonHk.getUTCMonth(), soonHk.getUTCDate(), soonHk.getUTCHours(), 0) - HK_OFFSET_MS);
    if (rounded.getTime() > now.getTime()) return toHkInput(rounded);
    return toHkInput(new Date(now.getTime() + HOUR_MS));
  }

  return toHkInput(hkDayAt(now, daysAhead, hour, minute));
}

/** Adds whole hours to a Hong Kong `YYYY-MM-DDTHH:MM` value. */
export function plusHoursInput(localInput: string, hours: number): string {
  const date = parseHkInput(localInput);
  if (!date) return defaultPickupInput();
  return toHkInput(new Date(date.getTime() + hours * HOUR_MS));
}

/** Whether any route point refers to an airport (Traditional, Simplified, or English). */
export function isAirportRoute(places: readonly string[]): boolean {
  return places.some((place) => /機場|机场|airport/i.test(place));
}

/** Normalizes and merges an optional flight number into booking notes without duplicating it. */
export function mergeFlightIntoNotes(flightNo: string, notes: string, locale: PublicLocale): string {
  const code = flightNo.replace(/\s+/g, '').toUpperCase().slice(0, 20);
  const cleanNotes = notes.trim();
  if (!code) return cleanNotes.slice(0, MAX_NOTES_LENGTH);
  if (cleanNotes.toUpperCase().includes(code)) return cleanNotes.slice(0, MAX_NOTES_LENGTH);
  const prefix = locale === 'en' ? `Flight: ${code}` : `航班號：${code}`;
  if (!cleanNotes) return prefix.slice(0, MAX_NOTES_LENGTH);
  const sep = locale === 'en' ? ', ' : '、';
  const combined = `${prefix}${sep}${cleanNotes}`;
  return combined.slice(0, MAX_NOTES_LENGTH);
}

/** Checks whether a quick-need tag is already present in notes. */
export function hasNoteTag(notes: string, tag: string): boolean {
  const needle = tag.trim();
  if (!needle) return false;
  return notes
    .split(/[、,，\n]/)
    .map((part) => part.trim())
    .includes(needle);
}

/** Adds or removes a quick-need tag inside notes while preserving custom user text. */
export function toggleNoteTag(notes: string, tag: string, locale: PublicLocale): string {
  const needle = tag.trim();
  if (!needle) return notes;
  const parts = notes
    .split(/[、,，]/)
    .map((part) => part.trim())
    .filter(Boolean);
  const sep = locale === 'en' ? ', ' : '、';
  const exists = parts.includes(needle);
  const next = exists ? parts.filter((part) => part !== needle) : [...parts, needle];
  return next.join(sep).slice(0, MAX_NOTES_LENGTH);
}

/** Soft, non-blocking seat warning when passenger count exceeds vehicle seats minus the driver. */
export function exceedsVehicleSeats(passengers: number, seats: number | null | undefined): { exceeded: boolean; recommendedMax: number } {
  if (typeof seats !== 'number' || !Number.isFinite(seats) || seats <= 1) {
    return { exceeded: false, recommendedMax: 0 };
  }
  const recommendedMax = Math.floor(seats) - 1;
  return { exceeded: passengers > recommendedMax, recommendedMax };
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function readSavedContact(storage: StorageLike | null = defaultStorage()): SavedBookingContact | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(SAVED_CONTACT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedBookingContact> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    const passengerName = typeof parsed.passengerName === 'string' ? parsed.passengerName.trim().slice(0, 40) : '';
    const passengerCountry =
      typeof parsed.passengerCountry === 'string' && /^\+[1-9]\d{0,2}$/.test(parsed.passengerCountry.trim())
        ? parsed.passengerCountry.trim()
        : '+852';
    const passengerPhone = typeof parsed.passengerPhone === 'string' ? parsed.passengerPhone.trim().slice(0, 20) : '';
    const passengerWechat = typeof parsed.passengerWechat === 'string' ? parsed.passengerWechat.trim().slice(0, 60) : '';
    if (!passengerName && !passengerPhone) return null;
    return { passengerName, passengerCountry, passengerPhone, passengerWechat };
  } catch {
    return null;
  }
}

export function writeSavedContact(contact: SavedBookingContact, storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    const safe: SavedBookingContact = {
      passengerName: contact.passengerName.trim().slice(0, 40),
      passengerCountry: /^\+[1-9]\d{0,2}$/.test(contact.passengerCountry.trim()) ? contact.passengerCountry.trim() : '+852',
      passengerPhone: contact.passengerPhone.trim().slice(0, 20),
      passengerWechat: contact.passengerWechat.trim().slice(0, 60),
    };
    storage.setItem(SAVED_CONTACT_KEY, JSON.stringify(safe));
  } catch {
    /* ignore storage quota or privacy-mode failures */
  }
}

export function clearSavedContact(storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(SAVED_CONTACT_KEY);
  } catch {
    /* ignore */
  }
}

/** Returns Hong Kong calendar day offset (0 = today, 1 = tomorrow, 2 = day after) or null. */
export function hkDayChipFor(localInput: string, now = new Date()): 0 | 1 | 2 | null {
  const date = parseHkInput(localInput);
  if (!date) return null;
  const targetHk = new Date(date.getTime() + HK_OFFSET_MS);
  const nowHk = new Date(now.getTime() + HK_OFFSET_MS);
  const targetStart = Date.UTC(targetHk.getUTCFullYear(), targetHk.getUTCMonth(), targetHk.getUTCDate());
  const nowStart = Date.UTC(nowHk.getUTCFullYear(), nowHk.getUTCMonth(), nowHk.getUTCDate());
  const diffDays = Math.round((targetStart - nowStart) / DAY_MS);
  return diffDays === 0 || diffDays === 1 || diffDays === 2 ? diffDays : null;
}

/** Savings between a special deal's original price and discounted price (same currency only). */
export function dealSavings(
  price: { amount: number; currency: string },
  originalPrice: { amount: number; currency: string } | null | undefined,
): { amount: number; currency: string } | null {
  if (!originalPrice || originalPrice.currency !== price.currency) return null;
  const diff = Math.round((originalPrice.amount - price.amount) * 100) / 100;
  return diff > 0 ? { amount: diff, currency: price.currency } : null;
}
