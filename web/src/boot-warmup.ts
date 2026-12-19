import { reactive } from 'vue';
import { ensureSession, session, waitForSessionVerification } from './api';
import { APP_VERSION, isNativeApp, readOfflineHomeTrips } from './native';
import { loadPreferences } from './preferences';
import { loadSite } from './site';
import { refreshUnread } from './unread';
import { fetchOrdersByRole, fetchPlacementAds, fetchPoolOrders } from './warmup-store';

export type LaunchSplashMode = 'skip' | 'full' | 'compact';

export const FULL_MIN_MS = 2_100;
export const COMPACT_MIN_MS = 1_100;
export const MAX_CAP_MS = 2_400;
export const DAILY_SPLASH_KEY = 'md-splash-daily-v1';

interface DailySplashRecord {
  day: string;
  version: string;
}

const TOTAL_PREWARM_TASKS = 6;
const STANDARD_LAUNCH_PATHS = new Set(['/', '/app', '/login']);

export const launchSplash = reactive<{
  active: boolean;
  mode: LaunchSplashMode;
  minMs: number;
  maxMs: number;
  doneTasks: number;
  totalTasks: number;
  ratio: number;
  readyToExit: boolean;
  timedOut: boolean;
  aborted: boolean;
}>({
  active: false,
  mode: 'skip',
  minMs: 0,
  maxMs: MAX_CAP_MS,
  doneTasks: 0,
  totalTasks: TOTAL_PREWARM_TASKS,
  ratio: 0,
  readyToExit: false,
  timedOut: false,
  aborted: false,
});

let initialized = false;
let gatePromise: Promise<'ready' | 'timeout' | 'aborted'> | null = null;
let abortResolver: (() => void) | null = null;

/** Current calendar date in Hong Kong (UTC+8) formatted as YYYY-MM-DD. */
export function hkDayString(nowMs = Date.now()): string {
  return new Date(nowMs + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** True for deep links, push targets, and public pages that must bypass the decorative launch splash. */
export function isFastLanePath(rawPath: string): boolean {
  const withoutQuery = (rawPath || '/').split(/[?#]/)[0] || '/';
  const normalized = withoutQuery.replace(/\/+$/, '') || '/';
  return !STANDARD_LAUNCH_PATHS.has(normalized);
}

/**
 * Decides the launch splash mode for this cold boot:
 * - Web, reduced-motion, or fast-lane deep links -> `'skip'` (never consumes daily full-show quota).
 * - First cold boot of the HK day (or after app version change) -> `'full'` (2.1s).
 * - Subsequent cold boots on the same HK day -> `'compact'` (1.1s).
 */
export function resolveLaunchSplashMode(opts: {
  isNative: boolean;
  path: string;
  appVersion: string;
  reducedMotion: boolean;
  nowMs?: number;
}): LaunchSplashMode {
  if (!opts.isNative || opts.reducedMotion || isFastLanePath(opts.path)) {
    return 'skip';
  }
  const today = hkDayString(opts.nowMs);
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(DAILY_SPLASH_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DailySplashRecord>;
      if (parsed.day === today && parsed.version === opts.appVersion) {
        return 'compact';
      }
    }
    if (typeof localStorage !== 'undefined') {
      const next: DailySplashRecord = { day: today, version: opts.appVersion };
      localStorage.setItem(DAILY_SPLASH_KEY, JSON.stringify(next));
    }
  } catch {
    /* private mode or storage unavailable: play compact/full safely */
  }
  return 'full';
}

function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  } catch {
    return false;
  }
}

function removeNativeBootClass() {
  try {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.remove('is-native-boot');
    }
  } catch {
    /* ignore */
  }
}

/** Initializes the launch splash state once before mounting Vue. */
export function initLaunchSplash(initialPath: string): LaunchSplashMode {
  if (initialized) return launchSplash.mode;
  initialized = true;
  const mode = resolveLaunchSplashMode({
    isNative: isNativeApp,
    path: initialPath,
    appVersion: APP_VERSION,
    reducedMotion: prefersReducedMotion(),
  });
  launchSplash.mode = mode;
  launchSplash.doneTasks = 0;
  launchSplash.ratio = 0;
  launchSplash.readyToExit = false;
  launchSplash.timedOut = false;
  launchSplash.aborted = false;
  if (mode === 'skip') {
    launchSplash.active = false;
    launchSplash.minMs = 0;
    removeNativeBootClass();
  } else {
    launchSplash.active = true;
    launchSplash.minMs = mode === 'full' ? FULL_MIN_MS : COMPACT_MIN_MS;
    launchSplash.maxMs = MAX_CAP_MS;
  }
  return mode;
}

/** Runs all 6 non-blocking prewarm tasks in parallel and reports incremental progress. */
export async function runBootPrewarm(): Promise<void> {
  launchSplash.doneTasks = 0;
  launchSplash.ratio = 0;
  const track = (task: Promise<unknown>) =>
    task
      .catch(() => undefined)
      .finally(() => {
        launchSplash.doneTasks = Math.min(TOTAL_PREWARM_TASKS, launchSplash.doneTasks + 1);
        launchSplash.ratio = launchSplash.doneTasks / TOTAL_PREWARM_TASKS;
      });

  const tasks: Promise<unknown>[] = [
    // 1. T0 token + offline trip cache hydration
    track(ensureSession().then(() => (session.user ? readOfflineHomeTrips(session.user.id) : null))),
    // 2. Background /me verification so 401/403 redirects happen behind the splash
    track(waitForSessionVerification()),
    // 3. Dispatched + claimed orders shared between HomePage and OrdersPage
    track(
      ensureSession().then(() =>
        session.user ? Promise.all([fetchOrdersByRole('dispatched'), fetchOrdersByRole('claimed')]) : null,
      ),
    ),
    // 4. Default pool list shared between HomePage summary and PoolPage
    track(ensureSession().then(() => (session.user && session.profile ? fetchPoolOrders('') : null))),
    // 5. Unread counters + driver dispatch preferences
    track(ensureSession().then(() => (session.user ? Promise.all([refreshUnread(true), loadPreferences()]) : null))),
    // 6. Site settings (forced update + announcement) and banner ad image decode
    track(
      Promise.all([
        loadSite(),
        ensureSession().then(() =>
          session.user
            ? Promise.all([fetchPlacementAds('HOME', { predecodeImage: true }), fetchPlacementAds('MY_ORDERS')])
            : null,
        ),
      ]),
    ),
  ];

  await Promise.all(tasks);
}

/**
 * Coordinates the dual-valve launch gate:
 * - Waits at least `minMs` (2.1s daily first open / 1.1s subsequent opens) so animation completes cleanly.
 * - Never blocks longer than `maxMs` (2.4s safety cap) on weak border-crossing networks.
 * - Immediately releases if `abortLaunchSplash()` is called (e.g. incoming deep link).
 */
export function startLaunchGate(override?: {
  minMs?: number;
  maxMs?: number;
  prewarm?: () => Promise<void>;
}): Promise<'ready' | 'timeout' | 'aborted'> {
  if (gatePromise) return gatePromise;
  if (!launchSplash.active) return Promise.resolve('aborted');

  const minMs = override?.minMs ?? launchSplash.minMs;
  const maxMs = override?.maxMs ?? launchSplash.maxMs;
  const prewarmFn = override?.prewarm ?? runBootPrewarm;

  let minTimer: ReturnType<typeof setTimeout> | undefined;
  let maxTimer: ReturnType<typeof setTimeout> | undefined;
  let settled = false;
  let minDone = false;
  let prewarmDone = false;
  let timedOut = false;

  gatePromise = new Promise<'ready' | 'timeout' | 'aborted'>((resolve) => {
    const finish = (outcome: 'ready' | 'timeout' | 'aborted') => {
      if (settled) return;
      settled = true;
      if (minTimer !== undefined) clearTimeout(minTimer);
      if (maxTimer !== undefined) clearTimeout(maxTimer);
      abortResolver = null;
      if (outcome === 'timeout') launchSplash.timedOut = true;
      if (outcome === 'aborted') launchSplash.aborted = true;
      launchSplash.readyToExit = true;
      resolve(outcome);
    };

    const tryRelease = () => {
      if (minDone && prewarmDone) finish(timedOut ? 'timeout' : 'ready');
    };

    abortResolver = () => finish('aborted');

    minTimer = setTimeout(() => {
      minTimer = undefined;
      minDone = true;
      tryRelease();
    }, minMs);

    maxTimer = setTimeout(() => {
      maxTimer = undefined;
      if (!prewarmDone) {
        timedOut = true;
        prewarmDone = true;
      }
      minDone = true;
      tryRelease();
    }, maxMs);

    void prewarmFn()
      .catch(() => undefined)
      .finally(() => {
        prewarmDone = true;
        tryRelease();
      });
  });

  return gatePromise;
}

/** Immediately interrupts an active launch splash (e.g., when a deep link opens mid-animation). */
export function abortLaunchSplash() {
  if (!launchSplash.active) return;
  launchSplash.aborted = true;
  launchSplash.readyToExit = true;
  abortResolver?.();
}

/** Unmounts the splash overlay and removes the native-boot background guard class. */
export function finishLaunchSplash() {
  launchSplash.active = false;
  launchSplash.readyToExit = true;
  removeNativeBootClass();
}

/** Test helper: resets launch splash state between test cases. */
export function resetLaunchSplashForTest() {
  initialized = false;
  gatePromise = null;
  abortResolver = null;
  launchSplash.active = false;
  launchSplash.mode = 'skip';
  launchSplash.minMs = 0;
  launchSplash.maxMs = MAX_CAP_MS;
  launchSplash.doneTasks = 0;
  launchSplash.totalTasks = TOTAL_PREWARM_TASKS;
  launchSplash.ratio = 0;
  launchSplash.readyToExit = false;
  launchSplash.timedOut = false;
  launchSplash.aborted = false;
}
