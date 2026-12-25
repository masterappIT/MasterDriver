# 本機開發指南

## 前置需求

- Node.js 24（含 npm 11）
- Docker（本機 PostgreSQL）

## 第一次設定

```bash
npm install
cp .env.example .env
npm run db:up
npm run prisma:migrate
npm run prisma:seed
```

- 本機資料庫在 `localhost:5434`（Master Travel 用 5433，兩者分開）。
- `prisma:seed` 建立功能目錄、方案（個人、團隊、公司）與「上線全站免費期」，可重複執行。
- npm 11 預設不執行套件安裝腳本；本專案只在根目錄 `package.json` 的 `allowScripts` 放行 Prisma 與 esbuild。新增需要安裝腳本的套件時，先確認用途再以 `npm approve-scripts <套件>` 放行。

## 啟動 API

```bash
npm run dev:api
```

API 在 `http://localhost:3020/api`，健康檢查為 `GET /api/health`（部署用的 `/api/health/live` 只看程序、`/api/health/ready` 看資料庫，見 `docs/PRODUCTION-DEPLOYMENT.md`）。

## 本機登入

正式環境內地號碼（`+86`）走 Spug 推送助手，國際號碼（`+852`／`+853`）走 253 雲通訊（尚未開通）。本機有兩種方式取得驗證碼：

1. **開發模式登入**（建議）：`npm run dev-login -- --on` 開啟後，所有號碼都用指定碼登入（預設 `000000`，可用 `--code=123456` 更換）。狀態只顯示開關，不顯示驗證碼。規則見 `.github/instructions/phone-login-development-mode.instructions.md`。
2. **簡訊碼印在日誌**：`.env` 的 `DEV_LOG_OTP=true` 時，未開啟開發模式的簡訊碼會印在 API 日誌。正式環境（`NODE_ENV=production`）一律無效。

## 司機與乘客網頁

```bash
npm run dev:api
npm run dev:web
```

- 網頁在 `http://localhost:5180`（與 `.env` 的 `PUBLIC_BASE_URL` 一致，派單連結和乘客確認連結會打開這裡）。
- 頁面：`/` 平台首頁（未登入時顯示；登入後轉到 `/app`）、`/legal/terms` 與 `/legal/privacy`（後台「一般設定」的條款內容）、`/p/:code` 名片頁（公開，可預約）、`/b/:code` 乘客的預約連結、`/app/profile-page` 編輯名片頁、`/app/bookings` 與 `/app/bookings/:id` 司機的預約、`/o/:code` 搶單頁、`/c/:confirmCode` 乘客確認頁（不用登入、不放廣告、不顯示出單價）、`/login`、`/app` 首頁、`/app/flights` 港澳機場航班全表（香港 HKG 及澳門 MFM 今日實時）、`/app/pool` 接單池（要先有司機資料）、`/app/new` 發單、`/app/orders` 我的單、`/app/orders/:id` 單詳情與分享文字、`/app/me` 我的。
- 發單頁最上方的「一句話發單」用 `shared/src/quick-order.ts` 解析（時間、起終點、座位、人數、行李、價格、備註；繁簡皆可），只負責填入下方表格，不會直接發出。測試案例取自實際的微信群訊息。
- 平台首頁與名片頁的標題、描述與分享圖套用後台「SEO」設定。nginx 依 User-Agent 分流：聊天軟體的連結預覽爬蟲送到 `/api/public/link-preview`，搜尋引擎爬蟲（Googlebot、Baiduspider、bingbot 等）送到 `/api/public/search-page` 直接輸出含內容與 index／noindex 規則的 HTML，後台開放收錄時並提供 `/sitemap.xml`（見 `docs/DECISIONS.md` 2026-10-22）；搶單頁（`/o/`）、乘客確認頁（`/c/`）、拼車（`/r/`、`/s/`）、特價車（`/d/`）、司機端與後台固定 `noindex`。
- Logo 在後台「一般設定」上傳，存在資料庫（`SiteLogo`），由 `BrandMark` 元件顯示在首頁、登入頁、搶單頁；網址帶版本，換了 Logo 會立即更新。
- 介面文字只寫繁體；簡體由沿用 Master Travel 的 OpenCC 對照表轉出，只有選用簡體時才下載。+86 帳號預設簡體，可在「我的」切換。
- 只用系統字型、不依賴 Google 服務；在微信內不顯示「分享到 WhatsApp」（微信會攔截跳轉），改用複製。
- 搶單頁在單仍是「待搶」時每 5 秒更新一次狀態，讓各群打開同一條連結都能看到「已被接走」。
- 接駁單（2026-10-15 起）：出單頁選「接駁」時送 `transfer: { place, pickupAt, driverPrice, selfDriveLeg }`（API 仍接受 `requiredPlates`，出單頁不再送），同一筆交易建立兩段：第 1 段起點 → 接駁位置（頂層的時間、出單價、車牌、乘客價都在這段），第 2 段接駁位置 → 終點。兩段的 `journeyId` 指向第 1 段，`legIndex` 為 1、2。群文字只有一條，連結是第 1 段的 `code`；`GET /api/o/:code` 的 `journey.legs` 帶各段的 `code`、狀態、出單價、車牌、`mine`（目前使用者接的那段）與 `selfDrive`，前端各段的「搶第 N 段」用該段的 `code` 搶。搶單與取消都先鎖第 1 段的資料列：同一人不能接兩段（`ONE_LEG_PER_DRIVER`），取消任一段即取消整張單、服務費退一次。乘客只用第 1 段的確認連結，回應有 `transfer: true`，`legs` 只含段號、狀態與司機，不含地點。第 2 段不能改乘客價（`TRIP_PRICE_ON_FIRST_LEG`）。

## 平台後台

```bash
npm run admin -- --create --username=vincent --name="Vincent" --role=SUPER_ADMIN
npm run dev:api
npm run dev:admin
```

- 第一個超級管理員用指令建立，畫面只顯示一次一次性密碼，登入後請到「修改密碼」更換。之後的帳號在「後台帳號」頁建立。
- 後台在 `http://localhost:5181`，開發時把 `/api` 轉到本機 API。
- 角色：超級管理員（全部）、營運（客服、收費控制、充值、贈送、廣告、SEO、一般設定，可看開發模式登入但不能改）、銷售（只能查看，看不到乘客資料；可以更新潛在客戶的跟進狀態）。
- 「防濫用設定」頁（`LimitSetting`）：簡訊驗證碼、名片頁預約與特價車預約的上限在這裡改，後端每次檢查時讀取（`backend/src/common/limits.ts`），所以改了立即生效。
- 頁面：總覽、用戶、訂單、潛在客戶、教學連結、防濫用設定、收費控制、平台服務費、廣告欄位、SEO、一般設定、登入配置、付款通道、後台帳號、操作紀錄、修改密碼。
- 付款通道（Stripe、AlipayHK）與簡訊通道（253 國內、國際）沿用 Master Travel 的服務商；只有超級管理員可以修改、檢查、發送測試簡訊。
- 簡訊通道的兩個號碼區（國內 +86、國際 +852／+853）各有自己的 253 雲通訊帳號，在後台「簡訊登入」分頁設定；要改由 Spug 推送助手發送的號碼區，在「Spug 推送助手」分頁勾選（存成該號碼區 `SmsChannel.provider`，`backend/src/channels/spug.ts`，2026-10-14）。Spug 走 `/sms/<範本編碼>` 短信驗證碼接口，用它自己的簽名與官方範本，只傳手機號、驗證碼與有效分鐘數；範本編碼加密儲存，`SpugSetting.appName` 已不使用。Spug 的實際發送與港澳號碼尚未用真實帳號實測。
- 密鑰（Stripe 金鑰、AlipayHK RSA 金鑰、253 密碼）以 AES-256-GCM 加密後存入資料庫，API 永遠不回傳；加密金鑰是 `.env` 的 `DATA_ENCRYPTION_KEY`（本機未設定時使用開發用預設值；正式環境必須由 Secret Manager 提供，更換後已儲存的密鑰會無法讀取）。
- 驗證碼簡訊：+86 走國內帳號，+852／+853 走國際帳號；對應的通道未啟用時，本機（`DEV_LOG_OTP=true`）把驗證碼印在日誌，正式環境則回傳 `SMS_NOT_CONFIGURED`。發送紀錄不保存含驗證碼的簡訊內容。
- 安全：後台帳號與司機帳號分開；登入 cookie 只在 `/api/admin` 下有效（httpOnly、SameSite=Strict）；每個後台請求必須帶 `x-md-admin: 1`；同一帳號 15 分鐘內失敗 5 次即暫停登入；所有修改與查看乘客資料都寫入操作紀錄。

## 名片頁與預約

- 一人一個名片頁（`ProfilePage`），第一次打開「我的名片頁」時建立，預設不公開；公開前要先有司機資料。姓名、車型、座位、車色取自司機資料，完成單數是 `claimedById` 為本人且已完成的單數，不能自填。
- 車輛照片最多 3 張，和客服檔案用同一個媒體儲存，鍵值為 `profile/<名片頁>/<照片>.<副檔名>`；公開的名片頁照片由 `GET /api/public/profiles/:code/photos/:id` 提供，未公開時只有本人讀得到。
- 預約（`BookingRequest`）：乘客不用登入，送出後拿到 `/b/<16 位代碼>`，這條連結就是乘客的憑證。狀態為 待回覆 → 已報價 → 乘客同意 → 已成單，或 已婉拒／乘客取消。雙方同時操作時由資料庫的狀態條件決定誰成立。乘客要留區號加電話（與出單相同的格式），微信號選填（`passengerWechat`）；2026-10-14 之前的預約可能只有文字，司機在預約詳情補上電話後成單。乘客同意後不能再改報價。
- 成單：預約詳情按「成單」打開 `/app/new?booking=<預約 id>`，帶入行程、乘客資料與報價（作為乘客價並顯示給乘客）。發單時送出 `bookingId`，後端在同一個交易裡把預約標為已成單並連到該單；預約不是自己的或已結束時，整張單不會建立。成單後乘客的預約連結會帶他到該單的確認頁 `/c/…`。
- 司機端的未讀：新預約，以及乘客同意或取消，都會讓該預約變成未讀；司機打開或回覆後清除。沒有推播或簡訊。
- 上限在後台「防濫用設定」：同一 IP 每天預約數、每個名片頁每天預約數。
- 名片頁網址可帶 `?from=<來源>`（英數字、底線、連字號，30 字以內），預約會記下來源，供司機自己看哪個平台帶來預約。

## 拼車

決定與規則見 `docs/DECISIONS.md` 2026-10-20「採用拼車」。

- 資料表：`Carpool`（一趟拼車；成單後 `orderId` 指向那張單）、`CarpoolSeat`（一組乘客的報位與行程進度）；`Notification` 多了 `carpoolId`。程式在 `backend/src/carpools/`、`shared/src/carpool.ts`、`web/src/carpool.ts` 與 `web/src/pages/Carpool*.vue`。
- 報位、確認、婉拒、取消與成單都先鎖住該趟拼車那一列（`SELECT … FOR UPDATE`），兩組同時搶最後的座位只有一組成功；後台刪除用戶時也先鎖住他還沒成單的拼車。
- 司機確認的報位在 `expiresAt` 前佔位（`CARPOOL_PENDING_HOURS`，或到報位截止）；過期與「報位已截止」通知都在讀取時補寫，不靠排程。
- 乘客的 `/s/{code}` 就是乘客的憑證；車輛照片與收款碼經 `/api/s/:code/...` 提供，只在報位確認後。

| 頁面 | 用途 |
|---|---|
| `/app/carpools` | 我開的拼車 |
| `/app/carpools/new` | 開拼車 |
| `/app/carpools/:id` | 管理一趟拼車：乘客版文字、報位、修改、停止報位、成單、取消 |
| `/r/:code` | 給乘客的拼車連結：行程、剩幾位、報位 |
| `/s/:code` | 乘客自己的報位連結：狀態、司機、行程進度、收款方式、取消 |

| 方法與路徑 | 登入 | 用途 |
|---|---|---|
| `POST /api/carpools` | 要 | 開拼車（要先有司機資料與座位數） |
| `GET /api/carpools` | 要 | 我開的拼車 |
| `GET /api/carpools/unread` | 要 | 等待確認的新報位數 |
| `GET /api/carpools/:id` | 要 | 一趟拼車與它的報位；打開即標為已讀 |
| `PATCH /api/carpools/:id` | 要 | 修改（成單前）；改時間或價錢要乘客重新接受；改截止時間可重新開放 |
| `POST /api/carpools/:id/close` | 要 | 停止報位 |
| `POST /api/carpools/:id/cancel` | 要 | 取消整趟（成單前；成單後取消那張單） |
| `POST /api/carpools/:id/start` | 要 | 成單：`{ mode: 'SELF' }` 自己開，`{ mode: 'DISPATCH', driverPrice, vehicleType, inPool }` 派出去 |
| `POST /api/carpools/:id/seats/:seatId/confirm\|decline\|remove` | 要 | 確認、婉拒、取消某個報位 |
| `POST /api/orders/:id/carpool-seats/:seatId/progress` | 要 | 接單司機回報某組 `ARRIVED`、`PICKED_UP`、`NO_SHOW`、`DROPPED_OFF` |
| `PATCH /api/orders/:id/carpool-seats/:seatId/payment` | 要 | 出單者標記某組已收款 |
| `GET /api/public/carpools/:code` | — | 拼車連結 |
| `POST /api/public/carpools/:code/seats` | — | 報位 |
| `GET /api/public/carpool-seats/:code` | — | 乘客自己的報位 |
| `POST /api/public/carpool-seats/:code/cancel\|reconfirm` | — | 取消報位、接受新的安排 |
| `GET /api/s/:code/driver-photos/:id`、`GET /api/s/:code/payment-methods/:id/qr` | — | 乘客連結上的車輛照片與收款碼 |
| `GET /api/public/carpools/:code/photos/:id` | — | 拼車連結上開拼車司機的車輛照片 |

## 特價車

決定與規則見 `docs/DECISIONS.md` 2026-10-21「特價車」與 2026-10-22「特價車像商品一樣接多組客人」。

- 資料表：`Deal`（一個特價車：狀態 `OPEN`／`CLOSED`／`CANCELLED`、選填 `maxBookings`）；乘客的預約就是 `BookingRequest`，多了 `dealId`，`quoteMinor` 是預約當時的特價；預約放在司機的名片頁底下（沒有名片頁就建一個未公開的），所以司機在「等我報價」回覆、用原本的「這單我自己做／派給其他司機」成單，每組各成一張單。`Notification` 多了 `DEAL_BOOKING_NEW`、`DEAL_BOOKING_ACCEPTED`。程式在 `backend/src/deals/`、`shared/src/deal.ts`、`web/src/deal.ts`、`web/src/pages/Deal*.vue` 與分享圖 `web/src/components/DealCardSheet.vue`。
- 預約上限（2026-10-22）：`LimitSetting` 的 `dealBookingPerPhonePerDay`、`dealBookingPerIpPerDay`、`dealBookingPerDriverPerDay`，只算特價車的預約；名片頁的 `bookingPerIpPerDay`、`bookingPerPagePerDay` 只算 `dealId` 為空的詢價。
- 出單額度（2026-10-22）：特價車預約以「這單我自己做」成單時，`OrdersService.create` 不扣額度與服務費；`reopen`（交給別的司機）時才扣。
- 時間相近（2026-10-22，`DEAL_CLASH_HOURS` = 2）：`GET /api/deals/:id` 每組預約多 `clash`；`GET /api/me/bookings/:id` 多 `nearby`（司機自己的行程與其他等待中的特價車預約）。`GET /api/me/bookings` 只列名片頁詢價，`GET /api/me/bookings/unread` 回 `{ count, deals }`：`count` 是未打開的名片頁詢價，`deals` 是全部還沒成單或婉拒的特價車預約。
- 「已接滿」「已過期」不寫入資料庫：開放中而等待確認、已訂到、已成單的預約數到了 `maxBookings` 就顯示已接滿；最後可出發時間（時段結束或出發時間）已過就顯示已過期。
- 預約時先鎖住特價車那一列（`SELECT … FOR UPDATE`，`deals/deal-hold.ts`），兩組同時搶最後一個名額只有一組成功。平台下架也在同一個鎖下婉拒還在等的預約。

| 頁面 | 用途 |
|---|---|
| `/app/deals` | 我的特價車 |
| `/app/deals/new`、`/app/deals/:id/edit` | 發特價車、修改 |
| `/app/deals/:id` | 管理一個特價車：乘客版文字、分享圖、等你處理的預約、已成單、修改、關閉 |
| `/d/:code` | 給乘客的特價車連結：行程、每組的包車特價、預約；預約後到 `/b/:code` |

| 方法與路徑 | 登入 | 用途 |
|---|---|---|
| `POST /api/deals` | 要 | 發特價車（要先有司機資料） |
| `GET /api/deals` | 要 | 我的特價車 |
| `GET /api/deals/:id` | 要 | 一個特價車與它的預約 |
| `PATCH /api/deals/:id` | 要 | 修改（開放中；已送出的預約不變；最多接幾組不能少於已佔的名額） |
| `POST /api/deals/:id/close` | 要 | 關閉，不再接新的預約 |
| `DELETE /api/deals/:id` | 要 | 刪除（標記 `deletedAt`，列表與連結不再出現；等待中的預約婉拒，已成單的不受影響） |
| `GET /api/public/deals/:code` | — | 特價車連結 |
| `POST /api/public/deals/:code/bookings` | — | 預約 |
| `GET /api/public/deals/:code/photos/:id` | — | 特價車連結上司機的車輛照片 |
| `GET /api/admin/users/:id/deals`、`POST /api/admin/users/:id/deals/:dealId/cancel` | 後台 | 用戶的特價車、下架（要原因） |

## 客服

**2026-11-18 起，用戶端的客服對話改由 MasterBox Chat Box 處理；2026-11-20 起客服全部用 MasterBox**（見 `docs/DECISIONS.md` 這兩天的列）：

- 畫面（2026-11-28 起，原本是嵌入模式）：MasterBox 網站小視窗自己的對話，沒有我們的按鈕（`data-button="none"`）。「客服」頁（`/support`，`web/src/pages/SupportChatPage.vue`）打開時呼叫 `open()`：手機上對話蓋滿畫面，用 MasterBox 的標題列和關閉鍵；按關閉（`close` 事件）時客服頁照「返回」的規則回上一頁（`PageBack` 的 `back`）；用手機返回手勢或連結離開客服頁時呼叫 `close()`。電腦上對話在右下角，背後是有「返回」的客服頁。頁面上沒有 `#support-chat` 區塊：MasterBox 那邊我們入口連結的設定仍是「頁面區塊」，只有頁面上有這個區塊才會放進去。所有「聯絡客服」「檢舉」連結照舊連到 `/support`。
- 何時載入：登入的司機一登入就帶憑證載入（`data-token`，對話直接以司機身分建立）；小視窗在司機有對話時（留過言，或同事、API 開了對話給他）先隱藏載入，紅點才有數字。訪客進「客服」頁才載入。登出時 `setToken(null)`。語言在載入時決定，切換繁簡要重新整理才會換。
- 客服紅點（底部導航、首頁、「我的」）用小視窗的 `unread` 事件，不再讀 `GET /api/support/unread`。
- 憑證：`GET /api/support/masterbox-credential`（要登入）回傳後端用 `MASTERBOX_APP_ID`、`MASTERBOX_SIGNING_SECRET` 簽的憑證（HS256，`kid` 為 App ID，`sub` 為用戶編號（2026-11-28 前是用戶 id），帶司機資料的姓名，1 小時到期），只在本機計算。沒有設定時回 `{ "token": null }`（不是錯誤，前端不重試），司機以匿名訪客身分聊天。
- 司機同步（`backend/src/masterbox/masterbox-customers.ts`）：設了 `MASTERBOX_API_KEY` 時，登入、登入的司機每次打開 App（前端拿客服憑證 `GET /api/support/masterbox-credential` 時；之前送失敗或被小視窗建成只有名字的客戶，這時補回）、司機存資料、後台改司機資料、名片頁公開／取消公開／被下架後，在背景 `PUT https://api.masterbox.masterappinc.com/api/v1/customers/{用戶編號}`（2026-11-28 起是 6 位的 `User.code`，MasterBox 顯示成客戶編號；之前是長的用戶 id）：姓名、登入手機、類型「司機」、語言，自訂欄位 `hk_plate`、`macau_plate`、`mainland_plate`、`vehicle_type`、`plate_type`（車牌類型，送單牌、兩地牌或三地牌，2026-11-28 加）、`hk_macau_phone`、`mainland_phone`、`card_url`（名片連結：`PUBLIC_BASE_URL` 加 `/p/<名片頁代碼>`，只在名片頁已公開且沒被下架時送，否則送 null 拿掉；2026-11-20 取代原本的 `admin_url` 後台資料）。這 8 個鍵要先在 MasterBox「API 與 Webhook」→ 客戶欄位定義，否則 MasterBox 會拒收。失敗只記在日誌。遇到 429 照 `Retry-After` 再送一次。後台刪除用戶時 `DELETE /customers/{id}`（金鑰的代表同事要是 MasterBox 管理員），失敗時後台提示到 MasterBox 刪。
- 補齊現有司機：`npm run masterbox -- --sync-all`（每分鐘最多 200 位，可重跑）；伺服器上 `docker exec masterdriver-api-<槽> node dist/cli/masterbox.js --sync-all`。
- 把用長 id 建的舊客戶搬到用戶編號：`npm run masterbox -- --rekey`（伺服器上把 `--sync-all` 換成 `--rekey`）。每位司機先用用戶編號送一次，成功後才刪長 id 那筆，連同對話和檔案，不能復原；每分鐘最多 100 位，可重跑。Webhook 收到的 `customer_id` 先當用戶編號找，找不到再當長 id。
- 回覆通知（`backend/src/masterbox/masterbox-webhook*.ts`）：`POST /api/support/masterbox-webhook`，正式環境網址 `https://masterdriverapp.masterappinc.com/api/support/masterbox-webhook`，在 MasterBox 只選 `message.created`、`message.read`、只收這把金鑰。用 `MASTERBOX_WEBHOOK_SECRET`（`whsec_`）對原始內容驗簽章（格式同 Stripe，`main.ts` 開了 `rawBody`），5 分鐘以外的拒收；沒設時回 404。同事、API 或系統傳給司機的訊息發「客服回覆了你」（`SUPPORT_REPLY`，一段對話一行，照通知設定），`message.read` 把它標成已讀；司機在訊息之後已讀過的不再發，重送的事件不重複。
- 正式環境的四個 MasterBox 值放在伺服器的 `/srv/apps/masterdriver/app.env`。
- 以下是原本自建客服的後端說明。2026-12-12 已移除用戶端未使用的舊客服死碼（`web/src/pages/SupportPage.vue`、`web/src/support.ts`）以及後台的舊客服頁、未讀輪詢、用戶詳情與訂單詳情的「用客服聯絡」按鈕和防濫用設定的舊客服欄位；資料庫舊紀錄與後端每日過期媒體清理暫保留不動。

- 司機端 `/support`（登入與否都能用）；後台 `/support`。兩邊都每 5 秒讀取新訊息，頁面在背景時暫停。
- 登入的用戶一人一個對話。訪客第一次送出訊息時才建立對話，後端發一個隨機憑證（只存雜湊），瀏覽器放在 `localStorage` 的 `md-support-guest`，之後每個請求帶 `x-md-support-guest`。
- 每則訊息帶 `clientMessageId`，同一個 id 重送不會重複發出，所以傳送失敗可以直接重試。
- 圖片與影片：請求內容就是檔案本身（不是表單、不是 base64）。類型由檔案開頭的位元組判斷，不相信 `Content-Type`；圖片上限 5 MB、影片上限 25 MB（Cloud Run 單一請求上限 32 MiB）。司機端送出前會先把大圖縮到 1920 px 並轉成 JPEG。
- 儲存：資料庫只存紀錄（`SupportMedia`），檔案放私有儲存空間，鍵值為 `support/<對話>/<檔案>.<副檔名>`。本機放 `.data/support-media/`（已列入 `.gitignore`，可用 `SUPPORT_MEDIA_DIR` 更改）；正式環境在 Cloud Run 上放 `SUPPORT_MEDIA_BUCKET` 指定的私有 Cloud Storage bucket，以 Cloud Run 服務帳戶的身分存取（需要 `roles/storage.objectAdmin`），不需要金鑰檔；在伺服器上（`deploy/hostkvm/`）放 `SUPPORT_MEDIA_DIR` 指定的目錄，每日備份。兩者都設定時用 bucket。正式環境兩者都沒有設定時只收文字，上傳回 `SUPPORT_MEDIA_UNAVAILABLE`。
- 讀取：`<img>`、`<video>` 不直接指向檔案；頁面帶登入資訊向 API 取回後才顯示，所以沒有可以外流的網址。影片按了才下載。
- 清理：檔案保留 180 天。`npm run support-media -- --purge` 刪除過期檔案並把紀錄標為已過期，正式環境請排程每天執行一次；bucket 另外設定 200 天的生命週期規則作為保險。
- 刪除對話（2026-10-15）：只限超級管理員，後台客服頁的「刪除對話」，`DELETE /api/admin/support/conversations/:id`。先刪儲存空間的圖片影片（失敗就整個不刪，可重試），再在同一個交易刪對話（訊息、檔案紀錄隨之刪除）和該用戶的「客服回覆」通知；用戶的客服頁變空，再傳訊息就是新對話；訪客原本的憑證失效。操作紀錄 `support.delete` 只記用戶 id、是否訪客、訊息數，不記內容。
- 上線前要做：建立 bucket（不公開、統一 bucket 層級存取）、授權服務帳戶、設定 `SUPPORT_MEDIA_BUCKET`、排程清理。Cloud Storage 的讀寫只有以假的回應做過單元測試，尚未對真正的 bucket 驗證。

## 平台服務費與點數（後台完成前用指令）

```bash
npm run billing -- --status
npm run billing -- --fee-on --fee=5
npm run billing -- --fee-off
npm run billing -- --top-up --phone=+852:91234567 --amount=100 --note="轉數快 #123"
```

服務費預設關閉。開啟後只向派單者收，發單時扣、取消退回；團隊、公司方案與上線全站免費期免收（本機 seed 已建立上線免費期，所以本機開啟後仍會顯示免收）。

## API 一覽

| 方法與路徑 | 登入 | 用途 |
|---|---|---|
| `POST /api/auth/otp/request` | — | 申請驗證碼 |
| `GET /api/auth/otp/areas` | — | 每個國碼現在能否收驗證碼（依簡訊設定；開發模式開啟時全部可以），登入表單據此提示 |
| `POST /api/auth/otp/verify` | — | 驗證並登入；回傳 token，同時設定 cookie |
| `POST /api/auth/logout` | 要 | 登出 |
| `GET /api/me` | 要 | 目前用戶與司機資料 |
| `GET/PUT /api/me/profile` | 要 | 司機資料（第一次搶單前要填）。`vehicleOwnership`（`HK`、`MACAU`、`MAINLAND`）與 `plateType`（`SINGLE`、`DUAL`、`TRIPLE`）決定要填哪些車牌和格式，規則在 `shared/src/vehicle-plate.ts`；車牌存成固定格式（澳門 `AA-00-00`，內地 `粵Z·…港`、`粵Z·…澳` 或 `粵A·…`），該類型沒有的車牌不保存；`vehicleType` 是自由文字，必填 |
| `POST /api/orders` | 要 | 發單；回傳連結與可直接貼上的分享文字。`transfer`：接駁單的第 2 段與接駁位置（見上方「接駁單」，一次建立兩段，`transfer.selfDriveLeg` 為出單者自己做的那段）；`requiredPlates`：需要的車牌（只標明，接駁單時為第 1 段的）；`selfDrive: true`：直達單這單我自己做（直接算自己接，要先有司機資料；不能和 `transfer` 同用）；`inPool`：同時放到接單池（不傳時用「我的」的預設值；`selfDrive` 的單一律不進池） |
| `GET /api/orders?role=dispatched\|claimed` | 要 | 我的派單／我的接單 |
| `GET /api/orders/pool?date=YYYY-MM-DD&q=地點` | 要 | 接單池：發單者勾選放進來、待搶且未到出發時間的單，不含自己發的；與搶單頁相同的資訊，不含乘客資料；最多 50 張。沒有司機資料時回 `PROFILE_REQUIRED` |
| `GET /api/orders/:id` | 要 | 單的詳情（發單者或接單司機） |
| `PATCH /api/orders/:id/pool` | 要 | 把單放進或取出接單池（發單者；只限待搶的單） |
| `GET /api/orders/passengers` | 要 | 客人通訊錄：自己出過的單的乘客，一個電話一列（稱呼、搭過幾次、最近一次的時間與路線）；只讀自己出的單 |
| `PATCH /api/orders/:id/trip-group`、`GET /api/orders/:id/trip-group/qr` | 要 | 行程群（出單者設定）：`platform` 為 `WHATSAPP`（加 `inviteUrl`）、`WECHAT`（加 `qrImage`）或 `null`（移除）；二維碼圖片給出單者與可看乘客電話的接單司機 |
| `PATCH /api/orders/:id/settlement` | 要 | 已結清（出單者）：`settled` 把和接單司機的帳標記為已結清或改回未結清；只限已完成、由別的司機接的單；接駁各段各自標記；接單司機在單的資料看到 `settledAt` |
| `PATCH /api/orders/:id/payment` | 要 | 收款（出單者）：`showPaymentMethods` 乘客確認頁是否顯示收款方式，`paid` 標記已收款或改回未收款；接駁行程整個一起改；已取消的單不行 |
| `GET/POST /api/me/payment-methods`、`PATCH/DELETE /api/me/payment-methods/:id`、`GET /api/me/payment-methods/:id/qr` | 要 | 自己的收款方式（最多 5 個；文字帳號或收款碼圖片，至少一樣）與自己的收款碼圖片 |
| `PATCH /api/orders/:id/prices` | 要 | 改出單價、乘客價、是否讓乘客看到乘客價（發單者；出單價在有人接單後鎖定） |
| `POST /api/orders/:id/cancel` | 要 | 取消（發單者） |
| `POST /api/orders/:id/reopen` | 要 | 改派：收回並重新開放搶單（發單者） |
| `POST /api/orders/:id/complete` | 要 | 完成（發單者或接單司機） |
| `GET /api/o/:code` | 可選 | 搶單頁；只有發單者和接單司機看得到乘客資料 |
| `POST /api/o/:code/claim` | 要 | 搶單，先到先得；回傳 `WON` 或 `LOST` |
| `GET/PUT /api/me/preferences` | 要 | 發單預設：接單司機何時看到乘客電話（`contactRevealMinutes`，null 為搶到即顯示）、新發的單是否預設放到接單池（`poolByDefault`）；`PUT` 可以只傳其中一項 |
| `PATCH /api/orders/:id/contact-reveal` | 要 | 逐張調整乘客電話顯示時間（發單者） |
| `PATCH /api/orders/:id/passenger` | 要 | 修改進行中訂單的乘客稱呼與電話（發單者；往返、接駁兩段同步更新；已接單司機可看到變更內容時發 `ORDER_CHANGED` 請司機確認） |
| `GET/POST /api/me/group-invites`、`PATCH/DELETE /api/me/group-invites/:id` | 要 | 我的派單群（微信群二維碼、個人微信二維碼、WhatsApp 連結；最多 5 個） |
| `GET /api/public/group-invites/:id/qr` | — | 二維碼圖片（微信群二維碼過期後不再提供） |
| `GET /api/me/credits` | 要 | 點數餘額、最近紀錄、目前每單服務費（是否免收） |
| `GET /api/me/upgrade` | 要 | 「我的」頁的 Master Travel 升級入口：後台填了升級連結，且近 30 天出單超過 30 張（接駁行程算一張，取消的不算）才回傳 `upgradeUrl`，否則為 null |
| `POST /api/support/guest` | — | 訪客開始對話，回傳只顯示一次的憑證（同一 IP 每天最多 5 個） |
| `GET /api/support/thread?after=\|before=` | 可選 | 客服對話的訊息（登入用戶，或帶 `x-md-support-guest` 的訪客）；`after` 只取新訊息 |
| `GET /api/support/unread` | 可選 | 客服未讀回覆數 |
| `POST /api/support/messages` | 可選 | 傳文字（`text`、`clientMessageId`） |
| `POST /api/support/media?clientMessageId=` | 可選 | 傳圖片或影片，請求內容是檔案本身；訪客不能傳影片 |
| `GET /api/support/media/:id` | 可選 | 讀取自己對話裡的圖片或影片 |
| `GET/PUT /api/me/profile-page` | 要 | 我的名片頁（內容、是否公開） |
| `POST /api/me/profile-page/photos`、`DELETE /api/me/profile-page/photos/:id` | 要 | 車輛照片；上傳時請求內容是圖片本身 |
| `GET /api/me/bookings`、`/unread`、`/:id` | 要 | 名片頁收到的預約、未讀數、單筆（打開即已讀） |
| `POST /api/me/bookings/:id/quote`、`/decline` | 要 | 回覆報價（可重複修改）、婉拒 |
| `GET /api/public/profiles/:code` | 可選 | 名片頁；未公開時只有本人看得到 |
| `POST /api/public/profiles/:code/bookings` | — | 乘客送出預約，回傳預約連結 |
| `GET /api/public/bookings/:code`、`POST …/accept`、`…/cancel` | — | 乘客的預約連結：狀態與報價、同意報價、取消 |
| `GET /api/c/:confirmCode` | — | 乘客確認頁（不含出單價；乘客價只在發單者選擇顯示時出現）；接駁單有 `transfer: true`，`legs` 列出未取消的兩段的段號、狀態與司機，不含接駁位置；出單者選擇顯示收款方式時另有 `payment`（收款人、金額、是否已收款、收款方式） |
| `GET /api/c/:confirmCode/trip-group/qr`、`GET /api/c/:confirmCode/driver-photos/:id` | — | 乘客看的行程群二維碼（未取消、未過期）與接送司機的車輛照片（只限現在接這張單或其接駁段的司機） |
| `GET /api/c/:confirmCode/payment-methods/:id/qr` | — | 乘客看的收款碼圖片：只限該單顯示收款方式、未取消，且收款方式屬於出單者 |
| `POST /api/c/:confirmCode/confirm` | — | 乘客按確認；接駁行程一次確認全部未取消的段 |
| `GET /api/flights` | 要 | 統一港澳即時航班查詢（當日並行合併 HKG＋MFM，單邊上游異常時自動降級並回傳 `unavailableAirports`；非當日僅查 HKG 不報錯；`lastUpdatedAt` 跨時區按時間戳取最新；支援 `date`、`direction=all\|arrival\|departure`、`q`、`lang`、`limit`） |
| `GET /api/flights/hkg` | 要 | 香港國際機場（HKG）即時航班查詢（保留相容舊版 App；參數同上；支援繁簡城市名、共享航班與去前導零精準比對、按有效時間排跨午夜航班；90 秒快取加 30 分鐘上游異常過期快取降級 `stale: true`） |
| `GET /api/flights/mfm` | 要 | 澳門國際機場（MFM）今日實時航班查詢（來源：澳門民航局 AACM `data.gov.mo` 開放數據，選填 `MACAU_FLIGHT_APPCODE` 覆寫公開金鑰；只限當日，非當日回 `400 FLIGHT_DATE_OUT_OF_RANGE`；2 分鐘快取加 30 分鐘過期快取降級 `stale: true`） |

### 公開資料（司機端與公開頁面用，不用登入）

| 方法與路徑 | 用途 |
|---|---|
| `GET /api/public/settings` | Logo 網址（有上傳時）、升級連結、客服聯絡、公告（只在開啟時） |
| `GET /api/public/logo` | 後台上傳的 Logo 圖片 |
| `GET /api/public/terms`、`/api/public/privacy` | 服務條款、私隱政策 |
| `GET /api/public/seo/HOME`、`/PROFILE` | 頁面標題、描述、分享圖、robots、網站驗證碼、百度統計 ID |
| `GET /api/public/robots.txt` | 未開放收錄時封鎖全站；開放後仍封鎖搶單頁、乘客頁、拼車連結與乘客報位連結、司機端、後台與 API；連結預覽爬蟲（`LINK_PREVIEW_ROBOTS`，例如 facebookexternalhit）一律放行（2026-10-22） |
| `GET /api/public/search-page?path=` | 給搜尋引擎的首頁、使用教學（`/guide`，後台開放收錄時 index，寫入那一篇的用處與所有教學的清單）與名片頁（nginx 只把搜尋引擎爬蟲送來，2026-10-22）：內容寫在原始碼裡；後台開放收錄時首頁 index，名片頁另需公開、未下架、司機打開「讓搜尋引擎找到我」；其他路徑一律 noindex |
| `GET /api/public/sitemap.xml` | sitemap（nginx 的 `/sitemap.xml`）：首頁、使用教學與司機選擇被找到的名片頁；未開放收錄、未開 sitemap 或沒填正式網域時 404 |
| `GET /api/public/ads?position=CLAIM_PAGE\|HOME\|MY_ORDERS` | 正在顯示的廣告（每位置最多 3 則） |
| `POST /api/public/ads/impressions` | 記錄曝光（每次最多 10 則） |
| `GET /api/public/ads/:id/click` | 記錄點擊並轉到後台設定的連結 |

登入後的 token 可放在 `Authorization: Bearer <token>`，或使用驗證時設定的 `md_session` cookie。

錯誤回應的 `code` 是固定的英文代碼（例如 `QUOTA_EXCEEDED`、`PROFILE_REQUIRED`），前端依代碼顯示文字。

## 驗證

| 指令 | 內容 |
|---|---|
| `npm run verify:api` | 共用規則測試、建置、後端單元測試、Prisma schema 檢查 |
| `npm run verify:admin` | 後台型別檢查與建置 |
| `npm run verify:web` | 網頁測試（繁簡轉換、離線行程快取與跨源輔助）、型別檢查與建置 |
| `npm run build:web:app` | 建置 App 專用前端靜態包（輸出至 `web/dist-app/`，與網頁容器 `web/dist/` 隔離） |
| `npm run sync:app` | 建置 `web/dist-app/` 並同步靜態資源與 Capacitor 插件至 `app/ios` 與 `app/android` |
| `npm run test:api:db` | 資料庫整合測試：搶單並發、額度、狀態變化、接駁單（一次建立兩段、服務費與額度只算一次、同一人不能接兩段、取消整張單只退一次、乘客只看到一個價格且看不到接駁位置、接單池與列表一筆）、客服（對話權限、訊息去重、檔案類型與大小、訪客限制、過期清理）、名片頁與預約（公開與否、照片、報價到成單、歸屬、上限）、拼車（座位與成行、司機確認與失效、同時搶最後座位、自己開與派出去、逐組進度與收款、截止通知、刪除用戶時擋下）、連結預覽、登入與開發模式、App 推播與單一審核測試號碼、自助刪帳號。使用獨立的 `master_driver_test` 資料庫，會自動建立並清空，不影響開發資料 |

修改後端時兩者都要通過。

## 雙端 App（`app/`，Capacitor 7）開發與 TestFlight 上傳

`app/` 為獨立 npm 專案（不列入根目錄 `workspaces`，確保正式環境 Linux Docker `npm ci` 不下載原生 SDK）：

1. **首次安裝或更新原生插件**
   ```bash
   cd app && npm install
   npm run assets   # 由 app/assets/ 重新產生 iOS 與 Android 圖示及啟動畫面
   ```
2. **本機模擬器聯調（連本機 API `http://localhost:3020`）**
   ```bash
   VITE_API_ORIGIN=http://localhost:3020 npm run sync:app
   npm run open:ios      # 開啟 Xcode（app/ios/App/App.xcworkspace）
   npm run open:android  # 開啟 Android Studio（app/android）
   ```
3. **打包正式環境 iOS TestFlight 內部測試**
   - 確認階段 1 與階段 2 的後端變更（含 `capacitor://localhost` CORS、`20261212120000_app_foundation` migration、`/api/me/push-tokens`、`DELETE /api/me`）已部署至正式伺服器 `https://masterdriverapp.masterappinc.com`。
   - **方式 A：本機命令列一鍵打包並上傳（建議，免開 Xcode）**
     - 將專供 MasterDriver 使用的 App Store Connect Team API Key（`.p8`）放至 `app/keys/AuthKey_<KEY_ID>.p8`（`chmod 600`），並建立 `app/keys/asc.env`（`chmod 600`，已列入 `.gitignore`，絕不提交 Git）：
       ```properties
       ASC_KEY_ID=你的KeyID
       ASC_ISSUER_ID=你的IssuerID
       ASC_KEY_PATH=AuthKey_你的KeyID.p8
       ```
     - 確認金鑰與權限正常：
       ```bash
       npm run check:asc
       ```
     - 同步正式前端資源、封存並直傳 App Store Connect（使用 `app/ios/ExportOptions.plist`，`manageAppVersionAndBuildNumber = false` 保留 `project.pbxproj` 已提交的 build 號，`Info.plist` 已預設 `ITSAppUsesNonExemptEncryption = false`）：
       ```bash
       npm run upload:ios
       ```
     - 常用參數：`-- --archive-only`（只執行 `xcodebuild archive` 產出 `app/ios/build/MasterDriver.xcarchive`，不上傳）、`-- --skip-sync`（略過 `npm run sync:app`）。
     - 若 `exportArchive` 階段因 ASC API Key 尚未開通 **Cloud Managed Distribution Certificates** 而失敗（但 `archive` 已成功），可直接改用本機 Xcode 已登入的 Apple Developer 帳號上傳已封存的 `MasterDriver.xcarchive`（不帶 `-authenticationKey*`）：
       ```bash
       rm -rf app/ios/build/export && xcodebuild -exportArchive -archivePath app/ios/build/MasterDriver.xcarchive -exportOptionsPlist app/ios/ExportOptions.plist -exportPath app/ios/build/export -allowProvisioningUpdates
       ```
   - **方式 B：Xcode 手動封存上傳（備選）**
     - 在專案根目錄執行正式環境同步（不帶本機 `VITE_API_ORIGIN`，預設指向 `https://masterdriverapp.masterappinc.com`）：
       ```bash
       npm run sync:app
       npm run open:ios
       ```
     - 在 Xcode 選取左側 `App` target → **Signing & Capabilities**：
       - 勾選 `Automatically manage signing`，選取公司的 **Apple Developer Team**（Bundle Identifier 已設為 `com.masterappinc.masterdriver`）；
       - 若需一併測試推播與 Universal Links，在 `+ Capability` 加入 `Push Notifications` 與 `Associated Domains`（`applinks:masterdriverapp.masterappinc.com`，或直接選用 `App/App.entitlements`）。
     - 將上方執行目標選為 **Any iOS Device (arm64)** → 選單 **Product → Archive** → 完成後點 **Distribute App → TestFlight Internal Only**（或 **App Store Connect**）；`Info.plist` 已預設 `ITSAppUsesNonExemptEncryption = false`，上傳處理完成後內部測試員即可直接在 TestFlight 安裝，無須等待 Apple 人工審核。
4. **打包正式簽章 Android Release APK / AAB（Google Play 與官網 `/download/masterdriver.apk`）**
   - 建立本機簽章設定 `app/android/keystore.properties`（已列入 `.gitignore`，絕不提交 Git；亦可用環境變數 `ANDROID_KEYSTORE_PATH`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`）：
     ```properties
     storeFile=../keys/masterdriver-release.jks
     storePassword=你的Keystore密碼
     keyAlias=masterdriver
     keyPassword=你的Key密碼
     ```
   - 如啟用 FCM 背景推播，將 Firebase 下載的 `google-services.json` 放至 `app/android/app/google-services.json`（已列入 `.gitignore`）。
   - 同步並編譯正式簽章包（`:capacitor-filesystem` 需要 **JDK 21 toolchain**，請明確指定 `JAVA_HOME`）：
     ```bash
     npm run build:web:app && npm --prefix app run sync:android
     JAVA_HOME="$HOME/.gradle/jdks/jdk-21/Contents/Home" bash -lc 'cd app/android && ./gradlew assembleRelease bundleRelease'
     ```
     - 官網下載頁 APK：`app/android/app/build/outputs/apk/release/app-release.apk`（經 `masterapp-prod` 原子覆蓋至 `/srv/apps/masterdriver/download/masterdriver.apk`，完成後以 `curl -I` 核對 `content-length`）：
       ```bash
       scp app/android/app/build/outputs/apk/release/app-release.apk masterapp-prod:/tmp/masterdriver.apk.tmp && \
       ssh masterapp-prod 'sudo mv -f /tmp/masterdriver.apk.tmp /srv/apps/masterdriver/download/masterdriver.apk && sudo chown root:root /srv/apps/masterdriver/download/masterdriver.apk && sudo chmod 644 /srv/apps/masterdriver/download/masterdriver.apk' && \
       curl --fail --silent --show-error -I https://masterdriverapp.masterappinc.com/download/masterdriver.apk
       ```
     - Google Play AAB：`app/android/app/build/outputs/bundle/release/app-release.aab`
   - 讀取簽章憑證 SHA-256 指紋並填入 `web/public/.well-known/assetlinks.json` 以啟用 Android App Links 自動喚醒：
     ```bash
     keytool -list -v -keystore app/keys/masterdriver-release.jks -alias masterdriver
     ```
5. **Universal Links / App Links 與正式站推播憑證（`/srv/apps/masterdriver/app.env`）**
   - 雙端網域驗證檔位於 `web/public/.well-known/apple-app-site-association`（綁定 `YU6GT6HQJ8.com.masterappinc.masterdriver`，僅開放司機專用路徑 `/o/*`、`/app`、`/app/*`，乘客公開頁（`/c/*`、`/b/*`、`/s/*`、`/p/*`、`/d/*`、`/r/*`）與 `/download*` 均顯式排除並維持於瀏覽器開啟）與 `web/public/.well-known/assetlinks.json`，由 `deploy/frontend/web.conf` 直接以 `application/json` 回傳。
   - 正式伺服器開啟鎖屏推播時，於 `/srv/apps/masterdriver/app.env` 填入：
     - iOS APNs：`APNS_KEY_ID`、`APNS_TEAM_ID=YU6GT6HQJ8`、`APNS_BUNDLE_ID=com.masterappinc.masterdriver`、`APNS_PRIVATE_KEY`（可直接填 `base64 < AuthKey_XXXXXX.p8 | tr -d '\n'` 產生的單行 base64 字串）。同一把 `.p8` 金鑰同時支援 TestFlight／App Store 正式推播與 Xcode USB 開發推播（遇 `BadDeviceToken` 自動回退另一環境重試一次）。
     - Android FCM：`FCM_PROJECT_ID`、`FCM_CLIENT_EMAIL`、`FCM_PRIVATE_KEY`（支援單行 base64 或 `\n` PEM）。
