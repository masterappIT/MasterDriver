/**
 * Tiered boot scheduler (T0 -> T1 -> T2).
 * Non-critical startup work (site settings, SSE stream, pool summary, update notice,
 * MasterBox sync, ads, tab prefetch) waits until the first screen renders its data
 * (or cache), with a short fallback timer so slow networks never starve background tasks.
 */

type BootTask = () => void;

let firstDataReady = false;
let settled = false;
let flushScheduled = false;
let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
const queue: BootTask[] = [];

function runTask(task: BootTask) {
  try {
    task();
  } catch {
    /* keep remaining deferred tasks running */
  }
}

function flushQueue() {
  if (settled) return;
  settled = true;
  flushScheduled = false;
  if (fallbackTimer !== undefined) {
    clearTimeout(fallbackTimer);
    fallbackTimer = undefined;
  }
  const tasks = queue.splice(0, queue.length);
  for (const task of tasks) runTask(task);
}

function scheduleFlush(delayMs = 80) {
  if (settled || flushScheduled) return;
  flushScheduled = true;
  const run = () => {
    const ric = (globalThis as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void }).requestIdleCallback;
    if (typeof ric === 'function') {
      ric(() => flushQueue(), { timeout: 200 });
    } else {
      flushQueue();
    }
  };
  setTimeout(run, delayMs);
}

/** Signals that the first screen has rendered usable data (from cache or network). */
export function markFirstScreenDataReady() {
  if (firstDataReady) return;
  firstDataReady = true;
  scheduleFlush(80);
}

/** Guarantees T2 deferred tasks start even if the first screen is slow or has no data call. */
export function startBootFallbackTimer(maxWaitMs = 600) {
  if (settled || fallbackTimer !== undefined) return;
  fallbackTimer = setTimeout(() => {
    fallbackTimer = undefined;
    flushQueue();
  }, maxWaitMs);
}

/** Schedules a non-critical task for T2 (or immediately via microtask once boot has settled). */
export function onDeferredBoot(task: BootTask) {
  if (settled) {
    queueMicrotask(() => runTask(task));
    return;
  }
  queue.push(task);
}

/** Test helper: resets boot-tier state. */
export function resetBootTierForTest() {
  firstDataReady = false;
  settled = false;
  flushScheduled = false;
  if (fallbackTimer !== undefined) {
    clearTimeout(fallbackTimer);
    fallbackTimer = undefined;
  }
  queue.length = 0;
}
