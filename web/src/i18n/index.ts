import { ref } from 'vue';
import { normalizePublicLocale, type PublicLocale } from '@masterdriver/shared/i18n-terms';

export type Language = 'zh-Hant' | 'zh-Hans';
export type { PublicLocale };

const KEY = 'md-language';
const PUBLIC_KEY = 'md-public-language';

const read = (): Language | null => {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'zh-Hans' || value === 'zh-Hant' ? value : null;
  } catch {
    return null;
  }
};

const readPublic = (): PublicLocale | null => {
  try {
    return normalizePublicLocale(sessionStorage.getItem(PUBLIC_KEY));
  } catch {
    return null;
  }
};

/** Hong Kong and Macau numbers read Traditional, mainland numbers Simplified, unless the user picked one. */
export const languageForCountryCode = (countryCode?: string | null): Language =>
  countryCode === '+86' ? 'zh-Hans' : 'zh-Hant';

export const language = ref<Language>(read() ?? 'zh-Hant');
/** Isolated locale for public passenger pages (/p/, /b/, /c/); never touches localStorage['md-language']. */
export const publicLanguage = ref<PublicLocale | null>(null);
/** Tracks whether the current public visit arrived with an explicit ?lang= query or manual pick. */
let publicExplicit = false;

const HAS_CJK = /[㐀-鿿]/;
/** The Simplified converter and its character table are only downloaded when needed. */
let convert: ((text: string) => string) | null = null;
const converterReady = ref(false);
let convertPromise: Promise<void> | null = null;

/** The English dictionary for public passenger pages is only downloaded when needed. */
let englishTranslator: ((text: string) => string) | null = null;
const englishReady = ref(false);
let englishPromise: Promise<void> | null = null;

function ensureConverter(): Promise<void> {
  if (convert) return Promise.resolve();
  if (!convertPromise) {
    convertPromise = import('./convert').then((module) => {
      convert = module.toSimplified;
      converterReady.value = true;
    });
  }
  return convertPromise;
}

function ensureEnglish(): Promise<void> {
  if (englishTranslator) return Promise.resolve();
  if (!englishPromise) {
    englishPromise = import('./en').then((module) => {
      englishTranslator = module.translateEn;
      englishReady.value = true;
    });
  }
  return englishPromise;
}

export function ensureLocaleReady(locale: PublicLocale): Promise<void> {
  if (locale === 'zh-Hans') return ensureConverter();
  if (locale === 'en') return ensureEnglish();
  return Promise.resolve();
}

if (language.value === 'zh-Hans') void ensureConverter();

export function isPublicI18nPath(path: string): boolean {
  return path.startsWith('/p/') || path.startsWith('/b/') || path.startsWith('/c/') || path.startsWith('/d/');
}

export function detectBrowserPublicLocale(): PublicLocale {
  if (typeof navigator === 'undefined') return 'zh-Hant';
  const list = Array.isArray(navigator.languages) && navigator.languages.length ? navigator.languages : [navigator.language];
  for (const raw of list) {
    const mapped = normalizePublicLocale(raw);
    if (mapped) return mapped;
  }
  return 'zh-Hant';
}

export function activeLocale(): PublicLocale {
  return publicLanguage.value ?? language.value;
}

export function isEnglish(): boolean {
  return activeLocale() === 'en';
}

export function setLanguage(value: Language, remember = true) {
  language.value = value;
  if (value === 'zh-Hans') void ensureConverter();
  if (!publicLanguage.value && typeof document !== 'undefined') document.documentElement.lang = value;
  if (!remember) return;
  try {
    localStorage.setItem(KEY, value);
  } catch {
    /* the choice still applies until the page is reloaded */
  }
}

export function setPublicLanguage(value: PublicLocale, remember = true) {
  publicLanguage.value = value;
  publicExplicit = true;
  if (value === 'zh-Hans') void ensureConverter();
  if (value === 'en') void ensureEnglish();
  if (typeof document !== 'undefined') document.documentElement.lang = value;
  if (!remember) return;
  try {
    sessionStorage.setItem(PUBLIC_KEY, value);
  } catch {
    /* the choice still applies until the tab closes */
  }
}

export function initPublicLanguage(queryLang?: unknown, fallbackLocale?: string | null): PublicLocale {
  const fromQuery = typeof queryLang === 'string' ? normalizePublicLocale(queryLang) : null;
  const fromSession = readPublic();
  const fromFallback = normalizePublicLocale(fallbackLocale);
  const chosen = fromQuery ?? fromSession ?? fromFallback ?? detectBrowserPublicLocale();
  publicExplicit = Boolean(fromQuery || fromSession);
  publicLanguage.value = chosen;
  if (chosen === 'zh-Hans') void ensureConverter();
  if (chosen === 'en') void ensureEnglish();
  if (typeof document !== 'undefined') document.documentElement.lang = chosen;
  return chosen;
}

/** Applies a booking's stored locale only when the passenger didn't specify ?lang= or choose manually. */
export function adoptPublicFallbackLanguage(locale?: string | null) {
  if (publicExplicit || !publicLanguage.value) return;
  const mapped = normalizePublicLocale(locale);
  if (!mapped) return;
  publicLanguage.value = mapped;
  if (mapped === 'zh-Hans') void ensureConverter();
  if (mapped === 'en') void ensureEnglish();
  if (typeof document !== 'undefined') document.documentElement.lang = mapped;
}

export function clearPublicLanguage() {
  if (publicLanguage.value === null) return;
  publicLanguage.value = null;
  publicExplicit = false;
  if (typeof document !== 'undefined') document.documentElement.lang = language.value;
}

/** Follows the account's region unless the user chose a language on this device. */
export function adoptAccountLanguage(locale: string) {
  if (read()) return;
  setLanguage(locale === 'zh-Hans' ? 'zh-Hans' : 'zh-Hant', false);
}

/** Translates text for a specific target locale (used by Canvas NameCardSheet rendering). */
export function tForLocale(text: string, locale: PublicLocale): string {
  if (locale === 'zh-Hant' || !HAS_CJK.test(text)) return text;
  if (locale === 'zh-Hans') return converterReady.value && convert ? convert(text) : text;
  return englishReady.value && englishTranslator ? englishTranslator(text) : text;
}

/** Text in the chosen language; non-Chinese text is returned unchanged. */
export function t(text: string): string {
  const current = publicLanguage.value ?? language.value;
  if (current === 'zh-Hant' || !HAS_CJK.test(text)) return text;
  if (current === 'zh-Hans') {
    // Reading converterReady makes templates re-render once the table has loaded.
    return converterReady.value && convert ? convert(text) : text;
  }
  return englishReady.value && englishTranslator ? englishTranslator(text) : text;
}
