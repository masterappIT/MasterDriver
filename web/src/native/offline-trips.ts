import { nativeGet, nativeRemove, nativeSet } from './runtime';

const CACHE_KEY = 'md-offline-trips-v1';
const KEEP_MS = 48 * 3_600_000;
const MAX_CACHED_TRIPS = 20;

export interface CachedHomePayload<T = unknown> {
  userId: string;
  updatedAt: string;
  dispatched: T[];
  claimed: T[];
}

export interface CachedDetailsMap {
  userId: string;
  entries: Record<string, { updatedAt: string; order: unknown }>;
}

interface StoredOfflineData {
  v?: 1;
  userId: string;
  home?: { updatedAt: string; dispatched: unknown[]; claimed: unknown[] };
  details: Record<string, { updatedAt: string; order: unknown }>;
}

function isRelevantTrip(order: unknown, nowMs: number): boolean {
  if (!order || typeof order !== 'object') return false;
  const record = order as { status?: string; pickupAt?: string };
  if (record.status !== 'OPEN' && record.status !== 'ASSIGNED') return false;
  if (!record.pickupAt) return true;
  const pickupMs = new Date(record.pickupAt).getTime();
  if (!Number.isFinite(pickupMs)) return false;
  return Math.abs(pickupMs - nowMs) <= KEEP_MS;
}

async function readStore(userId: string, nowMs = Date.now()): Promise<StoredOfflineData> {
  const raw = await nativeGet(CACHE_KEY);
  if (!raw) return { v: 1, userId, details: {} };
  try {
    const parsed = JSON.parse(raw) as StoredOfflineData;
    if (!parsed || (parsed.v !== undefined && parsed.v !== 1) || parsed.userId !== userId) {
      return { v: 1, userId, details: {} };
    }
    const details: StoredOfflineData['details'] = {};
    for (const [id, item] of Object.entries(parsed.details ?? {})) {
      const savedMs = new Date(item.updatedAt).getTime();
      if (Number.isFinite(savedMs) && nowMs - savedMs <= KEEP_MS && isRelevantTrip(item.order, nowMs)) {
        details[id] = item;
      }
    }
    return { v: 1, userId, home: parsed.home, details };
  } catch {
    return { v: 1, userId, details: {} };
  }
}

export async function saveOfflineHomeTrips<T>(userId: string, dispatched: T[], claimed: T[], now = new Date()): Promise<void> {
  const nowMs = now.getTime();
  const store = await readStore(userId, nowMs);
  store.home = {
    updatedAt: now.toISOString(),
    dispatched: dispatched.filter((item) => isRelevantTrip(item, nowMs)).slice(0, MAX_CACHED_TRIPS),
    claimed: claimed.filter((item) => isRelevantTrip(item, nowMs)).slice(0, MAX_CACHED_TRIPS),
  };
  await nativeSet(CACHE_KEY, JSON.stringify(store));
}

export async function readOfflineHomeTrips<T>(userId: string, now = new Date()): Promise<CachedHomePayload<T> | null> {
  const nowMs = now.getTime();
  const store = await readStore(userId, nowMs);
  if (!store.home) return null;
  const savedMs = new Date(store.home.updatedAt).getTime();
  if (!Number.isFinite(savedMs) || nowMs - savedMs > KEEP_MS) return null;
  return {
    userId,
    updatedAt: store.home.updatedAt,
    dispatched: store.home.dispatched as T[],
    claimed: store.home.claimed as T[],
  };
}

export async function saveOfflineOrderDetail<T extends { id?: string }>(userId: string, order: T, now = new Date()): Promise<void> {
  if (!order?.id) return;
  const nowMs = now.getTime();
  const store = await readStore(userId, nowMs);
  if (!isRelevantTrip(order, nowMs)) {
    if (store.details[order.id]) {
      delete store.details[order.id];
      await nativeSet(CACHE_KEY, JSON.stringify(store));
    }
    return;
  }
  const entries = Object.entries(store.details)
    .filter(([id]) => id !== order.id)
    .sort((a, b) => b[1].updatedAt.localeCompare(a[1].updatedAt))
    .slice(0, MAX_CACHED_TRIPS - 1);
  store.details = Object.fromEntries([
    [order.id, { updatedAt: now.toISOString(), order }],
    ...entries,
  ]);
  await nativeSet(CACHE_KEY, JSON.stringify(store));
}

export async function readOfflineOrderDetail<T>(userId: string, orderId: string, now = new Date()): Promise<{ updatedAt: string; order: T } | null> {
  const store = await readStore(userId, now.getTime());
  const hit = store.details[orderId];
  if (!hit) return null;
  return { updatedAt: hit.updatedAt, order: hit.order as T };
}

export async function clearOfflineTrips(): Promise<void> {
  await nativeRemove(CACHE_KEY);
}
