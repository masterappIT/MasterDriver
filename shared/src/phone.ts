/** Country codes accepted for sign-in: Hong Kong, mainland China and Macau. */
export const COUNTRY_CODES = ['+852', '+86', '+853'] as const;
export type CountryCode = (typeof COUNTRY_CODES)[number];

const MOBILE_PATTERNS: Record<CountryCode, RegExp> = {
  // Hong Kong mobile numbers are 8 digits starting with 4, 5, 6, 7 or 9.
  '+852': /^[4-79]\d{7}$/,
  // Mainland mobile numbers are 11 digits starting with 1[3-9].
  '+86': /^1[3-9]\d{9}$/,
  // Macau mobile numbers are 8 digits starting with 6.
  '+853': /^6\d{7}$/,
};

/** Removes spaces, dashes and brackets that people type or paste with a number. */
export function normalizePhone(raw: string): string {
  return raw.replace(/[\s\-()]/g, '');
}

export function isValidMobile(countryCode: CountryCode, phone: string): boolean {
  return MOBILE_PATTERNS[countryCode].test(phone);
}

/** Default interface language for a new user: Simplified Chinese for mainland numbers. */
export function defaultLocaleFor(countryCode: CountryCode): 'zh-Hant' | 'zh-Hans' {
  return countryCode === '+86' ? 'zh-Hans' : 'zh-Hant';
}

/**
 * Passenger contact country codes (distinct from driver sign-in COUNTRY_CODES above).
 * Hong Kong, mainland China and Macau stay pinned at the top.
 */
export interface PassengerCountryOption {
  code: string;
  zhHant: string;
  zhHans: string;
  en: string;
}

export const PASSENGER_COUNTRY_OPTIONS: readonly PassengerCountryOption[] = [
  { code: '+852', zhHant: '香港', zhHans: '香港', en: 'HK' },
  { code: '+86', zhHant: '內地', zhHans: '内地', en: 'CN' },
  { code: '+853', zhHant: '澳門', zhHans: '澳门', en: 'MO' },
  { code: '+65', zhHant: '新加坡', zhHans: '新加坡', en: 'SG' },
  { code: '+60', zhHant: '馬來西亞', zhHans: '马来西亚', en: 'MY' },
  { code: '+886', zhHant: '台灣', zhHans: '台湾', en: 'TW' },
  { code: '+81', zhHant: '日本', zhHans: '日本', en: 'JP' },
  { code: '+82', zhHant: '韓國', zhHans: '韩国', en: 'KR' },
  { code: '+66', zhHant: '泰國', zhHans: '泰国', en: 'TH' },
  { code: '+61', zhHant: '澳洲', zhHans: '澳洲', en: 'AU' },
  { code: '+44', zhHant: '英國', zhHans: '英国', en: 'UK' },
  { code: '+1', zhHant: '美加', zhHans: '美加', en: 'US/CA' },
  { code: '+63', zhHant: '菲律賓', zhHans: '菲律宾', en: 'PH' },
  { code: '+62', zhHant: '印尼', zhHans: '印尼', en: 'ID' },
  { code: '+84', zhHant: '越南', zhHans: '越南', en: 'VN' },
  { code: '+91', zhHant: '印度', zhHans: '印度', en: 'IN' },
  { code: '+971', zhHant: '阿聯酋', zhHans: '阿联酋', en: 'AE' },
  { code: '+49', zhHant: '德國', zhHans: '德国', en: 'DE' },
  { code: '+33', zhHant: '法國', zhHans: '法国', en: 'FR' },
  { code: '+64', zhHant: '紐西蘭', zhHans: '新西兰', en: 'NZ' },
] as const;

export const PASSENGER_COUNTRY_CODES: readonly string[] = PASSENGER_COUNTRY_OPTIONS.map((item) => item.code);

/**
 * Strict digit patterns for common passenger regions; other international codes fall back to
 * ITU-T E.164 total length (8 to 15 digits including country code).
 */
const PASSENGER_PATTERNS: Record<string, RegExp> = {
  '+852': /^\d{8}$/,
  '+86': /^1\d{10}$/,
  '+853': /^\d{8}$/,
  '+65': /^\d{8}$/,
  '+1': /^\d{10}$/,
};

const COUNTRY_CODE_PATTERN = /^\+[1-9]\d{0,2}$/;

export function isValidPassengerPhone(countryCode: string, phone: string): boolean {
  const code = countryCode.trim();
  const digits = normalizePhone(phone);
  if (!COUNTRY_CODE_PATTERN.test(code)) return false;
  const pattern = PASSENGER_PATTERNS[code];
  if (pattern) return pattern.test(digits);
  if (!/^\d{6,14}$/.test(digits)) return false;
  const totalDigits = code.length - 1 + digits.length;
  return totalDigits >= 8 && totalDigits <= 15;
}

/** How a passenger phone is stored and shown: "+852 91234567" or "+1 4155550172". */
export function formatPassengerPhone(countryCode: string, phone: string): string {
  return `${countryCode.trim()} ${normalizePhone(phone)}`;
}

const CODES_LONGEST_FIRST = [...PASSENGER_COUNTRY_CODES].sort((a, b) => b.length - a.length);

/**
 * Reads a contact written earlier (an older order, a 名片頁 booking) back into country code
 * and number. Returns null for anything that is not clearly one phone, such as a WeChat ID.
 */
export function splitPassengerPhone(raw: string): { countryCode: string; phone: string } | null {
  const trimmed = raw.trim();
  const separated = /^(\+[1-9]\d{0,2})[\s\-()]+(.+)$/.exec(trimmed);
  if (separated) {
    const countryCode = separated[1];
    const phone = normalizePhone(separated[2]);
    return isValidPassengerPhone(countryCode, phone) ? { countryCode, phone } : null;
  }
  const value = normalizePhone(trimmed);
  if (value.startsWith('+')) {
    for (const code of CODES_LONGEST_FIRST) {
      if (value.startsWith(code)) {
        const phone = value.slice(code.length);
        if (isValidPassengerPhone(code, phone)) return { countryCode: code, phone };
      }
    }
    return null;
  }
  // Without a code, only a mainland mobile is unambiguous; 8 digits could be Hong Kong or Macau.
  if (/^1\d{10}$/.test(value)) return { countryCode: '+86', phone: value };
  return null;
}

export function passengerPhonePlaceholder(countryCode: string): string {
  const code = countryCode.trim();
  if (code === '+86') return '11 位手機號碼';
  if (code === '+852' || code === '+853' || code === '+65') return '8 位數字';
  if (code === '+1') return '10 位數字';
  return '電話號碼（不含區號）';
}

export function passengerPhoneErrorText(countryCode: string): string {
  const code = countryCode.trim();
  if (code === '+86') return '電話請填 11 位內地手機號碼';
  if (code === '+852' || code === '+853' || code === '+65') return '電話請填 8 位數字';
  if (code === '+1') return '電話請填 10 位數字';
  return '請填寫有效的電話號碼';
}
