/**
 * 頂部公告 a driver can close: only the 一般 (INFO) level. 重要 and 緊急 stay, since they are about
 * what is happening to the service. Closing remembers which announcement it was, so changing
 * the wording (or the level) brings it back for everyone.
 */
export type AnnouncementLevel = 'INFO' | 'IMPORTANT' | 'URGENT';

export const ANNOUNCEMENT_DISMISSED_KEY = 'md-announcement-dismissed';

export const announcementDismissible = (level: AnnouncementLevel) => level === 'INFO';

export const announcementDismissKey = (level: AnnouncementLevel, text: string, textHans: string | null | undefined) =>
  `${level}|${text}|${textHans ?? ''}`;

export function readDismissedAnnouncement(storage: Pick<Storage, 'getItem'> | null): string | null {
  try {
    return storage?.getItem(ANNOUNCEMENT_DISMISSED_KEY) ?? null;
  } catch {
    return null;
  }
}

export function dismissAnnouncement(key: string, storage: Pick<Storage, 'setItem'> | null) {
  try {
    storage?.setItem(ANNOUNCEMENT_DISMISSED_KEY, key);
  } catch {
    /* private mode: it simply shows again next visit */
  }
}

export const announcementStorage = (): Storage | null => {
  try {
    return localStorage;
  } catch {
    return null;
  }
};
