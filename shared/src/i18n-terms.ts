/**
 * Pure TypeScript multilingual helpers shared by backend (OG cards, share texts) and web
 * (public passenger pages, driver card sheet). Never imports zod so web bundles stay small.
 */

export const PUBLIC_LOCALES = ['zh-Hant', 'zh-Hans', 'en'] as const;
export type PublicLocale = (typeof PUBLIC_LOCALES)[number];

/** Normalizes query parameters or browser language tags to one of the supported public locales. */
export function normalizePublicLocale(raw?: string | null): PublicLocale | null {
  if (!raw || typeof raw !== 'string') return null;
  const tag = raw.trim().toLowerCase().replace(/_/g, '-');
  if (!tag) return null;
  if (tag === 'en' || tag.startsWith('en-')) return 'en';
  if (tag === 'zh-hans' || tag.startsWith('zh-hans-') || tag === 'zh-cn' || tag.startsWith('zh-cn-') || tag === 'zh-sg' || tag.startsWith('zh-sg-')) {
    return 'zh-Hans';
  }
  if (tag === 'zh' || tag.startsWith('zh-')) return 'zh-Hant';
  return null;
}

export const QUOTE_TAG_KEYS = [
  'TOLLS_INCLUDED',
  'PARKING_ACTUAL',
  'AIRPORT_WAIT_60',
  'CASH_ON_BOARD',
  'DOOR_TO_DOOR',
] as const;
export type QuoteTagKey = (typeof QUOTE_TAG_KEYS)[number];

export const QUOTE_TAG_LABELS: Record<QuoteTagKey, Record<PublicLocale, string>> = {
  TOLLS_INCLUDED: {
    'zh-Hant': '已含路橋及過關費',
    'zh-Hans': '已含路桥及过关费',
    en: 'Tolls & border fees included',
  },
  PARKING_ACTUAL: {
    'zh-Hant': '不含停車費（實報實銷）',
    'zh-Hans': '不含停车费（实报实销）',
    en: 'Parking fees excluded (at cost)',
  },
  AIRPORT_WAIT_60: {
    'zh-Hant': '含機場接機免費等候 60 分鐘',
    'zh-Hans': '含机场接机免费等候 60 分钟',
    en: '60 mins free airport pickup waiting',
  },
  CASH_ON_BOARD: {
    'zh-Hant': '可車上付港幣或人民幣現金',
    'zh-Hans': '可车上付港币或人民币现金',
    en: 'HKD / RMB cash on board accepted',
  },
  DOOR_TO_DOOR: {
    'zh-Hant': '點對點專車，不拼車',
    'zh-Hans': '点对点专车，不拼车',
    en: 'Private door-to-door car (no sharing)',
  },
};

export const EN_INTRO_PRESETS = [
  {
    id: 'business',
    label: '商務跨境接送',
    text: 'Experienced cross-border private driver serving Hong Kong, Shenzhen, Macau & Zhuhai. Punctual, clean vehicle, door-to-door service.',
  },
  {
    id: 'airport',
    label: '機場及口岸專車',
    text: 'Direct airport & border pickups (HKIA, Shenzhen Bay, HzMB). Flight tracking included, help with luggage, smooth customs crossing.',
  },
  {
    id: 'family',
    label: '家庭及包車出遊',
    text: 'Spacious MPV for family trips, hotel rides & hourly charter across Greater Bay Area. Safe driving, flexible stops.',
  },
] as const;

const HANT_TO_HANS_PAIRS: readonly [string, string][] = [
  ['師傅', '师傅'],
  ['司機', '司机'],
  ['兩地牌', '两地牌'],
  ['單牌', '单牌'],
  ['澳門', '澳门'],
  ['埃爾法', '埃尔法'],
  ['阿爾法', '阿尔法'],
  ['威爾法', '威尔法'],
  ['奔馳', '奔驰'],
  ['寶馬', '宝马'],
  ['豐田', '丰田'],
  ['別克', '别克'],
  ['比亞迪', '比亚迪'],
  ['商務車', '商务车'],
  ['豪華轎車', '豪华轿车'],
  ['轎車', '轿车'],
  ['銀色', '银色'],
  ['銀', '银'],
  ['藍色', '蓝色'],
  ['藍', '蓝'],
  ['紅色', '红色'],
  ['紅', '红'],
  ['廣東話', '广东话'],
  ['普通話', '普通话'],
  ['國語', '国语'],
  ['潮州話', '潮州话'],
  ['客家話', '客家话'],
  ['閩南語', '闽南语'],
  ['福建話', '福建话'],
  ['西班牙語', '西班牙语'],
  ['粵', '粤'],
  ['語', '语'],
  ['話', '话'],
  ['陳', '陈'],
  ['韓', '韩'],
];

function quickToSimplified(text: string): string {
  let out = text;
  for (const [hant, hans] of HANT_TO_HANS_PAIRS) {
    if (out.includes(hant)) out = out.split(hant).join(hans);
  }
  return out;
}

/**
 * Display name for a driver on public pages, cards and share texts. Never guesses Chinese pinyin:
 * when English has no enName set, returns the saved Chinese name as written.
 */
export function formatDriverDisplayName(
  name: string | null | undefined,
  enName: string | null | undefined,
  locale: PublicLocale,
  options?: { compact?: boolean },
): string {
  const rawName = name?.trim() ?? '';
  const rawEn = enName?.trim() ?? '';
  if (locale === 'en') {
    if (rawEn) {
      if (options?.compact || !rawName || rawName === rawEn) return rawEn;
      return `${rawEn} (${rawName})`;
    }
    return rawName || 'Driver';
  }
  if (locale === 'zh-Hans') {
    return rawName ? quickToSimplified(rawName) : '司机';
  }
  return rawName || '司機';
}

const PLATE_KINDS: Record<'SINGLE' | 'DUAL' | 'TRIPLE', Record<PublicLocale, string>> = {
  SINGLE: { 'zh-Hant': '單牌', 'zh-Hans': '单牌', en: 'Single-Plate' },
  DUAL: { 'zh-Hant': '兩地牌', 'zh-Hans': '两地牌', en: 'Cross-Border Dual-Plate' },
  TRIPLE: { 'zh-Hant': '三地牌', 'zh-Hans': '三地牌', en: 'HK-MO-CN Triple-Plate' },
};

export function formatPlateKindForLocale(
  plateType: 'SINGLE' | 'DUAL' | 'TRIPLE' | null | undefined,
  locale: PublicLocale,
): string {
  if (!plateType) return '';
  return PLATE_KINDS[plateType][locale] ?? '';
}

const PLATE_REGIONS: Record<string, Record<PublicLocale, string>> = {
  香港: { 'zh-Hant': '香港', 'zh-Hans': '香港', en: 'HK' },
  澳門: { 'zh-Hant': '澳門', 'zh-Hans': '澳门', en: 'MO' },
  澳门: { 'zh-Hant': '澳門', 'zh-Hans': '澳门', en: 'MO' },
  粵Z: { 'zh-Hant': '粵Z', 'zh-Hans': '粤Z', en: 'GD-Z' },
  粤Z: { 'zh-Hant': '粵Z', 'zh-Hans': '粤Z', en: 'GD-Z' },
};

export function formatPlateRegionForLocale(region: string, locale: PublicLocale): string {
  const mapped = PLATE_REGIONS[region];
  if (mapped) return mapped[locale];
  return locale === 'zh-Hans' ? quickToSimplified(region) : region;
}

export function formatSeatsForLocale(seats: number | null | undefined, locale: PublicLocale): string {
  if (!seats) return '';
  return locale === 'en' ? `${seats}-Seater` : `${seats}座`;
}

const VEHICLE_PHRASES_EN: readonly [RegExp, string][] = [
  [/(\d+)\s*座\s*(商務車|商务车|七人車|七人车|MPV)/gi, '$1-Seater MPV'],
  [/(\d+)\s*座/g, '$1-Seater'],
  [/埃爾法|埃尔法|阿爾法|阿尔法/g, 'Alphard'],
  [/威爾法|威尔法/g, 'Vellfire'],
  [/奔馳|奔驰|平治/g, 'Mercedes-Benz'],
  [/寶馬|宝马/g, 'BMW'],
  [/特斯拉/g, 'Tesla'],
  [/豐田|丰田/g, 'Toyota'],
  [/別克|别克/g, 'Buick GL8'],
  [/比亞迪|比亚迪/g, 'BYD'],
  [/豪華轎車|豪华轿车/g, 'Luxury Sedan'],
  [/商務車|商务车|七人車|七人车|七座車|七座车/g, 'MPV'],
  [/轎車|轿车/g, 'Sedan'],
  [/豪華|豪华/g, 'Luxury'],
  [/純電|纯电|電動車|电动车/g, 'EV'],
];

export function formatVehicleTermForLocale(vehicleType: string | null | undefined, locale: PublicLocale): string {
  const raw = vehicleType?.trim() ?? '';
  if (!raw) return '';
  if (locale === 'zh-Hant') return raw;
  if (locale === 'zh-Hans') return quickToSimplified(raw);
  let out = raw;
  for (const [pattern, replacement] of VEHICLE_PHRASES_EN) {
    out = out.replace(pattern, ` ${replacement} `);
  }
  return out.replace(/\s+/g, ' ').trim();
}

const COLOR_MAP_EN: Record<string, string> = {
  黑: 'Black',
  黑色: 'Black',
  白: 'White',
  白色: 'White',
  珍珠白: 'Pearl White',
  銀: 'Silver',
  銀色: 'Silver',
  银: 'Silver',
  银色: 'Silver',
  灰: 'Grey',
  灰色: 'Grey',
  藍: 'Blue',
  藍色: 'Blue',
  蓝: 'Blue',
  蓝色: 'Blue',
  金: 'Gold',
  金色: 'Gold',
  香檳金: 'Champagne Gold',
  香槟金: 'Champagne Gold',
  紅: 'Red',
  紅色: 'Red',
  红: 'Red',
  红色: 'Red',
  棕: 'Brown',
  棕色: 'Brown',
};

export function formatColorForLocale(color: string | null | undefined, locale: PublicLocale): string {
  const raw = color?.trim() ?? '';
  if (!raw) return '';
  if (locale === 'zh-Hant') return raw;
  if (locale === 'zh-Hans') return quickToSimplified(raw);
  return COLOR_MAP_EN[raw] ?? raw;
}

const SPOKEN_LANG_MAP_EN: Record<string, string> = {
  粵語: 'Cantonese',
  粤语: 'Cantonese',
  廣東話: 'Cantonese',
  广东话: 'Cantonese',
  普通話: 'Mandarin',
  普通话: 'Mandarin',
  國語: 'Mandarin',
  国语: 'Mandarin',
  中文: 'Chinese',
  英語: 'English',
  英语: 'English',
  英文: 'English',
  English: 'English',
  日語: 'Japanese',
  日语: 'Japanese',
  日文: 'Japanese',
  韓語: 'Korean',
  韩语: 'Korean',
  韓文: 'Korean',
  韩文: 'Korean',
  潮州話: 'Teochew',
  潮州话: 'Teochew',
  客家話: 'Hakka',
  客家话: 'Hakka',
  閩南語: 'Hokkien',
  闽南语: 'Hokkien',
  福建話: 'Hokkien',
  福建话: 'Hokkien',
  法語: 'French',
  法语: 'French',
  西班牙語: 'Spanish',
  西班牙语: 'Spanish',
};

export function formatSpokenLanguageForLocale(lang: string, locale: PublicLocale): string {
  const raw = lang.trim();
  if (!raw) return '';
  if (locale === 'zh-Hant') return raw;
  if (locale === 'zh-Hans') return quickToSimplified(raw);
  return SPOKEN_LANG_MAP_EN[raw] ?? raw;
}

export function formatSpokenLanguagesLine(languages: readonly string[], locale: PublicLocale): string {
  const items = languages.map((lang) => formatSpokenLanguageForLocale(lang, locale)).filter(Boolean);
  if (items.length === 0) return '';
  if (locale === 'en') return `Speaks ${items.join(', ')}`;
  if (locale === 'zh-Hans') return `会说${items.join('、')}`;
  return `會說${items.join('、')}`;
}
