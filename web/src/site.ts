import { reactive } from 'vue';
import { api } from './api';

export interface AppReleaseInfo {
  latestVersionCode: number;
  latestVersionName: string;
  minVersionCode: number;
  releaseNotes: string;
  downloadUrl: string | null;
}

interface PublicSettings {
  logoUrl: string | null;
  upgradeUrl: string | null;
  support: { wechatId: string | null; whatsapp: string | null };
  announcement: string | null;
  /** Simplified wording, when the admin wrote one; otherwise `announcement` is converted. */
  announcementHans?: string | null;
  announcementLevel?: 'INFO' | 'IMPORTANT' | 'URGENT' | null;
  announcementTarget?: string | null;
  appReleases?: {
    android: AppReleaseInfo | null;
    ios: AppReleaseInfo | null;
  };
}

/** What the platform admin set for every page (一般設定): logo, links, announcement, app releases. Loaded once. */
export const site = reactive<{ settings: PublicSettings | null }>({ settings: null });

let loading: Promise<void> | null = null;

export function loadSite() {
  loading ??= api<PublicSettings>('GET', '/public/settings')
    .then((settings) => {
      site.settings = settings;
    })
    .catch(() => {
      // Pages work without it; try again the next time one asks.
      loading = null;
    });
  return loading;
}

export function refreshSite() {
  loading = null;
  return loadSite();
}
