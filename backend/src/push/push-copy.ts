import type { Currency, NotificationKind } from '../../generated/prisma';

export interface PushContent {
  title: string;
  body: string;
  path: string;
  kind: NotificationKind | 'POOL_NEW_ORDER';
}

const TITLES_HANT: Record<NotificationKind, string> = {
  ORDER_CLAIMED: '你出的單有司機接了',
  ORDER_CONFIRMED: '乘客確認了行程',
  ORDER_COMPLETED: '行程已標記完成',
  ORDER_CANCELLED: '你接的單已被取消',
  ORDER_CANCELLED_BY_STAFF: '平台客服代你取消了一張單',
  ORDER_REOPENED: '出單者已改派你接的單',
  ORDER_RELEASED: '接單司機取消了接單，已回到等人搶',
  ORDER_UNCLAIMED: '你出的單還沒人接',
  ORDER_CHANGED: '出單者改了你接的行程，請確認',
  ORDER_CHANGE_ACKED: '接單司機確認了行程修改',
  ORDER_SETTLED: '出單者標記了已結清',
  CONTACT_REVEALED: '現在可以看乘客電話了',
  BOOKING_NEW: '名片頁有客人詢價',
  BOOKING_ACCEPTED: '乘客同意了你的報價',
  BOOKING_CANCELLED: '乘客取消了詢價',
  CARPOOL_SEAT_NEW: '有人報了你的拼車',
  CARPOOL_SEAT_WAITING: '有人報了你的拼車，等你確認',
  CARPOOL_SEAT_CANCELLED: '乘客取消了拼車報位',
  CARPOOL_FORMED: '你的拼車已成行',
  CARPOOL_CLOSED: '你的拼車已截止報位',
  DEAL_BOOKING_NEW: '特價車有人預約，等你確認',
  DEAL_BOOKING_ACCEPTED: '特價車有人訂了，去安排行程',
  SUPPORT_REPLY: '客服回覆了你',
};

const TITLES_HANS: Record<NotificationKind, string> = {
  ORDER_CLAIMED: '你出的单有司机接了',
  ORDER_CONFIRMED: '乘客确认了行程',
  ORDER_COMPLETED: '行程已标记完成',
  ORDER_CANCELLED: '你接的单已被取消',
  ORDER_CANCELLED_BY_STAFF: '平台客服代你取消了一张单',
  ORDER_REOPENED: '出单者已改派你接的单',
  ORDER_RELEASED: '接单司机取消了接单，已回到等人抢',
  ORDER_UNCLAIMED: '你出的单还没人接',
  ORDER_CHANGED: '出单者改了你接的行程，请确认',
  ORDER_CHANGE_ACKED: '接单司机确认了行程修改',
  ORDER_SETTLED: '出单者标记了已结清',
  CONTACT_REVEALED: '现在可以看乘客电话了',
  BOOKING_NEW: '名片页有客人询价',
  BOOKING_ACCEPTED: '乘客同意了你的报价',
  BOOKING_CANCELLED: '乘客取消了询价',
  CARPOOL_SEAT_NEW: '有人报了你的拼车',
  CARPOOL_SEAT_WAITING: '有人报了你的拼车，等你确认',
  CARPOOL_SEAT_CANCELLED: '乘客取消了拼车报位',
  CARPOOL_FORMED: '你的拼车已成行',
  CARPOOL_CLOSED: '你的拼车已截止报位',
  DEAL_BOOKING_NEW: '特价车有人预约，等你确认',
  DEAL_BOOKING_ACCEPTED: '特价车有人订了，去安排行程',
  SUPPORT_REPLY: '客服回复了你',
};

const DAYS_HANT = ['日', '一', '二', '三', '四', '五', '六'] as const;

/** Formats pickup time in Hong Kong time (UTC+8), e.g. "10/15（三）14:30". */
export function formatHongKongPickup(date: Date): string {
  const hk = new Date(date.getTime() + 8 * 3_600_000);
  const month = String(hk.getUTCMonth() + 1).padStart(2, '0');
  const day = String(hk.getUTCDate()).padStart(2, '0');
  const weekday = DAYS_HANT[hk.getUTCDay()];
  const hours = String(hk.getUTCHours()).padStart(2, '0');
  const minutes = String(hk.getUTCMinutes()).padStart(2, '0');
  return `${month}/${day}（${weekday}）${hours}:${minutes}`;
}

const CURRENCY_PREFIX: Record<Currency, string> = {
  HKD: 'HK$',
  CNY: 'RMB¥',
  MOP: 'MOP$',
};

export function formatMinorPrice(minor: number | null | undefined, currency: Currency): string {
  if (minor === null || minor === undefined) return '';
  const major = minor % 100 === 0 ? String(minor / 100) : (minor / 100).toFixed(2);
  return `${CURRENCY_PREFIX[currency]}${major}`;
}

export function buildNotificationPush(
  input: {
    kind: NotificationKind;
    orderId?: string | null;
    bookingId?: string | null;
    carpoolId?: string | null;
    summary: string;
    pickupAt?: Date | null;
  },
  locale: string,
): PushContent {
  const hans = locale === 'zh-Hans';
  const title = hans ? TITLES_HANS[input.kind] : TITLES_HANT[input.kind];
  const detail = [input.pickupAt ? formatHongKongPickup(input.pickupAt) : '', input.summary].filter(Boolean).join('　');
  const defaultBody = hans ? '点击打开 MasterDriver 查看详情' : '點擊打開 MasterDriver 查看詳情';
  const path =
    input.kind === 'SUPPORT_REPLY'
      ? '/support'
      : input.bookingId
        ? `/app/bookings/${input.bookingId}`
        : input.carpoolId
          ? `/app/carpools/${input.carpoolId}`
          : input.orderId && input.kind !== 'ORDER_REOPENED'
            ? `/app/orders/${input.orderId}`
            : '/app/notifications';
  return {
    title,
    body: detail || defaultBody,
    path,
    kind: input.kind,
  };
}

export function buildPoolOrderPush(
  order: {
    code: string;
    origin: string;
    destination: string;
    pickupAt: Date;
    immediate?: boolean;
    driverPriceMinor?: number | null;
    driverCurrency: Currency;
  },
  locale: string,
  favoritePriority: boolean,
): PushContent {
  const hans = locale === 'zh-Hans';
  const title = favoritePriority
    ? hans
      ? '常用司机优先新单'
      : '常用司機優先新單'
    : hans
      ? '接单池有新单'
      : '接單池有新單';
  const when = order.immediate ? (hans ? '即时出发' : '即時出發') : formatHongKongPickup(order.pickupAt);
  const price = formatMinorPrice(order.driverPriceMinor, order.driverCurrency);
  const body = [when, `${order.origin} → ${order.destination}`, price].filter(Boolean).join(' · ');
  return {
    title,
    body,
    path: `/o/${order.code}`,
    kind: 'POOL_NEW_ORDER',
  };
}
