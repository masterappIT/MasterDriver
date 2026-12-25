/**
 * Lazy-loaded English dictionary for public passenger pages (/p/, /b/, /c/), their shared
 * components, and the Canvas name card. Never imported by the initial driver app bundle.
 */

const EXACT: Record<string, string> = {
  // Brand & common
  'MasterDriver 司機幫': 'MasterDriver',
  '由 MasterDriver 司機幫提供': 'Powered by MasterDriver',
  '由 MasterDriver 司機幫 提供': 'Powered by MasterDriver',
  司機幫: '',
  司機: 'Driver',
  師: 'D',
  乘客: 'Passenger',
  返回: 'Back',
  關閉: 'Close',
  取消: 'Cancel',
  複製: 'Copy',
  打開: 'Open',
  致電: 'Call',
  電話: 'Phone',
  微信: 'WeChat',
  香港號碼: 'HK Phone',
  澳門號碼: 'Macau Phone',
  內地號碼: 'Mainland Phone',
  區號: 'Country Code',
  '8 位數字': '8 digits',
  '10 位數字': '10 digits',
  '11 位手機號碼': '11-digit mobile number',
  '電話號碼（不含區號）': 'Phone number (without code)',
  '電話請填 8 位數字': 'Please enter an 8-digit phone number',
  '電話請填 10 位數字': 'Please enter a 10-digit phone number',
  '電話請填 11 位內地手機號碼': 'Please enter an 11-digit Mainland mobile number',
  請填寫有效的電話號碼: 'Please enter a valid phone number',
  '乘客電話請填 8 位數字': 'Please enter an 8-digit phone number',
  '乘客電話請填 10 位數字': 'Please enter a 10-digit phone number',
  '乘客電話請填 11 位內地手機號碼': 'Please enter an 11-digit Mainland mobile number',
  重新載入: 'Reload',
  '網路不穩，部分內容沒有載入': 'Connection unstable. Some content could not load.',
  介面語言: 'Display Language',
  '複製失敗，請長按文字自行複製': 'Copy failed. Please long-press to copy.',
  '複製失敗，請長按網址自行複製': 'Copy failed. Please long-press the URL to copy.',
  '複製失敗，請長按連結自行複製': 'Copy failed. Please long-press the link to copy.',
  已複製: 'Copied',
  已複製連結: 'Link copied',
  已複製號碼: 'Number copied',
  '已複製微信號，到微信加好友': 'WeChat ID copied. Add in WeChat.',
  '已複製號碼，到 WhatsApp 找這個號碼': 'Number copied. Open WhatsApp to message.',
  '已複製連結，請在 WhatsApp 打開': 'Link copied. Open it in WhatsApp.',
  '複製 WhatsApp 號碼': 'Copy WhatsApp number',
  '用 WhatsApp 聯絡': 'Contact on WhatsApp',
  '© 2026 MasterApp Inc. 版權所有。': '© 2026 MasterApp Inc. All rights reserved.',

  // Name card & public profile page (/p/:code)
  司機名片: 'PRIVATE DRIVER',
  掃碼預約: 'Scan to Book',
  可用: 'Via',
  車輛照片: 'Vehicle photo',
  '這是預覽，只有你看得到。到「我的」裡的「我的名片頁」公開後，乘客才打得開。':
    'Preview only (visible only to you). Publish in "My Profile Card" so passengers can open it.',
  直接聯絡: 'Direct Contact',
  預約行程: 'Request a Quote',
  '送出後司機會回覆報價。不用註冊，也不用先付款。':
    'Submit your trip details and the driver will send a quote. No sign-up or upfront payment.',
  '日期時間（香港時間）': 'Pickup Date & Time (HK Time, UTC+8)',
  '去程日期時間（香港時間）': 'Outbound Date & Time (HK Time, UTC+8)',
  '回程時間（香港時間）': 'Return Date & Time (HK Time, UTC+8)',
  '直達、往返或接駁': 'Trip type',
  直達: 'Direct',
  往返: 'Round-Trip',
  接駁: '2-Car Border',
  '中途換一次車，由兩位司機接送，你只付一個價錢。在哪裡換車由司機安排。':
    'Change car once at the border with 2 drivers for one combined fare. Transfer point arranged by the driver.',
  '去程到目的地，回程預設原路回來，一個價錢。':
    'Outbound to destination and return by the reverse route for one combined fare.',
  出發地: 'Pickup location',
  目的地: 'Drop-off location',
  '從哪裡出發，例如：香港國際機場': 'Pickup, e.g. Hong Kong Intl Airport',
  '去哪裡，例如：深圳灣口岸': 'Drop-off, e.g. Shenzhen Bay Port',
  '回程地點不同？': 'Different return locations?',
  '回程路線（不填就是原路回來）': 'Return route (leave blank for reverse route)',
  回程上車地點: 'Return pickup location',
  回程目的地: 'Return drop-off location',
  回程從哪裡上車: 'Return pickup location',
  回程去哪裡: 'Return drop-off location',
  人數: 'Passengers',
  行李: 'Luggage',
  稱呼: 'Your name',
  '怎樣稱呼你，例如：王小姐': 'Your name, e.g. Ms. Lee',
  '你的電話，只有這位司機看得到': 'Your phone number (visible only to this driver)',
  '微信號（選填）': 'WeChat ID (optional)',
  '備註（選填）': 'Notes (optional)',
  '例如：航班號碼、需要兒童座椅': 'e.g. Flight number, child seat needed',
  送出預約: 'Request Quote',
  預約這位師傅: 'Request a Quote',
  回程的時間要晚於去程: 'Return time must be after outbound pickup time.',
  '這是司機自己的頁面。MasterDriver 不審核司機，也不擔保服務；車費和行程由你和司機自行約定，平台不收款。':
    "This is the driver's personal page. MasterDriver does not vet drivers or guarantee services. Fares and trip details are agreed directly with the driver; the platform collects no payment.",
  檢舉這個頁面: 'Report this page',
  '請向介紹你來的司機要一條新的連結。': 'Please ask the driver who shared this link for a new one.',
  看大圖: 'Zoom',
  展開全文: 'Read more',
  收合: 'Show less',
  限時特價車: 'Special Deal',
  行程資料: 'Trip Details',
  聯絡方式: 'Contact Info',
  後天: 'In 2 days',
  互換出發地與目的地: 'Swap pickup and drop-off',
  改回原路返回: 'Use reverse route',
  '航班號（選填，方便司機查詢延誤）': 'Flight No. (optional, for delay tracking)',
  '例如：CX888': 'e.g. CX888',
  '已自動帶入上次聯絡資料，可隨時修改': 'Prefilled from your last visit (saved on this device).',
  清除: 'Clear',
  '送出中…': 'Sending…',
  請選擇未來的上車時間: 'Please choose a pickup time in the future.',
  減少: 'Decrease',
  增加: 'Increase',
  分享: 'Share',
  已複製名片頁連結: 'Profile link copied',
  微信內複製: 'Copy in WeChat',
  橫滑查看更多: 'Swipe for more',
  送出即確認: 'Instant confirm',
  待司機確認: 'Driver confirms',
  '新增微信號、兒童座椅或備註（選填）': 'Add WeChat ID, child seat or notes (optional)',
  修改: 'Edit',
  收起: 'Done',
  已填寫: 'Added',
  '免註冊 · 不先付款': 'No sign-up · No prepayment',
  預約報價: 'Request Quote',
  司機目前以直接聯絡接單: 'Direct contact only',

  // Plate kinds & vehicle regions
  單牌: 'Single-Plate',
  兩地牌: 'Cross-Border Dual-Plate',
  三地牌: 'HK-MO-CN Triple-Plate',
  香港: 'HK',
  澳門: 'MO',
  粵Z: 'GD-Z',

  // Booking status page (/b/:code)
  我的預約: 'My Booking Request',
  '請聯絡你詢價的司機，或回到司機的名片頁重新詢價。':
    'Please contact the driver directly or return to their profile card to submit a new request.',
  '預約已送出。請保存這個頁面的連結，司機回覆後在這裡看得到；司機也可能直接用你留的聯絡方式找你。':
    'Request sent! Save this link to check the driver’s quote. The driver may also contact you directly.',
  複製連結: 'Copy Link',
  正在等司機確認你的預約: 'Waiting for the driver to confirm your booking',
  正在等司機報價: 'Waiting for the driver’s quote',
  '你已訂到，正在等司機安排行程': 'Booking confirmed — waiting for driver to finalize trip',
  '你已同意報價，正在等司機安排行程': 'Quote accepted — waiting for driver to finalize trip',
  '司機回覆後，這一頁會自動更新，不用重新整理。': 'This page updates automatically when the driver replies.',
  '已送出，等司機回覆': 'Sent · Awaiting Quote',
  司機已報價: 'Quoted',
  '你已同意報價，等司機安排': 'Accepted · Finalizing',
  司機已安排行程: 'Trip Arranged',
  司機未能接這個行程: 'Unavailable',
  你已取消: 'Cancelled',
  '已送出，等司機確認': 'Sent · Awaiting Confirmation',
  '你已訂到，等司機安排行程': 'Confirmed · Finalizing',
  司機未能接這個預約: 'Unavailable',
  '接駁（中途換車）': '2-Car Border Handoff',
  '特價（包車）': 'Special Deal (Private Car)',
  司機的報價: 'Driver’s Quote',
  '車費由你和司機自行約定並直接支付給司機，平台不收款。':
    'Pay the driver directly as agreed. MasterDriver does not collect fares.',
  同意這個報價: 'Accept This Quote',
  '查看司機與車牌，確認行程': 'View Driver & Confirm Trip',
  取消預約: 'Cancel Request',
  '確定取消這個預約？': 'Cancel this booking request?',
  回到特價車: 'Back to Deal',
  再預約一次: 'Book Again',

  // Confirm page (/c/:confirmCode)
  你的行程: 'Your Trip',
  '請聯絡為你安排行程的司機，取得新的連結。': 'Please contact your coordinator for a new link.',
  '這個行程已取消，如有疑問請聯絡為你安排的司機。': 'This trip has been cancelled. Contact your coordinator with any questions.',
  行程已完成: 'Trip Completed',
  '多謝乘搭。遺留物品或其他問題，請聯絡為你安排的人。':
    'Thank you for riding! For lost items or follow-ups, please contact your coordinator.',
  往返行程: 'Round-Trip Itinerary',
  去程: 'Outbound',
  回程: 'Return',
  '費用（來回）': 'Round-Trip Fare',
  費用: 'Fare',
  去程司機: 'Outbound Driver',
  回程司機: 'Return Driver',
  '接送司機（去程和回程）': 'Assigned Driver (Both Ways)',
  接送司機: 'Assigned Driver',
  '開車來接你的人，上車前認這輛車。': 'Your driver for pickup. Match this vehicle before boarding.',
  '先來接你的車，上車前認這輛車。': 'First car for pickup. Match this vehicle before boarding.',
  '換車後接你的車，換車時認這輛車。': 'Second car after border handoff. Match this vehicle before boarding.',
  司機的車: 'Driver’s vehicle',
  '司機沒有公開車牌。上車前請先打給司機，或向為你安排的人確認是哪一輛車。':
    'License plate is hidden. Please call your driver or coordinator to confirm the vehicle before boarding.',
  '司機安排中，安排好後這裡會顯示司機和車牌。':
    'Assigning a driver. Driver details and license plate will appear here once confirmed.',
  '接駁行程：中途會換車，由兩位司機接送。':
    '2-car border handoff: you will change vehicles once at the border with two drivers.',
  為你安排的人: 'Trip Coordinator',
  '幫你安排這趟車。行程有問題、要更改或付車費，都找這位。':
    'Arranged this trip for you. Contact them for any changes, questions, or fare payment.',
  安排行程的人: 'Coordinator',
  '看他的名片頁，下次直接約': 'View profile card to book direct next time',
  '行程群：你、司機和為你安排的人都在裡面': 'Trip group chat (you, driver & coordinator)',
  '複製 WhatsApp 群連結': 'Copy WhatsApp Group Link',
  '用 WhatsApp 加入行程群': 'Join Trip Group on WhatsApp',
  行程群二維碼: 'Trip group QR code',
  '在微信長按識別二維碼加入群聊': 'Long-press the QR code in WeChat to join',
  付款方式: 'Payment Methods',
  已確認收到你的付款: 'Payment confirmed received',
  '長按圖片可以儲存，再到對應的 App 掃碼付款': 'Long-press to save the QR code and scan in the payment app',
  確認行程: 'Confirm Trip',
  '確認中…': 'Confirming…',
  包鐘: 'Charter',
  每小時: 'Hourly Rate',
  超時: 'Overtime',
  另計: 'Extras (excl.)',
  微信收款: 'WeChat Pay',
  支付寶收款: 'Alipay',
  PayMe: 'PayMe',
  '轉數快 FPS': 'FPS (Faster Payment System)',
  銀行轉帳: 'Bank Transfer',
  其他: 'Other',

  // PhoneField & RoutePoints
  其他區號: 'Other +code',
  上車: 'Pickup',
  途經: 'Stop',
  行程: 'Itinerary',
  結束: 'Drop-off',

  // Deal public page (/d/:code) & CarpoolCar
  特價車: 'Special Deal',
  可以預約: 'Available',
  已接滿: 'Fully Booked',
  已關閉: 'Closed',
  已下架: 'Unavailable',
  已過期: 'Expired',
  '在這個時段內，你自己選出發時間': 'Choose your preferred pickup time within this window',
  看司機的名片頁: 'View driver’s profile card',
  '司機沒有公開車牌。上車前請先打給司機，確認是哪一輛車。':
    'License plate is hidden. Please call your driver to confirm the vehicle before boarding.',
  '打開司機的名片頁，問問有沒有其他車': 'View driver’s profile to ask about other rides',
  '這個特價車已接滿。': 'This special deal is fully booked.',
  '司機已關閉這個特價車，不再接受預約。': 'The driver has closed this special deal and is no longer accepting bookings.',
  '這個特價車已下架。': 'This special deal is no longer available.',
  '這個特價車已過了出發時間。': 'This special deal has passed its pickup time.',
  預約: 'Book Now',
  '送出就訂到，整部車給你這一組。不用註冊，也不用先付款。':
    'Instant booking for your private party. No sign-up or upfront payment.',
  '送出後等司機確認，整部車給你這一組。不用註冊，也不用先付款。':
    'Request sent for driver confirmation (private car for your party). No sign-up or upfront payment.',
  '出發時間（香港時間）': 'Pickup Time (HK Time, UTC+8)',
  '在哪裡上車（選填）': 'Pickup location (optional)',
  '在哪裡下車（選填）': 'Drop-off location (optional)',
  '例如：航班號碼、帶嬰兒車': 'e.g. Flight number, stroller',
  '這個特價由司機自己定。MasterDriver 不審核司機，也不擔保服務；車費由你和司機自行約定並直接支付，平台不收款。':
    'This special deal is set by the driver. MasterDriver does not vet drivers or guarantee services. Fares are agreed and paid directly to the driver; the platform collects no payment.',
  檢舉這個特價車: 'Report this deal',

  // UI/UX upgrade shared components & progress labels
  待你確認行程: 'Please Confirm Your Trip',
  行程已確認: 'Trip Confirmed',
  行程已取消: 'Trip Cancelled',
  已安排: 'Arranged',
  已確認: 'Confirmed',
  司機出發: 'En Route',
  已完成: 'Done',
  今天: 'Today',
  明天: 'Tomorrow',
  上一張: 'Previous',
  下一張: 'Next',
  點圖看大圖: 'Tap to zoom',
  請選擇時間: 'Select time',

  // API error messages (exact matches from api.ts ERROR_TEXT)
  '資料不正確，請檢查後再試': 'Invalid details. Please check and try again.',
  找不到這張單: 'Trip not found.',
  '找不到這個名片頁，或司機尚未公開': 'Profile card not found or not yet published.',
  '你的名片頁已被平台下架，請聯絡客服': 'This profile card has been taken down.',
  找不到這個預約: 'Booking request not found.',
  '找不到這個預約，請確認連結是否正確': 'Booking request not found. Please check the link.',
  '找不到這個行程，請確認連結是否正確': 'Trip not found. Please check the link.',
  '這個預約已經結束，不能再更改': 'This booking request is closed and can no longer be changed.',
  '這個預約已經結束或已改變，請重新整理': 'This booking request has changed or closed. Please refresh.',
  請選擇將來的時間: 'Please choose a time in the future.',
  '今天送出的預約太多了，請直接聯絡司機': 'Too many booking requests sent today. Please contact the driver directly.',
  '這位司機今天的預約已滿，請直接聯絡司機或明天再試':
    'This driver has reached today’s booking limit. Please contact them directly or try again tomorrow.',
  '網路不穩，沒有載入成功，請稍後重新載入': 'Unstable connection. Please reload in a moment.',
  '今天的預約次數已達上限，請明天再試或直接聯絡司機':
    'Daily booking request limit reached. Please try again tomorrow or contact the driver directly.',
  '這位司機今天的預約已滿，請直接聯絡司機': 'This driver’s daily request limit is full. Please contact them directly.',
  '出發時間必須在現在之後': 'Pickup time must be in the future.',
  找不到這個特價車: 'Special deal not found.',
  '這個特價車已關閉或過了時間，不能再預約或修改': 'This special deal is closed or expired and can no longer be booked.',
  '這個特價車已接滿，請直接聯絡司機': 'This special deal is fully booked. Please contact the driver directly.',
  這個特價車已被平台下架: 'This special deal has been taken down.',
  請在司機定的時段內選出發時間: 'Please choose a pickup time within the deal’s time window.',
  '人數超過這個特價車的上限，請直接聯絡司機': 'Passenger count exceeds this deal’s limit. Please contact the driver directly.',
  '行李超過這個特價車的上限，請直接聯絡司機': 'Luggage count exceeds this deal’s limit. Please contact the driver directly.',
  這個電話已經預約了同一個時間: 'This phone number already has a booking for this pickup time.',
  '這個電話今天預約的特價車太多了，請直接聯絡司機': 'Too many deal bookings from this phone today. Please contact the driver directly.',
  目前暫停線上預約: 'Online bookings paused',
  '司機暫時關閉了網頁表單，如需預約請直接致電、WhatsApp 或加微信聯絡。':
    'The driver has paused the online form. Please call, WhatsApp, or message on WeChat to book.',
  致電司機: 'Call driver',
  複製微信號: 'Copy WeChat ID',
  '這位司機目前暫停線上預約，請直接聯絡司機': 'This driver has paused online bookings. Please contact them directly.',
  '請選擇 180 天內的日期': 'Please choose a date within 180 days.',
  '你剛才已送出過相同的預約，請查看原本的連結或直接聯絡司機':
    'You already sent a matching request recently. Please check your existing link or contact the driver directly.',
  '這個電話今天送出的預約太多了，請直接聯絡司機': 'Too many booking requests from this phone today. Please contact the driver directly.',
  '短時間內向太多司機送出預約，請稍後再試或直接聯絡司機':
    'Too many booking requests sent to different drivers recently. Please try again later.',
  目前無法向這位司機送出預約: 'Unable to submit a booking request to this driver.',
  '送出異常，請重新確認資料後再試': 'Submission could not be processed. Please review your details and try again.',
  '請輸入有效的上車及目的地（至少兩個字元）': 'Please enter valid pickup and destination locations (at least 2 characters).',
  '這個電話今天報位的次數太多了，請直接聯絡司機': 'Too many carpool requests from this phone today. Please contact the driver directly.',
  '這位司機今天的拼車報位已滿，請直接聯絡司機': 'This driver’s carpool request limit is full today. Please contact them directly.',
  '請求失敗，請稍後再試': 'Request failed. Please try again later.',
  '連線失敗，請檢查網路後再試': 'Network error. Please check your connection and try again.',
};

const PATTERNS: readonly [RegExp, (...groups: string[]) => string][] = [
  [/^已在 MasterDriver 完成 (\d+) 張單$/, (n) => `${n} trips completed on MasterDriver`],
  [/^已完成 (\d+) 張$/, (n) => `${n} Trips`],
  [/^(.+) 為你安排的行程$/, (name) => `Trip Arranged by ${name}`],
  [/^(.+)｜MasterDriver 司機幫$/, (name) => `${name} | MasterDriver`],
  [/^預約 (.+) 的車$/, (name) => `Booking request for ${name}`],
  [/^第 (\d+) 段司機$/, (n) => `Leg ${n} Driver`],
  [/^回程從哪裡上車，不填就是 (.+)$/, (p) => `Return pickup (default: ${p})`],
  [/^回程去哪裡，不填就是 (.+)$/, (p) => `Return drop-off (default: ${p})`],
  [/^回程 (.+)$/, (rest) => `Return: ${rest.replace(/・/g, ' · ')}`],
  [/^航班：(.+)$/, (no) => `Flight: ${no}`],
  [/^付款給 (.+)$/, (name) => `Pay to ${name}`],
  [/^(.+)收款碼$/, (label) => `${label} QR code`],
  [/^看(.+)的名片頁，下次直接約$/, (name) => `View ${name}’s profile to book direct next time`],
  [/^(.+) 已於 (.+) 幫你確認行程。$/, (name, time) => `${name} confirmed this trip for you at ${time} (HK Time).`],
  [/^你已於 (.+) 確認行程。$/, (time) => `You confirmed this trip at ${time} (HK Time).`],
  [/^車費付給 (.+)，平台不經手。付款後請告訴 (.+)。$/, (a) => `Pay ${a} directly (MasterDriver does not handle payments). Let ${a} know once paid.`],
  [/^車費按你和 (.+) 的約定支付，平台不收款。$/, (a) => `Pay as agreed with ${a}. MasterDriver does not collect fares.`],
  [/^包鐘 ([\d.]+)\s*小時（按小時計）$/, (h) => `${h}-hr Private Charter (Hourly)`],
  [/^費用（([\d.]+)\s*小時）$/, (h) => `Fare (${h} hr)`],
  [/^([\d.]+)\s*小時，到 (.+)$/, (h, end) => `${h} hr, until ${end}`],
  [/^([\d.]+)\s*小時$/, (h) => `${h} hr`],
  [/^(HK\$|RMB¥|MOP\$)([\d,.]+)，共 (HK\$|RMB¥|MOP\$)([\d,.]+)$/, (c1, a1, c2, a2) => `${c1}${a1}/hr · Total ${c2}${a2}`],
  [/^包鐘 (.+)（按小時計）$/, (h) => `${h.replace('小時', ' hr').replace('半', '.5')} Private Charter`],
  [/^費用（(.+)）$/, (h) => `Fare (${h.replace('小時', ' hr')})`],
  [/^(.+) 起$/, (when) => `From ${when}`],
  [/^(.+) 至 (.+)$/, (a, b) => `${a} to ${b}`],
  [/^(.+) 往返 (.+)$/, (a, b) => `${a} ⇄ ${b}`],
  [/^(\d+)人｜(\d+)件行李(?:｜(.+))?$/, (p, l, v) => [`${p} pax`, `${l} ${l === '1' ? 'bag' : 'bags'}`, v].filter(Boolean).join(' · ')],
  [/^包車 (.+)$/, (price) => `Private Car ${price}`],
  [/^原價 (.+)$/, (price) => `Reg. ${price}`],
  [/^省 (.+)$/, (amt) => `Save ${amt}`],
  [/^已自動帶入：(.+)$/, (info) => `Saved: ${info}`],
  [/^預約，包車 (.+)$/, (price) => `Book Private Car · ${price}`],
  [/^不填就是 (.+)$/, (place) => `Leave blank for ${place}`],
  [
    /^超出此車座位數（(\d+)座車建議最多 (\d+) 位乘客），送出後司機可協助安排大車或多車報價。$/,
    (seats, max) => `Exceeds this ${seats}-seater capacity (recommended max ${max} pax). You can still submit; the driver can quote a larger or extra car.`,
  ],
];

const CHARTER_EXTRA_EN: Record<string, string> = {
  路橋費: 'Tolls',
  停車費: 'Parking',
  司機膳食: 'Driver meals',
};

function translateOvertime(text: string): string | null {
  if (!/(按每小時計|每 \d+ 分鐘計)/.test(text)) return null;
  let ratePrefix = '';
  let body = text;
  const hourlyMatch = /^每小時 ((?:HK\$|RMB¥|MOP\$)[\d,.]+)，(.+)$/.exec(text);
  if (hourlyMatch) {
    ratePrefix = `${hourlyMatch[1]}/hr, `;
    body = hourlyMatch[2];
  }
  let rule = body;
  rule = rule.replace('按每小時計', 'billed per hour');
  rule = rule.replace(/每 (\d+) 分鐘計/, 'billed per $1 mins');
  rule = rule.replace(/，(\d+) 分鐘內不計/, ' ($1-min grace)');
  return `${ratePrefix}${rule}`;
}

function translateCharterExtras(text: string): string | null {
  const parts = text.split('、');
  if (!parts.length || !parts.every((part) => Object.prototype.hasOwnProperty.call(CHARTER_EXTRA_EN, part))) return null;
  return parts.map((part) => CHARTER_EXTRA_EN[part]).join(', ');
}

function translateProgress(text: string): string | null {
  if (!/(已出發|已到上車點|乘客已上車)/.test(text)) return null;
  return text
    .replace(/已出發/g, 'Departed')
    .replace(/已到上車點/g, 'Arrived at pickup')
    .replace(/乘客已上車/g, 'On board')
    .replace(/・/g, ' · ');
}

export function translateEn(text: string): string {
  if (!text) return text;
  const exact = EXACT[text];
  if (exact !== undefined) return exact;
  const progress = translateProgress(text);
  if (progress) return progress;
  const overtime = translateOvertime(text);
  if (overtime) return overtime;
  const extras = translateCharterExtras(text);
  if (extras) return extras;
  for (const [pattern, formatter] of PATTERNS) {
    const match = pattern.exec(text);
    if (match) return formatter(...match.slice(1));
  }
  return text;
}
