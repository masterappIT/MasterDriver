import assert from 'node:assert/strict';
import test from 'node:test';
import {
  apiUrl,
  canShareUrl,
  clientHeaders,
  DEFAULT_IOS_STORE_URL,
  evaluateAppUpdate,
  mediaUrl,
  openExternalUrl,
  photoSaveErrorText,
  publicUrl,
  saveDataUrlToPhotos,
  shareUrl,
  warmNativeAppInfo,
} from './runtime';
import {
  clearOfflineTrips,
  readOfflineHomeTrips,
  readOfflineOrderDetail,
  saveOfflineHomeTrips,
  saveOfflineOrderDetail,
} from './offline-trips';

function installMemoryLocalStorage() {
  const store = new Map<string, string>();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => [...store.keys()][index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
}

test('apiUrl, mediaUrl, and publicUrl resolve cleanly in default Web mode', () => {
  assert.equal(apiUrl('/orders'), '/api/orders');
  assert.equal(apiUrl('/api/me'), '/api/me');
  assert.equal(mediaUrl('/api/public/group-invites/1/qr'), '/api/public/group-invites/1/qr');
  assert.equal(mediaUrl('https://cdn.example/a.jpg'), 'https://cdn.example/a.jpg');
  assert.equal(mediaUrl(null), '');
  assert.ok(publicUrl('/b/ABC123').endsWith('/b/ABC123'));
});

test('48-hour offline trip cache keeps active near-term trips per user and clears cleanly on sign-out', async () => {
  installMemoryLocalStorage();
  const now = new Date('2026-12-12T12:00:00+08:00');

  await saveOfflineHomeTrips(
    'user_1',
    [
      { id: 'ord_live', status: 'OPEN', pickupAt: '2026-12-12T18:00:00+08:00', origin: '香港機場', destination: '深圳灣' },
      { id: 'ord_done', status: 'COMPLETED', pickupAt: '2026-12-12T10:00:00+08:00', origin: '羅湖', destination: '尖沙咀' },
      { id: 'ord_far', status: 'ASSIGNED', pickupAt: '2026-12-20T10:00:00+08:00', origin: '澳門', destination: '香港' },
    ],
    [{ id: 'ord_claimed', status: 'ASSIGNED', pickupAt: '2026-12-13T09:00:00+08:00', origin: '深圳灣', destination: '中環' }],
    now,
  );

  const home = await readOfflineHomeTrips<{ id: string }>('user_1', now);
  assert.ok(home);
  assert.deepEqual(
    home.dispatched.map((item) => item.id),
    ['ord_live'],
  );
  assert.deepEqual(
    home.claimed.map((item) => item.id),
    ['ord_claimed'],
  );
  assert.equal(await readOfflineHomeTrips('user_2', now), null, 'another user never sees user_1 offline cache');

  await saveOfflineOrderDetail(
    'user_1',
    { id: 'ord_claimed', status: 'ASSIGNED', pickupAt: '2026-12-13T09:00:00+08:00', passengerContact: null },
    now,
  );
  const detail = await readOfflineOrderDetail<{ id: string; passengerContact: string | null }>('user_1', 'ord_claimed', now);
  assert.ok(detail);
  assert.equal(detail.order.id, 'ord_claimed');
  assert.equal(detail.order.passengerContact, null);

  await clearOfflineTrips();
  assert.equal(await readOfflineHomeTrips('user_1', now), null);
  assert.equal(await readOfflineOrderDetail('user_1', 'ord_claimed', now), null);
});

test('saveDataUrlToPhotos uses Android GallerySaver directly and distinguishes permission denial from generic failure', async () => {
  const win = globalThis as unknown as { window?: { Capacitor?: unknown } };
  const previousWindow = win.window;
  try {
    let savedArgs: { dataUrl?: string; filename?: string } | null = null;
    win.window = {
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        Plugins: {
          GallerySaver: {
            saveImage: async (opts: { dataUrl?: string; filename?: string }) => {
              savedArgs = opts;
              return { uri: 'content://media/external/images/media/42' };
            },
          },
        },
      },
    };
    const ok = await saveDataUrlToPhotos('data:image/png;base64,iVBORw0KGgo=', 'name-card.png');
    assert.equal(ok, 'saved');
    assert.deepEqual(savedArgs, { dataUrl: 'data:image/png;base64,iVBORw0KGgo=', filename: 'name-card.png' });

    win.window = {
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        Plugins: {
          GallerySaver: {
            saveImage: async () => {
              const err = new Error('Storage write permission denied') as Error & { code?: string };
              err.code = 'PERMISSION_DENIED';
              throw err;
            },
          },
        },
      },
    };
    const denied = await saveDataUrlToPhotos('data:image/png;base64,iVBORw0KGgo=', 'name-card.png');
    assert.equal(denied, 'denied');
    assert.match(photoSaveErrorText('denied'), /儲存權限/);

    win.window = {
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => 'ios',
        Plugins: {
          Filesystem: {
            writeFile: async () => ({ uri: 'file:///tmp/name-card.png' }),
          },
          Media: {
            savePhoto: async () => {
              throw new Error('User denied access to photo library');
            },
          },
        },
      },
    };
    const iosDenied = await saveDataUrlToPhotos('data:image/png;base64,iVBORw0KGgo=', 'name-card.png');
    assert.equal(iosDenied, 'denied');
    assert.match(photoSaveErrorText('denied'), /MasterDriver → 照片/);
  } finally {
    if (previousWindow === undefined) delete win.window;
    else win.window = previousWindow;
  }
});

test('canShareUrl and shareUrl use Capacitor Share plugin when Web Share API is absent', async () => {
  const win = globalThis as unknown as { window?: { Capacitor?: unknown } };
  const previousWindow = win.window;
  const previousShareDescriptor = Object.getOwnPropertyDescriptor(globalThis.navigator, 'share');
  try {
    Object.defineProperty(globalThis.navigator, 'share', { value: undefined, configurable: true });
    let sharedArgs: { url?: string; title?: string } | null = null;
    win.window = {
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        Plugins: {
          Share: {
            share: async (opts: { url?: string; title?: string }) => {
              sharedArgs = opts;
            },
          },
        },
      },
    };
    assert.equal(canShareUrl(), true);
    const shared = await shareUrl('https://masterdriverapp.masterappinc.com/p/ABC?lang=en');
    assert.equal(shared, 'shared');
    assert.deepEqual(sharedArgs, { url: 'https://masterdriverapp.masterappinc.com/p/ABC?lang=en' });

    win.window = {
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        Plugins: {
          Share: {
            share: async () => {
              throw new Error('Share canceled');
            },
          },
        },
      },
    };
    assert.equal(await shareUrl('https://masterdriverapp.masterappinc.com/p/ABC?lang=en'), 'cancelled');
  } finally {
    if (previousWindow === undefined) delete win.window;
    else win.window = previousWindow;
    if (previousShareDescriptor) Object.defineProperty(globalThis.navigator, 'share', previousShareDescriptor);
    else delete (globalThis.navigator as unknown as { share?: unknown }).share;
  }
});

test('evaluateAppUpdate handles android and ios optional, dismissed, forced, and default URLs', () => {
  const androidFallback = 'https://masterdriverapp.masterappinc.com/download/masterdriver.apk';
  const baseRelease = {
    latestVersionCode: 3,
    latestVersionName: '1.0.1',
    minVersionCode: 0,
    releaseNotes: '修正問題',
    downloadUrl: null,
  };

  assert.equal(evaluateAppUpdate('android', 3, baseRelease, 0, androidFallback).status, 'none');
  assert.equal(evaluateAppUpdate('android', null, baseRelease, 0, androidFallback).status, 'none');
  assert.equal(evaluateAppUpdate(null, 1, baseRelease, 0, androidFallback).status, 'none');

  const optional = evaluateAppUpdate('android', 2, baseRelease, 0, androidFallback);
  assert.equal(optional.status, 'optional');
  assert.equal(optional.available, true);
  assert.equal(optional.downloadUrl, androidFallback);

  const dismissed = evaluateAppUpdate('android', 2, baseRelease, 3, androidFallback);
  assert.equal(dismissed.status, 'none');
  assert.equal(dismissed.available, true);

  const newer = evaluateAppUpdate('android', 2, { ...baseRelease, latestVersionCode: 4 }, 3, androidFallback);
  assert.equal(newer.status, 'optional');

  const forced = evaluateAppUpdate('android', 1, { ...baseRelease, minVersionCode: 2 }, 3, androidFallback);
  assert.equal(forced.status, 'required');
  assert.equal(forced.available, true);

  const iosDefault = evaluateAppUpdate('ios', 6, { ...baseRelease, latestVersionCode: 7 }, 0, androidFallback);
  assert.equal(iosDefault.status, 'optional');
  assert.equal(iosDefault.downloadUrl, DEFAULT_IOS_STORE_URL);

  const iosCustom = evaluateAppUpdate(
    'ios',
    6,
    { ...baseRelease, latestVersionCode: 7, downloadUrl: 'https://testflight.apple.com/join/abc' },
    0,
    androidFallback,
  );
  assert.equal(iosCustom.downloadUrl, 'https://testflight.apple.com/join/abc');
});

test('openExternalUrl delegates to native plugins per platform and rejects non-https URLs', async () => {
  const win = globalThis as unknown as { window?: unknown };
  const previousWindow = win.window;
  let openedUrl = '';
  try {
    win.window = {
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
        Plugins: {
          GallerySaver: {
            openExternalUrl: async ({ url }: { url: string }) => {
              openedUrl = url;
            },
          },
        },
      },
    };
    assert.equal(await openExternalUrl('http://insecure.example/app.apk'), false);
    assert.equal(openedUrl, '');
    assert.equal(await openExternalUrl('https://masterdriverapp.masterappinc.com/download/masterdriver.apk'), true);
    assert.equal(openedUrl, 'https://masterdriverapp.masterappinc.com/download/masterdriver.apk');

    openedUrl = '';
    win.window = {
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => 'ios',
        Plugins: {
          MasterBoxSupport: {
            openExternalUrl: async ({ url }: { url: string }) => {
              openedUrl = url;
            },
          },
        },
      },
    };
    assert.equal(await openExternalUrl('https://testflight.apple.com/join/abc'), true);
    assert.equal(openedUrl, 'https://testflight.apple.com/join/abc');
  } finally {
    if (previousWindow === undefined) delete win.window;
    else win.window = previousWindow;
  }
});

test('warmNativeAppInfo caches native version/build and populates clientHeaders', async () => {
  const win = globalThis as unknown as { window?: unknown };
  const previousWindow = win.window;
  let calls = 0;
  try {
    win.window = {
      Capacitor: {
        isNativePlatform: () => true,
        getPlatform: () => 'ios',
        Plugins: {
          App: {
            getInfo: async () => {
              calls += 1;
              return { version: '1.2.3', build: '42' };
            },
          },
        },
      },
    };
    const [first, second] = await Promise.all([warmNativeAppInfo(), warmNativeAppInfo()]);
    assert.deepEqual(first, { version: '1.2.3', build: 42 });
    assert.deepEqual(second, { version: '1.2.3', build: 42 });
    assert.equal(calls, 1);
    assert.deepEqual(clientHeaders(), {
      'x-md-client': 'ios',
      'x-md-app-version': '1.2.3',
      'x-md-app-build': '42',
    });
  } finally {
    if (previousWindow === undefined) delete win.window;
    else win.window = previousWindow;
  }
});
