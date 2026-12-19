import { api, session } from './api';
import { dataVersion } from './cache-events';
import { mediaUrl } from './native';

export type OrderRole = 'claimed' | 'dispatched';
export type AdPosition = 'CLAIM_PAGE' | 'HOME' | 'MY_ORDERS';

export interface PlacementAd {
  id: string;
  title: string;
  body: string;
  imageUrl: string | null;
  clickUrl: string;
}

interface VersionedCache<T> {
  userId: string;
  ordersVersion: number;
  fetchedAt: number;
  items: T[];
}

interface AdCache {
  fetchedAt: number;
  items: PlacementAd[];
}

const DEFAULT_ORDERS_TTL_MS = 20_000;
const DEFAULT_POOL_TTL_MS = 15_000;
const DEFAULT_ADS_TTL_MS = 60_000;
const IMAGE_DECODE_TIMEOUT_MS = 600;

const ordersCache: Record<OrderRole, VersionedCache<unknown> | null> = {
  claimed: null,
  dispatched: null,
};
const ordersInFlight: Partial<Record<OrderRole, { userId: string; ordersVersion: number; promise: Promise<unknown[]> }>> = {};

let poolCache: VersionedCache<unknown> | null = null;
let poolInFlight: { userId: string; ordersVersion: number; promise: Promise<unknown[]> } | null = null;

const adsCache: Partial<Record<AdPosition, AdCache>> = {};
const adsInFlight: Partial<Record<AdPosition, Promise<PlacementAd[]>>> = {};

function isVersionedFresh<T>(entry: VersionedCache<T> | null, maxAgeMs: number): entry is VersionedCache<T> {
  if (!entry) return false;
  if (!session.user || entry.userId !== session.user.id) return false;
  if (entry.ordersVersion !== dataVersion.orders) return false;
  return Date.now() - entry.fetchedAt < maxAgeMs;
}

function predecodeAdImage(ad: PlacementAd | undefined): Promise<void> {
  if (!ad?.imageUrl || typeof Image === 'undefined') return Promise.resolve();
  const img = new Image();
  img.src = mediaUrl(ad.imageUrl);
  const decodePromise = typeof img.decode === 'function' ? img.decode().catch(() => undefined) : Promise.resolve();
  return Promise.race([
    decodePromise,
    new Promise<void>((resolve) => {
      setTimeout(resolve, IMAGE_DECODE_TIMEOUT_MS);
    }),
  ]);
}

/** Synchronously reads prewarmed orders for a role when fresh and matching current user & dataVersion. */
export function peekOrdersByRole<T>(role: OrderRole, maxAgeMs = DEFAULT_ORDERS_TTL_MS): T[] | null {
  const entry = ordersCache[role];
  return isVersionedFresh(entry, maxAgeMs) ? (entry.items as T[]) : null;
}

/** Fetches orders for a role with short-term shared caching and in-flight request deduplication. */
export function fetchOrdersByRole<T>(role: OrderRole, options: { force?: boolean; maxAgeMs?: number } = {}): Promise<T[]> {
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_ORDERS_TTL_MS;
  if (!options.force) {
    const cached = peekOrdersByRole<T>(role, maxAgeMs);
    if (cached) return Promise.resolve(cached);
  }
  const userId = session.user?.id ?? null;
  const targetVersion = dataVersion.orders;
  if (!options.force && userId) {
    const existing = ordersInFlight[role];
    if (existing && existing.userId === userId && existing.ordersVersion === targetVersion) {
      return existing.promise as Promise<T[]>;
    }
  }
  const promise = api<T[]>('GET', `/orders?role=${role}`)
    .then((items) => {
      if (userId && session.user?.id === userId) {
        ordersCache[role] = {
          userId,
          ordersVersion: targetVersion,
          fetchedAt: Date.now(),
          items,
        };
      }
      return items;
    })
    .finally(() => {
      if (ordersInFlight[role]?.promise === promise) {
        delete ordersInFlight[role];
      }
    });
  if (userId) {
    ordersInFlight[role] = { userId, ordersVersion: targetVersion, promise };
  }
  return promise;
}

/** Synchronously reads prewarmed default (unfiltered) pool orders when fresh and matching current user & dataVersion. */
export function peekPoolOrders<T>(maxAgeMs = DEFAULT_POOL_TTL_MS): T[] | null {
  return isVersionedFresh(poolCache, maxAgeMs) ? (poolCache.items as T[]) : null;
}

/** Fetches pool orders; unfiltered requests share cache and in-flight promise across HomePage and PoolPage. */
export function fetchPoolOrders<T>(date = '', options: { force?: boolean; maxAgeMs?: number } = {}): Promise<T[]> {
  if (date) {
    const query = new URLSearchParams({ date });
    return api<T[]>('GET', `/orders/pool?${query}`);
  }
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_POOL_TTL_MS;
  if (!options.force) {
    const cached = peekPoolOrders<T>(maxAgeMs);
    if (cached) return Promise.resolve(cached);
  }
  const userId = session.user?.id ?? null;
  const targetVersion = dataVersion.orders;
  if (!options.force && userId && poolInFlight && poolInFlight.userId === userId && poolInFlight.ordersVersion === targetVersion) {
    return poolInFlight.promise as Promise<T[]>;
  }
  const promise = api<T[]>('GET', '/orders/pool')
    .then((items) => {
      if (userId && session.user?.id === userId) {
        poolCache = {
          userId,
          ordersVersion: targetVersion,
          fetchedAt: Date.now(),
          items,
        };
      }
      return items;
    })
    .finally(() => {
      if (poolInFlight?.promise === promise) {
        poolInFlight = null;
      }
    });
  if (userId) {
    poolInFlight = { userId, ordersVersion: targetVersion, promise };
  }
  return promise;
}

/** Synchronously reads prewarmed banner ads for a placement slot when still fresh. */
export function peekPlacementAds(position: AdPosition, maxAgeMs = DEFAULT_ADS_TTL_MS): PlacementAd[] | null {
  const entry = adsCache[position];
  if (!entry || Date.now() - entry.fetchedAt >= maxAgeMs) return null;
  return entry.items;
}

/** Fetches banner ads for a slot with optional image pre-decoding so revealed screens never jump. */
export function fetchPlacementAds(
  position: AdPosition,
  options: { force?: boolean; predecodeImage?: boolean; maxAgeMs?: number } = {},
): Promise<PlacementAd[]> {
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_ADS_TTL_MS;
  if (!options.force) {
    const cached = peekPlacementAds(position, maxAgeMs);
    if (cached) {
      if (options.predecodeImage && cached[0]) {
        return predecodeAdImage(cached[0]).then(() => cached);
      }
      return Promise.resolve(cached);
    }
  }
  if (!options.force && adsInFlight[position]) {
    return adsInFlight[position]!;
  }
  const promise = api<PlacementAd[]>('GET', `/public/ads?position=${position}`)
    .then(async (list) => {
      const items = list.slice(0, 1);
      adsCache[position] = { fetchedAt: Date.now(), items };
      if (options.predecodeImage && items[0]) {
        await predecodeAdImage(items[0]);
      }
      return items;
    })
    .finally(() => {
      if (adsInFlight[position] === promise) {
        delete adsInFlight[position];
      }
    });
  adsInFlight[position] = promise;
  return promise;
}

/** Test helper: clears all cached data and in-flight entries in the warmup store. */
export function resetWarmupStoreForTest() {
  ordersCache.claimed = null;
  ordersCache.dispatched = null;
  delete ordersInFlight.claimed;
  delete ordersInFlight.dispatched;
  poolCache = null;
  poolInFlight = null;
  delete adsCache.CLAIM_PAGE;
  delete adsCache.HOME;
  delete adsCache.MY_ORDERS;
  delete adsInFlight.CLAIM_PAGE;
  delete adsInFlight.HOME;
  delete adsInFlight.MY_ORDERS;
}
