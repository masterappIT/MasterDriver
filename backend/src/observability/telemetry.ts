/**
 * 數據流監控's live events on this instance. Anything may emit; nothing is built or sent while
 * no admin page is watching. Business steps (出單, 搶單…) and database queries are told here so
 * the page can light up the 業務服務 and 資料庫 nodes, as on Master Travel's page.
 */

export type TelemetrySource = 'driver' | 'passenger' | 'admin' | 'backend' | 'service' | 'data';

export interface TelemetryEvent {
  type: 'request:end' | 'domain:end' | 'data:end';
  source: TelemetrySource;
  status: 'success' | 'error' | string;
  timestamp: string;
  method?: string;
  /** The route, not the address: /api/c/:confirmCode, never the passenger's own link. */
  path?: string;
  operation?: string;
  httpStatus?: number;
  durationMs?: number;
  category?: 'application' | 'health';
  region?: string;
  client?: Client;
  device?: string | null;
  version?: string | null;
  scene?: string | null;
}

export type Client = 'WECHAT' | 'WHATSAPP' | 'IOS_APP' | 'ANDROID_APP' | 'BROWSER' | 'NONE';

type Listener = (event: TelemetryEvent) => void;
const listeners = new Set<Listener>();

export const telemetry = {
  get watched() {
    return listeners.size > 0;
  },
  listen(listener: Listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  emit(event: Omit<TelemetryEvent, 'timestamp'>) {
    if (listeners.size === 0) return;
    const stamped = { ...event, timestamp: new Date().toISOString() } as TelemetryEvent;
    for (const listener of listeners) listener(stamped);
  },
  /** A business step finished: 出單, 搶單, 乘客確認, 完成, 取消, 新預約, 發簡訊. */
  domain(operation: string, status: 'success' | 'error' | string = 'success') {
    telemetry.emit({ type: 'domain:end', source: 'service', operation, status });
  },
};

// ------------------------------------------------------------ classification

/** Which part of MasterDriver a request belongs to, by its route. */
export function sourceOf(path: string): TelemetrySource {
  if (path.startsWith('/api/admin')) return 'admin';
  if (path.startsWith('/api/health')) return 'backend';
  // The passenger's confirmation link, the 名片頁 and the booking link: opened without an account.
  if (path.startsWith('/api/c/') || path.startsWith('/api/public/profiles') || path.startsWith('/api/public/bookings')) return 'passenger';
  if (path.startsWith('/api/public')) return 'backend';
  return 'driver';
}

export const categoryOf = (path: string): 'application' | 'health' => (path.startsWith('/api/health') ? 'health' : 'application');

/**
 * Long-lived streams are counted as connections, not requests; the monitor does not watch itself;
 * the phones' load reports are about other requests, not visits of their own.
 */
export const observed = (path: string) =>
  path !== '/api/admin/observability/stream' && path !== '/api/notifications/stream' && path !== '/api/public/load-report';

/**
 * Where the page was opened. WhatsApp often opens links in the phone's own browser, so a
 * WhatsApp visit can also count as 其他瀏覽器.
 */
export function clientOf(userAgent: string | undefined, appClientHeader?: string | string[]): Client {
  const tag = (Array.isArray(appClientHeader) ? appClientHeader[0] : appClientHeader)?.trim().toLowerCase();
  if (tag === 'ios') return 'IOS_APP';
  if (tag === 'android') return 'ANDROID_APP';
  if (!userAgent) return 'NONE';
  if (/MicroMessenger/i.test(userAgent)) return 'WECHAT';
  if (/WhatsApp/i.test(userAgent)) return 'WHATSAPP';
  if (/Mozilla\//.test(userAgent)) return 'BROWSER';
  return 'NONE';
}

/** Routes that represent background polling or session bootstrap rather than an active user scenario. */
const PASSIVE_SCENE_PATHS = new Set([
  '/api/notifications',
  '/api/me',
  '/api/me/bookings/unread',
  '/api/carpools/unread',
  '/api/me/push-tokens',
  '/api/me/update-notice',
  '/api/me/app-interest',
  '/api/me/upgrade',
  '/api/support/masterbox-credential',
  '/api/public/settings',
  '/api/public/ads',
  '/api/public/ads/impressions',
]);

export const isPassiveScene = (path: string) => PASSIVE_SCENE_PATHS.has(path);

/** Concise Traditional Chinese scenario label for a route and HTTP method. */
export function sceneOf(method: string | undefined, path: string): string | null {
  const m = (method ?? 'GET').toUpperCase();
  if (path === '/api/orders' && m === 'POST') return '出單';
  if (path === '/api/orders/pool') return '逛接單池';
  if (path === '/api/orders/passengers') return '客人通訊錄';
  if (path === '/api/orders' && m === 'GET') return '看我的訂單';
  if (path === '/api/orders/:id' && m === 'GET') return '看訂單詳情';
  if (
    path === '/api/orders/:id/progress' ||
    path === '/api/orders/:id/complete' ||
    path === '/api/orders/:id/carpool-seats/:seatId/progress'
  ) {
    return '回報行程進度';
  }
  if (
    path === '/api/orders/:id/payment' ||
    path === '/api/orders/:id/settlement' ||
    path === '/api/orders/:id/carpool-seats/:seatId/payment'
  ) {
    return '標記收款／結清';
  }
  if (path.startsWith('/api/orders/')) return '管理訂單';

  if (path === '/api/o/:code/claim' && m === 'POST') return '搶單';
  if (path.startsWith('/api/o/')) return '看搶單頁';

  if (path === '/api/c/:confirmCode/confirm' && m === 'POST') return '乘客確認行程';
  if (path.startsWith('/api/c/')) return '乘客確認頁';

  if (path === '/api/carpools' && m === 'POST') return '開拼車';
  if (path === '/api/carpools/unread') return '開啟／載入司機端';
  if (path.startsWith('/api/carpools')) return '管理拼車';
  if (path.startsWith('/api/public/carpools') || path.startsWith('/api/public/carpool-seats') || path.startsWith('/api/s/')) {
    return '乘客拼車頁';
  }

  if (path.startsWith('/api/deals')) return '管理特價車';
  if (path.startsWith('/api/public/deals')) return '乘客特價車頁';

  if (path.startsWith('/api/me/profile-page')) return '編輯名片頁';
  if (path === '/api/me/bookings/unread') return '開啟／載入司機端';
  if (path.startsWith('/api/me/bookings')) return '處理預約／報價';
  if (path.startsWith('/api/public/profiles')) return '乘客名片頁';
  if (path.startsWith('/api/public/bookings')) return '乘客預約頁';

  if (path === '/api/flights') return '查機場航班';
  if (path.startsWith('/api/flights/mfm')) return '查澳門航班';
  if (path.startsWith('/api/flights')) return '查香港航班';
  if (path === '/api/me/profile') return '司機資料';
  if (path.startsWith('/api/me/group-invites')) return '派單群設定';
  if (path.startsWith('/api/me/payment-methods')) return '收款方式設定';
  if (path.startsWith('/api/me/drivers')) return '我的司機';
  if (path === '/api/me/credits') return '查點數餘額';
  if (path.startsWith('/api/notifications') || path === '/api/me/notification-settings') return '通知中心';
  if (path === '/api/support/masterbox-credential') return '開啟／載入司機端';
  if (path.startsWith('/api/support')) return '聯絡客服';
  if (path.startsWith('/api/auth')) return '登入／驗證碼';
  if (path === '/api/me' || path.startsWith('/api/me/')) return '開啟／載入司機端';
  if (path.startsWith('/api/admin')) return '後台管理';
  if (path.startsWith('/api/public')) return '公開設定／載入';
  return null;
}

/** "SELECT Order", "UPDATE Notification", from a query Prisma ran; nothing else of the SQL. */
export function queryOperation(sql: string) {
  const verb = /^\s*(SELECT|INSERT|UPDATE|DELETE)\b/i.exec(sql)?.[1]?.toUpperCase();
  if (!verb) return null;
  const table = /"public"\."(\w+)"/.exec(sql)?.[1];
  return table ? `${verb} ${table}` : verb;
}

/** 00:00 of the day in Hong Kong (UTC+8) that `date` falls on, as the date column stores it. */
export const hongKongDay = (date = new Date()) => new Date(`${new Date(date.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10)}T00:00:00.000Z`);
