import { reactive } from 'vue';
import { api, session } from './api';

export interface DriverPreferences {
  contactRevealMinutes: number | null;
  poolByDefault: boolean;
}

interface StoredPreferences extends DriverPreferences {
  v: 1;
}

const PREFS_CACHE_MS = 60_000;
const keyOf = (userId: string) => `md-prefs-v1:${userId}`;

export const driverPreferences = reactive<{
  userId: string | null;
  contactRevealMinutes: number | null;
  poolByDefault: boolean;
  loaded: boolean;
}>({
  userId: null,
  contactRevealMinutes: 60,
  poolByDefault: false,
  loaded: false,
});

let lastFetchedAt = 0;
let pending: Promise<DriverPreferences | null> | null = null;
let pendingForUser: string | null = null;

function writeStored(userId: string, prefs: DriverPreferences) {
  try {
    if (typeof localStorage !== 'undefined') {
      const payload: StoredPreferences = {
        v: 1,
        contactRevealMinutes: prefs.contactRevealMinutes,
        poolByDefault: prefs.poolByDefault,
      };
      localStorage.setItem(keyOf(userId), JSON.stringify(payload));
    }
  } catch {
    /* ignore storage errors */
  }
}

function applyPrefs(userId: string, prefs: DriverPreferences) {
  driverPreferences.userId = userId;
  driverPreferences.contactRevealMinutes = prefs.contactRevealMinutes;
  driverPreferences.poolByDefault = prefs.poolByDefault;
  driverPreferences.loaded = true;
}

/** Synchronously hydrates cached preferences from localStorage for the current user. */
export function hydratePreferences(userId: string): boolean {
  if (driverPreferences.userId === userId && driverPreferences.loaded) return true;
  if (driverPreferences.userId !== userId) {
    driverPreferences.userId = userId;
    driverPreferences.contactRevealMinutes = 60;
    driverPreferences.poolByDefault = false;
    driverPreferences.loaded = false;
    lastFetchedAt = 0;
  }
  try {
    if (typeof localStorage === 'undefined') return false;
    const raw = localStorage.getItem(keyOf(userId));
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Partial<StoredPreferences>;
    if (parsed.v !== 1 || typeof parsed.poolByDefault !== 'boolean') return false;
    const reveal = parsed.contactRevealMinutes;
    if (reveal !== null && typeof reveal !== 'number') return false;
    applyPrefs(userId, { contactRevealMinutes: reveal, poolByDefault: parsed.poolByDefault });
    return true;
  } catch {
    return false;
  }
}

/** Loads driver dispatch defaults with local hydration, short-term caching, and in-flight dedupe. */
export function loadPreferences(force = false): Promise<DriverPreferences | null> {
  const userId = session.user?.id;
  if (!userId) return Promise.resolve(null);
  hydratePreferences(userId);
  if (!force && driverPreferences.loaded && lastFetchedAt > 0 && Date.now() - lastFetchedAt < PREFS_CACHE_MS) {
    return Promise.resolve({
      contactRevealMinutes: driverPreferences.contactRevealMinutes,
      poolByDefault: driverPreferences.poolByDefault,
    });
  }
  if (pending && pendingForUser === userId) return pending;
  pendingForUser = userId;
  const request = api<DriverPreferences>('GET', '/me/preferences')
    .then((result) => {
      if (session.user?.id !== userId) return null;
      applyPrefs(userId, result);
      lastFetchedAt = Date.now();
      writeStored(userId, result);
      return result;
    })
    .catch(() =>
      driverPreferences.userId === userId && driverPreferences.loaded
        ? {
            contactRevealMinutes: driverPreferences.contactRevealMinutes,
            poolByDefault: driverPreferences.poolByDefault,
          }
        : null,
    )
    .finally(() => {
      if (pending === request) {
        pending = null;
        pendingForUser = null;
      }
    });
  pending = request;
  return request;
}

/** Updates one or more preference fields on the server and updates shared memory + local cache. */
export async function savePreferencePatch(patch: Partial<DriverPreferences>): Promise<void> {
  const userId = session.user?.id;
  await api('PUT', '/me/preferences', patch);
  if (!userId || session.user?.id !== userId) return;
  const next: DriverPreferences = {
    contactRevealMinutes:
      patch.contactRevealMinutes !== undefined ? patch.contactRevealMinutes : driverPreferences.contactRevealMinutes,
    poolByDefault: patch.poolByDefault !== undefined ? patch.poolByDefault : driverPreferences.poolByDefault,
  };
  applyPrefs(userId, next);
  lastFetchedAt = Date.now();
  writeStored(userId, next);
}

/** Clears cached preferences on sign-out or account change. */
export function clearPreferencesMemory(userId?: string | null) {
  const targetId = userId ?? driverPreferences.userId;
  if (targetId) {
    try {
      if (typeof localStorage !== 'undefined') localStorage.removeItem(keyOf(targetId));
    } catch {
      /* ignore */
    }
  }
  driverPreferences.userId = null;
  driverPreferences.contactRevealMinutes = 60;
  driverPreferences.poolByDefault = false;
  driverPreferences.loaded = false;
  lastFetchedAt = 0;
  pending = null;
  pendingForUser = null;
}
