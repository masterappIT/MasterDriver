/**
 * Tells the server how opening a page went, as the phone saw it: requests that never reached the
 * server are missing from its own logs, and those are the ones that leave a page loading forever.
 * Only the kind of page is sent (/o/:code, never the order's code), how long it took and what the
 * browser says about its connection; the server adds the area and the browser (WeChat or not).
 * Sending is best effort and never shows an error.
 */

import { markFirstScreenDataReady } from './boot-tier';
import { apiUrl, clientHeaders } from './native';

export type LoadOutcome = 'ready' | 'stalled' | 'network-failed' | 'offline-cache';

export interface LoadReport {
  outcome: LoadOutcome;
  page: string;
  /** Milliseconds since the page was opened until shell mount. */
  ms: number;
  /** Milliseconds since the page was opened until first usable data rendered. */
  dataMs?: number;
  /** True when the first screen rendered from local cache before network finished. */
  cached?: boolean;
  /** The connection type the browser reports (4g, 3g…), where it does. */
  net?: string;
  /** This opening came after one that stalled in the same tab. */
  afterStall?: boolean;
}

/** Set by the loading screen in index.html when the app has not appeared in time. */
export const STALL_KEY = 'md-load-stalled';

/** The route as written, so no order, page or booking code is ever sent. */
export function pageOf(matched: { path: string }[]): string {
  return matched.length > 0 ? matched[matched.length - 1].path || '/' : '(none)';
}

function clampMs(value: number): number {
  return Math.min(3_600_000, Math.max(0, Math.round(value)));
}

export function buildReport(
  outcome: LoadOutcome,
  page: string,
  ms: number,
  net: unknown,
  afterStall: boolean,
  extra?: { dataMs?: number; cached?: boolean },
): LoadReport {
  const report: LoadReport = {
    outcome,
    page: page.slice(0, 80),
    ms: clampMs(ms),
    ...(extra?.dataMs !== undefined && Number.isFinite(extra.dataMs) ? { dataMs: clampMs(extra.dataMs) } : {}),
    ...(extra?.cached ? { cached: true } : {}),
    ...(typeof net === 'string' && net ? { net: net.slice(0, 16) } : {}),
    ...(afterStall ? { afterStall: true } : {}),
  };
  return report;
}

function connectionType(): unknown {
  return (navigator as Navigator & { connection?: { effectiveType?: string } }).connection?.effectiveType;
}

/** Whether the loading screen recorded a stall in this tab. */
function stalledBefore(): boolean {
  try {
    return sessionStorage.getItem(STALL_KEY) !== null;
  } catch {
    return false;
  }
}

/** Kept until a report saying so has reached the server: the stall may still be going on. */
function forgetStall() {
  try {
    sessionStorage.removeItem(STALL_KEY);
  } catch {
    // Nothing kept.
  }
}

function sendReport(report: LoadReport) {
  try {
    void fetch(apiUrl('/public/load-report'), {
      method: 'POST',
      credentials: 'omit',
      keepalive: true,
      headers: { 'content-type': 'application/json', ...clientHeaders() },
      body: JSON.stringify(report),
    })
      .then((response) => {
        if (response.ok && report.afterStall) forgetStall();
      })
      .catch(() => undefined);
  } catch {
    // A browser that refuses the request outright: nothing to report.
  }
}

export function reportLoad(outcome: LoadOutcome, matched: { path: string }[], extra?: { dataMs?: number; cached?: boolean }) {
  const report = buildReport(
    outcome,
    pageOf(matched),
    performance.now(),
    connectionType(),
    (outcome === 'ready' || outcome === 'offline-cache') && stalledBefore(),
    extra,
  );
  sendReport(report);
}

// ------------------------------------------------ Coordinated single boot report

let bootPage: string | null = null;
let bootMs = 0;
let bootReported = false;
let bootTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Called once when `router.isReady()` mounts the app shell.
 * Waits briefly for the first data page to report `reportFirstScreenData()`;
 * static/form pages fall back to emitting a shell-only `ready` report after 400ms.
 */
export function recordBootReady(matched: { path: string }[]) {
  if (bootPage !== null) return;
  bootPage = pageOf(matched);
  bootMs = performance.now();
  bootTimer = setTimeout(() => {
    bootTimer = undefined;
    if (bootReported || bootPage === null) return;
    bootReported = true;
    sendReport(buildReport('ready', bootPage, bootMs, connectionType(), stalledBefore()));
  }, 400);
}

/**
 * Signals that a data page has rendered its first usable view (from local cache or network).
 * Unlocks T2 deferred boot work and emits the single coordinated boot load report if not yet sent.
 */
export function reportFirstScreenData(options: { cached?: boolean; offlineFallback?: boolean } = {}) {
  markFirstScreenDataReady();
  if (bootReported || bootPage === null) return;
  bootReported = true;
  if (bootTimer !== undefined) {
    clearTimeout(bootTimer);
    bootTimer = undefined;
  }
  const outcome: LoadOutcome = options.offlineFallback ? 'offline-cache' : 'ready';
  sendReport(
    buildReport(outcome, bootPage, bootMs, connectionType(), stalledBefore(), {
      dataMs: performance.now(),
      cached: Boolean(options.cached),
    }),
  );
}

/** Test helper: resets coordinated boot reporting state. */
export function resetLoadReportForTest() {
  bootPage = null;
  bootMs = 0;
  bootReported = false;
  if (bootTimer !== undefined) {
    clearTimeout(bootTimer);
    bootTimer = undefined;
  }
}
