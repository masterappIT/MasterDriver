import type { Client } from '../observability/telemetry';

/** Where and to whom the 頂部公告 is shown; every flag defaults to on. */
export interface AnnouncementAudience {
  announcementOnWeb: boolean;
  announcementOnIos: boolean;
  announcementOnAndroid: boolean;
  announcementOnHant: boolean;
  announcementOnHans: boolean;
}

/** Who is asking: where the request came from, and the country code of the signed-in driver (null when nobody is). */
export interface AnnouncementViewer {
  client: Client;
  countryCode: string | null;
}

/**
 * The announcement shows only on the ends ticked (網頁 covers 微信, WhatsApp and other browsers; the
 * apps are told apart by x-md-client) and, when only one language is ticked, only to drivers of
 * that language by phone region: +86 reads Simplified, +852 and +853 Traditional. Nobody signed
 * in yet has no region, so a one-language announcement waits until they sign in.
 */
export function announcementVisible(setting: AnnouncementAudience, viewer: AnnouncementViewer): boolean {
  const onClient =
    viewer.client === 'IOS_APP'
      ? setting.announcementOnIos
      : viewer.client === 'ANDROID_APP'
        ? setting.announcementOnAndroid
        : setting.announcementOnWeb;
  if (!onClient) return false;
  if (setting.announcementOnHant && setting.announcementOnHans) return true;
  if (viewer.countryCode === null) return false;
  return viewer.countryCode === '+86' ? setting.announcementOnHans : setting.announcementOnHant;
}
