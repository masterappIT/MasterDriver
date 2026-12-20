import { reactive } from 'vue';
import { invalidateAppData, shouldInvalidateOnWrite } from './cache-events';
import { adoptAccountLanguage, t } from './i18n';
import { apiUrl, clearOfflineTrips, clientHeaders, isNativeApp, nativeGet, nativeRemove, nativeSet } from './native';
import { clearPreferencesMemory } from './preferences';

const TOKEN_KEY = 'md-token';
const SESSION_CACHE_KEY = 'md-session-v1';
let memoryToken: string | null = null;
let nativeTokenHydrated = false;
const beforeSignOutHooks: (() => Promise<void>)[] = [];

interface CachedSession {
  v: 1;
  updatedAt: string;
  user: User;
  profile: Profile | null;
}

export function registerBeforeSignOut(hook: () => Promise<void>) {
  beforeSignOutHooks.push(hook);
}

export interface User {
  id: string;
  /** 用戶編號 (2026-11-28): six characters, MasterBox's 客戶編號. Not shown to the driver. */
  code: string;
  countryCode: string;
  phone: string;
  locale: string;
}

export interface Profile {
  name: string;
  /** Null on a profile saved before these were asked. */
  vehicleOwnership: 'HK' | 'MACAU' | 'MAINLAND' | null;
  plateType: 'SINGLE' | 'DUAL' | 'TRIPLE' | null;
  hkPlate: string | null;
  macauPlate: string | null;
  mainlandPlate: string | null;
  vehicleType: string | null;
  seats: number | null;
  color: string | null;
  /** 港澳號碼 and 內地號碼 as stored: "+852 91234567", "+86 13800001111". */
  hkMacauPhone: string | null;
  mainlandPhone: string | null;
  /** The plates are not shown to passengers. */
  hidePlates: boolean;
}

export const session = reactive<{ user: User | null; profile: Profile | null; checked: boolean; verified: boolean }>({
  user: null,
  profile: null,
  checked: false,
  verified: false,
});

function saveCachedSession(user: User, profile: Profile | null) {
  const payload: CachedSession = { v: 1, updatedAt: new Date().toISOString(), user, profile };
  void nativeSet(SESSION_CACHE_KEY, JSON.stringify(payload));
}

function clearCachedSession() {
  void nativeRemove(SESSION_CACHE_KEY);
}

export function updateSessionProfile(profile: Profile | null) {
  session.profile = profile;
  if (session.user) saveCachedSession(session.user, profile);
}

async function readCachedSession(): Promise<CachedSession | null> {
  const raw = await nativeGet(SESSION_CACHE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CachedSession>;
    if (parsed?.v !== 1 || !parsed.user?.id) return null;
    return {
      v: 1,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      user: parsed.user,
      profile: parsed.profile ?? null,
    };
  } catch {
    return null;
  }
}

/**
 * The sign-in token lives in an httpOnly cookie set by the API and, as a
 * fallback, in localStorage: the WeChat browser sometimes clears one of them.
 */
export function storedToken() {
  if (memoryToken) return memoryToken;
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function rememberToken(token: string | null) {
  memoryToken = token;
  if (token) {
    void nativeSet(TOKEN_KEY, token);
  } else {
    void nativeRemove(TOKEN_KEY);
    clearCachedSession();
    clearPreferencesMemory(session.user?.id);
    void clearOfflineTrips();
  }
}

async function hydrateTokenOnce() {
  if (nativeTokenHydrated) return;
  nativeTokenHydrated = true;
  if (!isNativeApp) return;
  const saved = await nativeGet(TOKEN_KEY);
  if (saved) {
    memoryToken = saved;
    try {
      localStorage.setItem(TOKEN_KEY, saved);
    } catch {
      /* ignore */
    }
  }
}

const ERROR_TEXT: Record<string, string> = {
  VALIDATION_FAILED: '資料不正確，請檢查後再試',
  SIGN_IN_REQUIRED: '請先登入',
  OTP_TOO_FREQUENT: '驗證碼已發送，請稍後再申請',
  OTP_LIMIT_REACHED: '申請次數太多，請一小時後再試',
  OTP_INVALID: '驗證碼不正確或已過期',
  OTP_LOCKED: '錯誤次數太多，請重新申請驗證碼',
  SMS_NOT_CONFIGURED: '暫時無法發送簡訊，請聯絡客服',
  SMS_SEND_FAILED: '簡訊發送失敗，請稍後再試',
  ORDER_NOT_FOUND: '找不到這張單',
  CANNOT_CLAIM_OWN_ORDER: '不能搶自己出的單',
  PROFILE_REQUIRED: '請先填寫司機資料',
  ACCOUNT_SUSPENDED: '這個帳號已被停用，如有疑問請聯絡客服',
  TEAM_ONLY: '這張單只限車隊成員搶',
  INVALID_ORDER_STATUS: '這張單的狀態已經改變，請重新整理',
  DRIVER_PRICE_LOCKED: '已有司機接單，出單價不能再改',
  QUOTA_EXCEEDED: '本月出單額度已用完',
  FEATURE_NOT_AVAILABLE: '你目前的方案沒有這個功能',
  INSUFFICIENT_CREDITS: isNativeApp ? '目前無法出單，請聯絡客服了解帳號狀態' : '點數不足，請先充值',
  USER_HAS_ACTIVE_ORDERS: '還有與其他人進行中的訂單或拼車，請先完成或取消後再刪除帳號',
  QR_IMAGE_INVALID: '請上傳 400 KB 以內的 PNG、JPG 或 WebP 圖片',
  GROUP_INVITE_LIMIT: '最多只能加入 5 個群',
  GROUP_INVITE_NOT_FOUND: '找不到這個群',
  LEG_BEFORE_PREVIOUS: '第 2 段（或回程）的時間不能早於第 1 段（或去程）',
  ONE_LEG_PER_DRIVER: '一張接駁單，同一位司機只能接其中一段',
  FAVORITES_FIRST: '這張單先給出單者的常用司機搶，稍後才開放給所有人',
  NOTHING_CHANGED: '行程沒有改變',
  NOT_A_TRANSFER: '只有接駁單才有接駁位置',
  ONE_JOURNEY_KIND: '一張單只能選往返或接駁其中一種',
  SELF_DRIVE_BOTH_LEGS: '同一位司機來回時，自己做就是兩程都自己開',
  RETURN_TIME_REQUIRED: '往返請填回程時間',
  RETURN_BEFORE_PICKUP: '回程的時間要晚於去程',
  DRIVER_NOT_FOUND: '只能標記接過你的單的司機',
  TRIP_PRICE_ON_FIRST_LEG: '接駁單整張單只有一個乘客價，請在第 1 段修改',
  PROFILE_PAGE_NOT_FOUND: '找不到這個名片頁，或司機尚未公開',
  PROFILE_PAGE_BLOCKED: '你的名片頁已被平台下架，請聯絡客服',
  BOOKING_NOT_FOUND: '找不到這個預約',
  BOOKING_NOT_OPEN: '這個預約已經結束，不能再更改',
  BOOKING_IN_THE_PAST: '請選擇將來的時間',
  BOOKING_LIMIT: '今天送出的預約太多了，請直接聯絡司機',
  BOOKING_PAGE_FULL: '這位司機今天的預約已滿，請直接聯絡司機或明天再試',
  BOOKING_PAUSED: '這位司機目前暫停線上預約，請直接聯絡司機',
  BOOKING_TOO_FAR: '請選擇 180 天內的日期',
  BOOKING_DUPLICATE: '你剛才已送出過相同的預約，請查看原本的連結或直接聯絡司機',
  BOOKING_PHONE_LIMIT: '這個電話今天送出的預約太多了，請直接聯絡司機',
  BOOKING_CROSS_DRIVER_LIMIT: '短時間內向太多司機送出預約，請稍後再試或直接聯絡司機',
  PASSENGER_BLOCKED: '目前無法向這位司機送出預約',
  SUBMISSION_REJECTED: '送出異常，請重新確認資料後再試',
  INVALID_PLACE: '請輸入有效的上車及目的地（至少兩個字元）',
  ORDER_DUPLICATE: '你剛才已建立過相同的行程，請到訂單列表查看',
  ORDER_RATE_LIMIT: '出單過於頻繁，請稍後再試',
  POOL_BLOCKED: '此帳號目前無法將訂單放入接單池，如有疑問請聯絡客服',
  POOL_OPEN_LIMIT: '你目前在接單池中的有效訂單已達上限，請先取消或等待司機接單',
  CLAIM_RELEASE_COOLDOWN: '近期取消接單次數較多，暫停搶單一段時間，請稍後再試',
  DEAL_OPEN_LIMIT: '目前進行中的特價車已達上限，請先關閉或刪除舊的特價車',
  CARPOOL_OPEN_LIMIT: '目前進行中的拼車已達上限，請先停止或取消舊的拼車',
  CARPOOL_PHONE_LIMIT: '這個電話今天報位的次數太多了，請直接聯絡司機',
  CARPOOL_DRIVER_LIMIT: '這位司機今天的拼車報位已滿，請直接聯絡司機',
  BLOCKED_PASSENGER_NOT_FOUND: '找不到這筆封鎖紀錄',
  PHOTO_TYPE: '照片只接受 PNG、JPG 或 WebP',
  PHOTO_TOO_LARGE: '照片太大，上限 5 MB',
  PHOTO_LIMIT: '車輛照片只可以放一張，要換請先刪除現有的',
  PHOTO_NOT_FOUND: '找不到這張照片',
  VEHICLE_TYPE_REQUIRED: '請填車型，例如 7座',
  PASSENGER_NAME_REQUIRED: '請填乘客稱呼，例如 王小姐',
  HK_MACAU_PHONE_REQUIRED: '請填港澳號碼',
  MAINLAND_PHONE_REQUIRED: '請填內地號碼',
  NETWORK_UNSTABLE: '網路不穩，沒有載入成功，請稍後重新載入',
  CARPOOL_NOT_FOUND: '找不到這個拼車',
  CARPOOL_SEAT_NOT_FOUND: '找不到這個報位',
  CARPOOL_SEATS_REQUIRED: '請先在司機資料填上車的座位數',
  CARPOOL_TOO_MANY_SEATS: '座位數不能超過車的座位減去司機自己的一個',
  CARPOOL_SEATS_BELOW_HELD: '已報位的人數比新的座位數多，請先取消一些報位',
  CARPOOL_MIN_OVER_SEATS: '最少成行人數不能多過座位數',
  CARPOOL_IN_THE_PAST: '請選擇將來的出發時間',
  CARPOOL_CLOSES_AT_INVALID: '報位截止要在現在之後、出發時間或之前',
  CARPOOL_NOT_OPEN: '這個拼車已經成單或取消，不能再更改',
  CARPOOL_STILL_OPEN: '請先停止報位，才可以成單',
  CARPOOL_PENDING_SEATS: '還有報位等你確認，請先確認或婉拒',
  CARPOOL_RECONFIRM_PENDING: '還有乘客未接受新的時間或價錢，請等他們接受，或取消他們的報位',
  CARPOOL_NO_PASSENGERS: '還沒有已確認的乘客',
  CARPOOL_SEAT_NOT_PENDING: '這個報位已經不是等你確認的狀態',
  CARPOOL_SEAT_CLOSED: '這個報位已經不能再更改',
  CARPOOL_CLOSED: '這個拼車已截止報位',
  CARPOOL_PICKUP_POINT: '請選擇其中一個上車點',
  CARPOOL_TOO_MUCH_LUGGAGE: '行李超過司機訂的每位件數，請直接聯絡司機',
  CARPOOL_ALREADY_BOOKED: '這個電話已經報了這個拼車',
  CARPOOL_NOT_ENOUGH_SEATS: '剩下的座位不夠',
  CARPOOL_SEAT_LIMIT: '今天報位的次數太多了，請直接聯絡司機',
  CARPOOL_TRIP_FIXED: '拼車單的行程由乘客報位決定，不能修改；要改請取消後重開拼車',
  CARPOOL_PASSENGERS_BY_PARTY: '拼車單每組乘客由各自報位管理，不能整單修改',
  CARPOOL_PROGRESS_BY_PARTY: '拼車單請在每組乘客那裡分別回報',
  CARPOOL_WAIT_FIRST: '到了上車點之後，等過等候時間才可以按乘客沒出現',
  CARPOOL_PARTY_NO_SHOW: '這組已標記為沒出現',
  FLIGHT_DATE_OUT_OF_RANGE: '只支援查詢過去 30 天至未來 14 天的香港機場航班',
  FLIGHT_RATE_LIMITED: '查詢太頻繁，請稍後再試',
  FLIGHT_UPSTREAM_UNAVAILABLE: '機場航班資料暫時繁忙，請稍後重試',
  CARPOOL_PARTY_ON_BOARD: '這組乘客已上車',
  CARPOOL_PARTY_NOT_ON_BOARD: '這組乘客還沒上車',
  DEAL_NOT_FOUND: '找不到這個特價車',
  DEAL_NOT_OPEN: '這個特價車已關閉或過了時間，不能再預約或修改',
  DEAL_FULL: '這個特價車已接滿，請直接聯絡司機',
  DEAL_CANCELLED: '這個特價車已被平台下架',
  DEAL_IN_THE_PAST: '請選擇將來的時間',
  DEAL_WINDOW_INVALID: '時段要先開始後結束，最長 7 天',
  DEAL_ORIGINAL_NOT_ABOVE: '原價要比特價高；不想顯示原價就留空',
  DEAL_TIME_OUTSIDE: '請在司機定的時段內選出發時間',
  DEAL_TOO_MANY_PASSENGERS: '人數超過這個特價車的上限，請直接聯絡司機',
  DEAL_TOO_MUCH_LUGGAGE: '行李超過這個特價車的上限，請直接聯絡司機',
  DEAL_ALREADY_BOOKED: '這個電話已經預約了同一個時間',
  DEAL_PHONE_LIMIT: '這個電話今天預約的特價車太多了，請直接聯絡司機',
  DEAL_PRICE_FIXED: '特價車的預約按特價，不能另外報價',
  DEAL_MAX_BELOW_BOOKED: '最多接幾組不能少於已經預約的組數',
};

const INVALID_PHONE = 'INVALID_PHONE';

/** 往返 and 接駁 rules the schema checks; each reads as its own line in ERROR_TEXT. */
const JOURNEY_ISSUES = ['ONE_JOURNEY_KIND', 'SELF_DRIVE_BOTH_LEGS', 'RETURN_TIME_REQUIRED', 'RETURN_BEFORE_PICKUP'];
/** 特價車 rules the schema checks, read the same way. */
const DEAL_ISSUES = ['DEAL_WINDOW_INVALID', 'DEAL_ORIGINAL_NOT_ABOVE', 'INVALID_PLACE'];

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail: Record<string, unknown> = {},
  ) {
    const issues = (detail.issues as { message: string }[] | undefined) ?? [];
    const messages = issues.map((issue) => issue.message);
    const text = messages.includes(INVALID_PHONE)
      ? '手機號碼格式不正確'
      : messages.includes('INVALID_PASSENGER_PHONE')
        ? '乘客電話格式不正確：請選區號，香港和澳門填 8 位數字，內地填 11 位手機號碼'
      : messages.includes('HK_MACAU_PHONE_INVALID')
        ? '港澳號碼格式不正確：香港 8 位手機號碼，澳門 6 字頭 8 位'
      : messages.includes('MAINLAND_PHONE_INVALID')
        ? '內地號碼格式不正確：請填 11 位手機號碼'
      : messages.includes('WHATSAPP_INVITE_INVALID')
        ? 'WhatsApp 群連結應該是 https://chat.whatsapp.com/ 開頭'
        : messages.includes('QR_IMAGE_REQUIRED')
          ? '請上傳二維碼圖片'
          : ERROR_TEXT[messages.find((message) => JOURNEY_ISSUES.includes(message) || DEAL_ISSUES.includes(message)) ?? code];
    super(text ?? `操作失敗（${code}）`);
  }
}

/**
 * Whether the connection is failing: set when a read gave up on the network, cleared by the next
 * answer. App.vue then shows a line with 重新載入, so a page never just waits forever.
 */
export const network = reactive({ unstable: false });

/**
 * Reads (GET) wait at most this long for an answer, and are tried again on a failed connection,
 * a timeout or a 502–504 from the front end (a waking server). From mainland China a connection
 * to the server can stall without failing; a fresh one usually goes through. Anything that changes
 * data is sent once and never repeated here, so nothing is done twice.
 */
export const READ_TIMEOUT_MS = 10_000;
export const READ_ATTEMPTS = 3;
const RETRY_AFTER_MS = [1_000, 2_000];

export const isRetryableStatus = (status: number) => status === 502 || status === 503 || status === 504;

/** An answer read in full: a stall while the body arrives counts against the same time limit. */
interface Answer {
  status: number;
  text: string;
}

async function readOnce(url: string, init: RequestInit): Promise<Answer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), READ_TIMEOUT_MS);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    return { status: response.status, text: await response.text() };
  } finally {
    clearTimeout(timer);
  }
}

async function readWithRetry(url: string, init: RequestInit): Promise<Answer> {
  for (let attempt = 1; ; attempt += 1) {
    const last = attempt >= READ_ATTEMPTS;
    try {
      const answer = await readOnce(url, init);
      if (last || !isRetryableStatus(answer.status)) return answer;
    } catch (error) {
      if (last) {
        network.unstable = true;
        throw new ApiError(0, 'NETWORK_UNSTABLE', { reason: error instanceof Error ? error.name : 'unknown' });
      }
    }
    await new Promise((done) => setTimeout(done, RETRY_AFTER_MS[attempt - 1] ?? 2_000));
  }
}

/** Reads of the same address while one is still out share it, so a page polling a slow server does not pile them up. */
const reading = new Map<string, Promise<Answer>>();

function read(url: string, init: RequestInit, token: string | null): Promise<Answer> {
  const key = `${token ?? ''} ${url}`;
  let pending = reading.get(key);
  if (!pending) {
    pending = readWithRetry(url, init).finally(() => reading.delete(key));
    reading.set(key, pending);
  }
  return pending;
}

async function sendOnce(url: string, init: RequestInit): Promise<Answer> {
  const response = await fetch(url, init);
  return { status: response.status, text: await response.text() };
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = storedToken();
  const url = apiUrl(path);
  const init: RequestInit = {
    method,
    credentials: isNativeApp ? 'omit' : 'same-origin',
    headers: {
      ...clientHeaders(),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
  const answer = method === 'GET' ? await read(url, init, token) : await sendOnce(url, init);
  network.unstable = false;
  if (answer.status === 204) {
    if (method !== 'GET' && shouldInvalidateOnWrite(path)) invalidateAppData('orders');
    return undefined as T;
  }
  // Each caller gets its own copy, even of a shared read.
  let data: Record<string, unknown> & { code?: string } = {};
  try {
    data = answer.text ? JSON.parse(answer.text) : {};
  } catch {
    // Not JSON: an error page from the front end.
  }
  if (answer.status < 200 || answer.status >= 300) {
    if (answer.status === 401 && token) rememberToken(null);
    throw new ApiError(answer.status, data.code ?? 'UNKNOWN', data);
  }
  if (method !== 'GET' && shouldInvalidateOnWrite(path)) invalidateAppData('orders');
  return data as T;
}

/**
 * A request whose body or answer is not JSON (a picture, a video). Adds the
 * sign-in token like `api` and fails with the same ApiError.
 */
export async function apiFetch(method: string, path: string, init: { headers?: Record<string, string>; body?: BodyInit } = {}) {
  const token = storedToken();
  const response = await fetch(apiUrl(path), {
    method,
    credentials: isNativeApp ? 'omit' : 'same-origin',
    headers: { ...clientHeaders(), ...(token ? { authorization: `Bearer ${token}` } : {}), ...init.headers },
    body: init.body,
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new ApiError(response.status, data.code ?? 'UNKNOWN', data);
  }
  return response;
}

/** Message for any error, in the chosen language. */
export const errorText = (error: unknown) => t(error instanceof Error ? error.message : String(error));

let checking: Promise<void> | null = null;
let hydrating: Promise<void> | null = null;

/**
 * Finds out once who is signed in.
 * - When a token and versioned `md-session-v1` cache exist, hydrates immediately (0ms cold boot)
 *   and validates `/me` in the background so offline border crossings never block or kick the driver out.
 * - When `401`/`403` comes back, session & local caches are wiped immediately.
 */
export function ensureSession(): Promise<void> {
  if (session.checked) return Promise.resolve();
  hydrating ??= (async () => {
    await hydrateTokenOnce();
    const token = storedToken();
    if (isNativeApp && !token) {
      session.user = null;
      session.profile = null;
      clearCachedSession();
      session.checked = true;
      session.verified = true;
      return;
    }
    if (token) {
      const cached = await readCachedSession();
      if (cached) {
        session.user = cached.user;
        session.profile = cached.profile;
        adoptAccountLanguage(cached.user.locale);
        session.checked = true;
        session.verified = false;
        checking ??= loadSession().finally(() => {
          checking = null;
        });
        return;
      }
    }
    checking ??= loadSession().finally(() => {
      checking = null;
    });
    await checking;
  })().finally(() => {
    hydrating = null;
  });
  return hydrating;
}

/** Ensures the session is both hydrated and verified against `/me` if a background check is in flight. */
export async function waitForSessionVerification(): Promise<void> {
  await ensureSession();
  if (checking) await checking;
}

export async function loadSession() {
  await hydrateTokenOnce();
  if (isNativeApp && !storedToken()) {
    session.user = null;
    session.profile = null;
    clearCachedSession();
    session.checked = true;
    session.verified = true;
    return;
  }
  try {
    const me = await api<{ user: User; profile: Profile | null }>('GET', '/me');
    if (session.user?.id && session.user.id !== me.user.id) {
      clearPreferencesMemory(session.user.id);
      void clearOfflineTrips();
    }
    session.user = me.user;
    session.profile = me.profile;
    session.verified = true;
    adoptAccountLanguage(me.user.locale);
    saveCachedSession(me.user, me.profile);
  } catch (error) {
    const authRejected = error instanceof ApiError && (error.status === 401 || error.status === 403);
    if (authRejected) {
      clearLocalSession();
      session.verified = true;
    } else if (session.user && storedToken()) {
      // Offline / transient gateway error: keep hydrated cached session so drivers can view offline trips.
      session.verified = false;
    } else {
      session.user = null;
      session.profile = null;
      session.verified = false;
    }
  }
  session.checked = true;
}

export async function signOut() {
  for (const hook of beforeSignOutHooks) {
    await hook().catch(() => undefined);
  }
  await api('POST', '/auth/logout').catch(() => undefined);
  const previousUserId = session.user?.id;
  rememberToken(null);
  clearCachedSession();
  clearPreferencesMemory(previousUserId);
  session.user = null;
  session.profile = null;
  session.verified = true;
}

export function clearLocalSession() {
  const previousUserId = session.user?.id;
  rememberToken(null);
  clearCachedSession();
  clearPreferencesMemory(previousUserId);
  session.user = null;
  session.profile = null;
}
