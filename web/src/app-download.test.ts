import assert from 'node:assert/strict';
import test from 'node:test';
import {
  APP_DOWNLOAD_COOLDOWN_MS,
  APP_DOWNLOAD_DISMISSED_KEY,
  appDownloadBannerDue,
  dismissAppDownloadBanner,
} from './app-download';

const memory = () => {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
};

test('banner shows when never closed', () => {
  assert.equal(appDownloadBannerDue(1_000_000, memory()), true);
});

test('banner hides for 3 days after closing, then returns, and keeps cycling', () => {
  const storage = memory();
  const start = 1_700_000_000_000;
  dismissAppDownloadBanner(start, storage);
  assert.equal(appDownloadBannerDue(start + 1000, storage), false);
  assert.equal(appDownloadBannerDue(start + APP_DOWNLOAD_COOLDOWN_MS - 1, storage), false);
  assert.equal(appDownloadBannerDue(start + APP_DOWNLOAD_COOLDOWN_MS, storage), true);
  const second = start + APP_DOWNLOAD_COOLDOWN_MS + 5000;
  dismissAppDownloadBanner(second, storage);
  assert.equal(appDownloadBannerDue(second + 1000, storage), false);
  assert.equal(appDownloadBannerDue(second + APP_DOWNLOAD_COOLDOWN_MS, storage), true);
});

test('garbage or future stored time shows the banner; missing storage never throws', () => {
  const bad = memory();
  bad.setItem(APP_DOWNLOAD_DISMISSED_KEY, 'abc');
  assert.equal(appDownloadBannerDue(1000, bad), true);
  const future = memory();
  future.setItem(APP_DOWNLOAD_DISMISSED_KEY, '999999');
  assert.equal(appDownloadBannerDue(1000, future), true);
  assert.equal(appDownloadBannerDue(1000, null), true);
  assert.doesNotThrow(() => dismissAppDownloadBanner(1000, null));
  const throwing = {
    getItem: () => {
      throw new Error('denied');
    },
    setItem: () => {
      throw new Error('denied');
    },
  };
  assert.equal(appDownloadBannerDue(1000, throwing), true);
  assert.doesNotThrow(() => dismissAppDownloadBanner(1000, throwing));
});
