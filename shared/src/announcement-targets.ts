import { GUIDES, guidePath } from './guides';

/** Preset in-app destinations offered in the admin dropdown for announcements and popup ads. */
export const ANNOUNCEMENT_INTERNAL_TARGETS: readonly { path: string; label: string }[] = [
  { path: '/app', label: '司機端首頁' },
  { path: '/app/pool', label: '接單池' },
  { path: '/app/new', label: '出單' },
  { path: '/app/orders', label: '訂單' },
  { path: '/app/flights', label: '航班動態' },
  { path: '/app/profile-page', label: '名片頁' },
  { path: '/app/deals', label: '特價車' },
  { path: '/app/carpools', label: '拼車' },
  { path: '/app/bookings', label: '預約詢價' },
  { path: '/app/passengers', label: '常用乘客' },
  { path: '/app/drivers', label: '常用司機' },
  { path: '/app/payment-methods', label: '收款方式' },
  { path: '/app/notifications', label: '通知中心' },
  { path: '/app/notification-settings', label: '通知設定' },
  { path: '/app/profile', label: '個人資料' },
  { path: '/support', label: '聯絡客服' },
  { path: '/guide', label: '使用教學目錄' },
  ...GUIDES.map((guide) => ({ path: guidePath(guide.slug), label: `使用教學：${guide.title}` })),
];

const ANNOUNCEMENT_PRESET_PATHS = new Set(ANNOUNCEMENT_INTERNAL_TARGETS.map((item) => item.path));
const ANNOUNCEMENT_SAFE_PATH_RE =
  /^\/(?:app(?:\/[A-Za-z0-9/_-]+)?|guide(?:\/[A-Za-z0-9_-]+)?|support|legal\/(?:terms|privacy))(?:\?[A-Za-z0-9_=&%-]+)?$/;

/**
 * Empty (no link), an allowed internal driver/guide/support/legal path, or an https:// URL.
 * Rejects protocol-relative URLs (//...), traversal (..), whitespace, http:, javascript:, and /o/... links.
 */
export function isValidAnnouncementTarget(value: string): boolean {
  if (value === '') return true;
  if (/^https:\/\/[^\s]+$/i.test(value)) return true;
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('..') || /\s/.test(value)) return false;
  return ANNOUNCEMENT_PRESET_PATHS.has(value) || ANNOUNCEMENT_SAFE_PATH_RE.test(value);
}
