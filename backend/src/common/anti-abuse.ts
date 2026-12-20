import { HttpStatus } from '@nestjs/common';
import { apiError } from './errors';

/** 公開預約最遠可預約天數，擋下異常遠期假單。 */
export const MAX_BOOKING_ADVANCE_DAYS = 180;

/** 頁面開啟到提交的最短合理時間（毫秒），避免系統時鐘不準故採用 client performance.now() 相對耗時。 */
export const MIN_PUBLIC_FORM_ELAPSED_MS = 800;

export interface BotCheckInput {
  companyRef?: string;
  elapsedMs?: number;
}

/**
 * 輕量反機器人檢查：
 * 1. 蜜罐欄位 companyRef 有值直接拒絕。
 * 2. 若前端有帶入頁面停留毫秒數且 < 800 ms，視為腳本秒填拒絕。
 * 兩者均為選填，確保舊客戶端與既有整合呼叫完全相容。
 */
export function assertNotBot(input: BotCheckInput) {
  if (input.companyRef && input.companyRef.trim().length > 0) {
    throw apiError(HttpStatus.BAD_REQUEST, 'SUBMISSION_REJECTED', 'Please submit the form again');
  }
  if (typeof input.elapsedMs === 'number' && input.elapsedMs < MIN_PUBLIC_FORM_ELAPSED_MS) {
    throw apiError(HttpStatus.BAD_REQUEST, 'SUBMISSION_REJECTED', 'Please submit the form again');
  }
}

interface WindowEntry {
  count: number;
  resetAt: number;
}

const registeredLimiters: Array<() => void> = [];

/** Clears every in-memory rate-limit window (used by automated DB tests between cases). */
export function resetAllWindowLimiters() {
  for (const clear of registeredLimiters) clear();
}

/**
 * 單進程固定視窗記憶體限流器（附過期清理與鍵數上限，無須 Redis）。
 * 回傳 true 代表放行，false 代表超出上限。
 */
export function createWindowLimiter(maxCount: number, windowMs: number, maxKeys = 5_000) {
  const buckets = new Map<string, WindowEntry>();
  let lastSweep = 0;
  registeredLimiters.push(() => {
    buckets.clear();
    lastSweep = 0;
  });

  return (key: string, nowMs = Date.now()): boolean => {
    if (!key || maxCount <= 0) return true;
    if (nowMs - lastSweep >= windowMs) {
      lastSweep = nowMs;
      for (const [entryKey, entry] of buckets) {
        if (entry.resetAt <= nowMs) buckets.delete(entryKey);
      }
    }
    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= nowMs) {
      if (buckets.size >= maxKeys) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) buckets.delete(oldestKey);
      }
      buckets.set(key, { count: 1, resetAt: nowMs + windowMs });
      return true;
    }
    existing.count += 1;
    return existing.count <= maxCount;
  };
}
