# MasterDriver 雙端 App（Capacitor）規劃與開發藍圖

> 版本：2026-12-12 ｜ 狀態：已定案採用 Capacitor，準備分階段實作 ｜ 範圍：`app/`（新增）、`web/`、`backend/`、`prisma/`、`admin/`、`deploy/`、`docs/`

## 一、定位、目標與邊界

1. **產品順序與技術定案**
   - 雙端（iOS + Android）App 採用 **Capacitor 7** 包裝現有 `web/`（Vue 3 + Vite）並補齊原生能力；**微信小程序（`miniprogram/`）暫緩不做**。
   - 下一批業務功能路線（團隊／公司分級、Stripe／AlipayHK 線上收費、包鐘第二／三期等）**排在雙端 App 完成後再開發**，屆時一套 `web/` 與同一套 `backend/` API 即可同時覆蓋網頁版與雙端 App。
2. **嚴守六條設計紅線（[README.md](../README.md)、[PLAN.md](./PLAN.md)）**
   - **網頁版零退化**：派單連結（`/o/`）、乘客確認連結（`/c/`）、名片頁（`/p/`）、特價車（`/d/`）、拼車（`/r/`）在微信與 WhatsApp 內建瀏覽器照常免安裝秒開走完全程；App 是給高頻出單、接單司機常駐登入與接收即時鎖屏推播的工作台，**絕不強制安裝 App 才能搶單或看單**。
   - **不碰 Master Travel**：完全獨立倉庫、資料庫、網域、Bundle ID 與推播憑證；不做自動報價、代收車費、線上車費結算、司機證件審核或乘客叫車平台。
3. **嚴守平台商店合規紅線**
   - **防純套殼拒審（Apple Guideline `4.2`）**：前端靜態資源全部隨安裝包本地載入（非遠端網址 WebView），移除網站宣傳首頁與網頁頁尾，並整合**系統級鎖屏推播（APNs / FCM）、過關斷網離線行程快取、一鍵儲存海報入系統相簿、系統原生分享面板、觸覺震動回饋、Universal / App Links 喚醒**。
   - **規避應用內購買抽成與導流拒審（Apple Guideline `3.1.1` & Google Play Billing）**：依 [PLAN.md](./PLAN.md) 第十一節既定原則，訂閱與點數只在網頁購買；`isNativeApp` 模式下**完整隱藏全站 4 處點數餘額、充值提示與服務費字眼**（`MePage.vue`、`HomePage.vue`、`guides/content.ts` 使用教學 FAQ、`OrderDetailPage.vue` 與 `api.ts`）。
   - **強制自助刪除帳號（Apple Guideline `5.1.1(v)` & Google Play Data Safety）**：在「我的」頁提供 App 內自助刪除帳號流程（`DELETE /api/me`），不依賴人工客服刪號。
4. **品牌名稱升級與現行定位保留（2026-12-12 定案）**
   - 產品中文名稱統一由「跨境師傅幫／師傅幫」改為 **`司機幫`**，並採英文優先主從層級（全稱與商店標題：**`MasterDriver 司機幫`**／簡體 **`MasterDriver 司机帮`**；手機桌面名統一：**`MasterDriver`**），為日後拓展香港的士、內地專車／網約車、澳門旅行社商務車等本地與團隊場景預留通用品牌空間。
   - **現行所有「跨境司機」業務定位與場景說明字眼全部原樣保留**（如 `有單就派，有空就接 · 跨境司機工作台`、`跨境司機派單、接單、獲客`、兩地／三地車牌與口岸接駁說明），不影響目前正式運營的主打客群心智。

---

## 二、整體架構與目錄隔離

```
shared/（跨端契約與驗證） ──▶ web/（Vue 3 + Vite 唯一業務畫面）
                                 ├─ npm run build:web     ──▶ web/dist/     ──▶ 正式環境 nginx 容器（相對路徑 /api，微信/WhatsApp 秒開）
                                 └─ npm run build:web:app ──▶ web/dist-app/ ──▶ app/（Capacitor 7）
                                                                                  ├─ app/ios/     （WKWebView + APNs）
                                                                                  └─ app/android/ （Android WebView + FCM）
                                                                                         │
                                                                    HTTPS + Bearer Token │（Origin: capacitor://localhost | https://localhost）
                                                                                         ▼
                                                                             backend/（NestJS API + PostgreSQL）
                                                                                  ├─ APNs（HTTP/2 + .p8 ES256 JWT，港澳與內地直通）
                                                                                  └─ FCM HTTP v1（Google Play Android 裝置）
```

### 目錄職責與建置隔離

| 路徑 | 職責與隔離規則 |
|---|---|
| `app/package.json` | 獨立 workspace，管理 `@capacitor/core`、`@capacitor/cli`、`@capacitor/ios`、`@capacitor/android` 與官方原生插件（`push-notifications`、`preferences`、`filesystem`、`share`、`haptics`、`status-bar`、`splash-screen`、`app`、`network` 及相簿存圖插件） |
| `app/capacitor.config.ts` | 設定 `appId`、`appName`、`webDir: '../web/dist-app'`、SplashScreen 手動收起與 StatusBar 樣式；**不啟用** `CapacitorHttp` 全域攔截（保留標準 WebView `fetch` 以維持 `/api/notifications/stream` 的 `ReadableStream` SSE 即時串流） |
| `app/ios/`、`app/android/` | 納管原生專案結構、App Icon、Splash 資源、Push Entitlements、Associated Domains / App Links 與最小權限宣告（`Info.plist` / `AndroidManifest.xml`）；簽章證書、`.p8`、Keystore、`google-services.json` 等機密檔不提交 Git |
| `web/dist-app/` | App 專用建置輸出目錄（列入 `.gitignore`），與正式網頁部署使用的 `web/dist/` 完全分開，確保 `deploy-production.yml` 網頁映像不受影響 |
| `web/src/native/` | 原生能力薄封裝層：統一判斷 `isNativeApp` 與平台（`ios` / `android`）；在一般網頁環境下所有原生橋接均為零副作用空操作，不增加微信端首屏負擔 |

---

## 三、上架管道與跨境推播現實邊界

1. **發行管道**
   - **iOS**：以香港公司主體（`IM MASTER INC. LIMITED`）全區上架 **Apple App Store（包含中國大陸、香港、澳門及海外地區）**；類別定位為商務／效率工具（非網約車叫車平台）。
   - **Android**：上架 **Google Play（香港、澳門及海外地區）**，並於獨立靜態下載頁 **`https://masterdriverapp.masterappinc.com/download/` 提供已簽章 Android APK（`/download/masterdriver.apk`）直接下載**（主機 `/srv/apps/masterdriver/download/masterdriver.apk` 唯讀掛載至前端容器 `/srv/apk:ro`；在微信／QQ 內點下載時自動彈出右上角「在瀏覽器打開」引導，一般瀏覽器彈出三步安裝指引與電腦二維碼，見 [PLAN.md](./PLAN.md) 第八節）。
2. **推播送達邊界**
   - **iPhone（含在內地網路漫遊或連內地 Wi‑Fi／5G）**：Apple **APNs 在中國內地並未封鎖**，系統級鎖屏推播在港澳與內地皆可直接送達。
   - **Android**：有 Google Play Services（GMS）的港版／國際版手機（在香港網路或漫遊回香港 IP 時）可經 **FCM** 收到背景鎖屏推播；無 GMS 的純國行 Android 手機在內地網路下無法收 FCM 背景推播（接華為／小米／OPPO／vivo 廠商通道需內地主體與 ICP 備案，第一版不做），但在 App 開啟前景／背景存活期間仍會透過現有 SSE `/api/notifications/stream` 即時收通知並響提示音。

---

## 四、前端 `web/` 原生化改造清單

> **已完成前置項目（2026-12-12）**：`/login`（`web/src/pages/LoginPage.vue` 與 `web/src/components/SignInForm.vue`）已與官網介紹頁 `/` 完全拆分，改為獨立雙層 App 規格登入介面，並消除上下安全區色差與網頁宣傳元素。

### 1. 跨源 API、媒體圖片與公開連結處理

Capacitor 本地來源在 iOS 為 `capacitor://localhost`、在 Android 為 `https://localhost`，對正式環境 API（`https://masterdriverapp.masterappinc.com`）屬於**跨源請求**，須一次修齊四類路徑：

| 類別 | 受影響檔案 | 改造做法 |
|---|---|---|
| API 與串流基底網址 | `web/src/api.ts`、`web/src/notifications.ts`、`web/src/load-report.ts`、`web/index.html` | 新增 `apiUrl(path)` 與 `publicUrl(path)`：網頁版維持相對路徑 `/api/...` 與 `location.origin`；App 建置（`VITE_APP_NATIVE=1`）指向 `VITE_API_ORIGIN`，並在請求標頭帶上 `X-MD-Client: ios \| android` |
| 公開媒體圖片 | 名片／特價車照片 `photoUrl`、派單群 `qrUrl`、更新說明圖、Logo、廣告圖 | 凡以 `/api/` 開頭的相對圖片網址統一經 `apiUrl()` 補齊完整來源，避免在 `capacitor://localhost` 下載入失敗 |
| 需登入權限的圖片 | `web/src/components/TripGroupJoin.vue`（`/api/orders/:id/trip-group/qr`） | 跨源 `<img src>` 不會帶 `Authorization: Bearer` 標頭；改為與 `PaymentMethodsPage.vue` 一致，用 `apiFetch` 取得 Blob 後以 `URL.createObjectURL(blob)` 顯示，組件卸載時 `revokeObjectURL` |
| Canvas 跨源繪圖與公開連結複製 | `web/src/components/NameCardSheet.vue`、`web/src/components/DealCardSheet.vue`、`web/src/pages/BookingStatusPage.vue`、`web/src/pages/CarpoolSeatPage.vue` | Canvas 繪製車輛相片前先以 `fetch` 轉本地 Blob URL（避免跨源污染導致 `canvas.toDataURL()` 拋錯）；複製預約／拼車連結改用 `publicUrl()`，防止複製出 `capacitor://localhost/...` |

### 2. 原生持久化登入憑證

- 現有 `web/src/api.ts` 以 `localStorage` 存 `md-token`。在 App 內啟動 `ensureSession()` 前，先從 `@capacitor/preferences`（iOS `UserDefaults` / Android `SharedPreferences`）讀取 `md-token` 同步回記憶體；登入成功、主動登出、收到 `401` 失效或自助刪帳號完成時同步寫入／清除，確保系統清理 WebView 快取後仍維持登入。

### 3. 去網頁化外殼與商店合規（Apple `4.2` & `3.1.1`）

- **入口路由直達工作台**：`web/src/router.ts` 在 `isNativeApp` 下訪問 `/` 時不渲染官網介紹頁 `LandingPage.vue`，未登入直接導向 `/login`，已登入直達 `/app`；待首次 `ensureSession()` 完成且首屏就緒後才呼叫 `SplashScreen.hide()`，消除啟動閃屏。
- **移除網頁版痕跡**：`isNativeApp` 下不顯示 `web/src/App.vue` 的網站版權列（改於「我的」底部顯示版本號），亦不彈出 `AppInterestSurvey.vue` 意向問卷；切回前景時自動靜默刷新資料。
- **隱藏全站 4 處點數與充值字眼**：`isNativeApp` 下隱藏 `MePage.vue`「點數餘額／充值請找客服」卡片、`HomePage.vue` 點數提示條、`OrderDetailPage.vue` 服務費提示，將 `guides/content.ts` 使用教學中 7 處「點數餘額／充值請找客服」自動切換為「免費使用，平台不抽成、不收服務費」，並將 `api.ts` 的 `INSUFFICIENT_CREDITS` 轉為中性帳號狀態提示；Master Travel 廣告與預約演示入口保留由後台開關控制。
- **Android 實體返回鍵與狀態列同步**：監聽 `@capacitor/app` 的 `backButton`，有站內歷史時執行頁面返回或關閉開啟中的彈窗，位於根頁（`/app`、`/app/pool`、`/app/orders`、`/app/me`、`/login`）時退回桌面；路由切換時同步 `@capacitor/status-bar` 文字深淺（登入頁／藍色品牌頂欄用淺色字，一般淺底頁用深色字）。

### 4. 跨境過關離線行程快取

- 司機在深圳灣、皇崗、港珠澳大橋等口岸過關或地下停車場常遇短暫斷網／切網。
- 每次成功讀取首頁「今天和明天的行程」及近 48 小時內的進行中訂單詳情時，將行程摘要、時間、起終點、途經點、航班號、車牌與**當下後端已允許顯示的乘客聯絡方式**（未到顯示時間的絕不提前存在本地）寫入 `@capacitor/preferences`（保留最近 20 筆、超過 48 小時自動淘汰；登出或刪帳號時立即清空）。
- 網路請求因離線失敗時，首頁與對應訂單詳情自動顯示快取資料，頂部標示「離線顯示（上次更新於 HH:mm），連線後自動更新」，並停用搶單／改單等寫入按鈕。

### 5. 原生一鍵存相簿、系統分享與觸覺回饋

- 名片圖（`NameCardSheet.vue`）、特價車分享圖（`DealCardSheet.vue`）、收款碼與群二維碼在 `isNativeApp` 下將「長按圖片儲存」升級為**「儲存到相簿」**與**「分享圖片」**（呼叫系統原生 Share Sheet 直發微信／WhatsApp）。
- 搶單成功、出單成功、複製群文字成功時呼叫 `@capacitor/haptics` 提供輕量觸覺回饋。

### 6. App 內自助刪除帳號介面

- 在 `web/src/pages/MePage.vue` 底部「登出」下方加入低調的「刪除帳號」入口，點擊後彈出二次確認視窗，清楚列出刪除範圍（帳號、司機資料、名片頁與照片、收款方式、派單群、通知、自己出的單及客服對話永久刪除且不可復原）並要求輸入確認後呼叫 `DELETE /api/me`。
- 若後端回傳 `409 USER_HAS_ACTIVE_ORDERS`，於視窗內列出尚未結束的進行中訂單或拼車，引導司機先完成或取消後再刪除。

---

## 五、後端 `backend/`、資料庫、推播與運維配合清單

### 1. 嚴格白名單 CORS 與 MasterBox 來源放行

- 在 `backend/src/main.ts` 啟用嚴格白名單 CORS：僅允許 `capacitor://localhost`、`https://localhost`（本機開發另可由環境變數開啟 `http://localhost:5180`），放行 `Authorization`、`Content-Type`、`X-MD-Client` 標頭；非白名單來源維持不發 CORS 許可。
- 在 MasterBox 後台確認 MasterDriver 客服小視窗入口允許 `capacitor://localhost` 與 `https://localhost` 載入並建立連線。

### 2. 裝置推播憑證資料表與 API

於 `prisma/schema.prisma` 新增 `DevicePushToken`（並建立對應 migration）：

- **欄位**：`id`、`userId`、`sessionId`、`platform`（`PushPlatform`：`IOS` | `ANDROID`）、`token`（`@unique`）、`appVersion`（選填）、`createdAt`、`updatedAt`。
- **關鍵安全關聯**：`userId` 關聯 `User`（`onDelete: Cascade`），**`sessionId` 關聯 `Session`（`onDelete: Cascade`）**。當司機在某部手機按登出、session 過期被清理、帳號被後台停用（撤銷所有 session）或刪除帳號時，該裝置綁定的推播 token 自動失效或級聯刪除，**徹底杜絕同一部手機換另一位司機登入後仍收到前一位司機的訂單推播**。
- **API**（皆需有效司機 Bearer session）：
  - `POST /api/me/push-tokens`：以 `token` upsert 綁定當前 `user.id` 與 `session.id`；
  - `DELETE /api/me/push-tokens`：登出前主動移除當前 session 的推播 token。

### 3. APNs + FCM 雙通道推播服務與背景定時巡檢

- **即時事件推播**：新增 `backend/src/push/` 模組，掛接在 `NotificationsService.send()`（`backend/src/notifications/notifications.service.ts`）成功寫入 `Notification` 之後非同步發送：
  - 自動沿用既有 `user.notificationsOff`（司機關掉某類通知就不寫庫也不推播）與 `user.locale`（`zh-Hant` / `zh-Hans`）產生推播標題與摘要（**推播文字絕不含乘客電話號碼**，保護鎖屏私隱）；
  - 推播 payload 附帶目標路由 `path`（如 `/app/orders/:id`、`/app/bookings/:id`、`/app/deals/:id`、`/app/carpools/:id`、`/support`），司機點擊系統通知後 App 直接導向該頁；
  - **APNs 發送器**：使用 Node.js 內建 `node:http2` 與 `node:crypto`（ES256 `.p8` 金鑰簽發每 50 分鐘快取的 JWT），零額外大型依賴；由環境變數 `APNS_KEY_ID`、`APNS_TEAM_ID`、`APNS_BUNDLE_ID`、`APNS_PRIVATE_KEY`、`APNS_ENV`（`sandbox` | `production`）控制，未設定時靜默略過；
  - **FCM 發送器**：使用 Google FCM HTTP v1 API（服務帳號 `node:crypto` RS256 OAuth2 access token 快取）；由 `FCM_PROJECT_ID`、`FCM_CLIENT_EMAIL`、`FCM_PRIVATE_KEY` 控制，未設定時靜默略過；
  - 收到 APNs `410 Unregistered` / `BadDeviceToken` 或 FCM `UNREGISTERED` 時自動刪除該筆失效 token；任何推播連線錯誤只記結構化日誌，絕不影響出單、搶單或預約主交易。
- **接單池新單推播（`NotificationGroup.POOL` 獨立開關）**：
  - 出單者發出或放入接單池（`inPool = true`、`OPEN`、`PUBLIC`）的新單時，向已填寫司機資料、未停用且未關閉 `POOL` 開關的 App 司機發送系統推播（排除出單者本人；往返／接駁兩段單整趟只推 1 次），點擊直接開啟 `/o/{code}` 搶單頁；**只發系統推播、不寫入站內小鈴鐺收件匣**，避免已被搶走的公開單淹沒個人通知；
  - 配合既有「先給常用司機 30 分鐘」（`favoritesUntil`）：前 30 分鐘僅推給出單者的常用司機；滿 30 分鐘仍未接出時，由背景巡檢補推給其他符合資格的司機（`Order.poolBroadcastAt` 確保跨實例只廣播一次）。
- **補齊 3 種時間觸發通知的背景巡檢**：
  - 現有 `CONTACT_REVEALED`（到點可看乘客電話）、`ORDER_UNCLAIMED`（出發前 3 小時／1 小時無人接單）、`CARPOOL_CLOSED`（拼車報位截止）原本僅在司機主動呼叫讀取通知時惰性計算；
  - 新增每 60 秒執行一次的輕量排程（僅掃描關聯用戶擁有有效 `DevicePushToken` 或活躍 SSE 連線、且落入時間視窗的進行中訂單／拼車），呼叫既有冪等的觸發邏輯寫入 `Notification` 並送出推播，確保手機鎖屏放口袋也能準時收到提醒。

### 4. 自助刪除帳號接口 `DELETE /api/me`

- 抽取並共用 `AdminDataService.deleteUser`（`backend/src/admin/admin-data.service.ts`）經過實測的交易與行級鎖保護邏輯：
  1. `SELECT ... FOR UPDATE` 鎖定該 `User` 與進行中的 `Carpool`；
  2. 檢查是否有與他人進行中的 `ASSIGNED` 訂單（自己出單別人接，或別人出單自己接）或尚在收客／有乘客佔位的 `Carpool`；若有，回傳 `409 USER_HAS_ACTIVE_ORDERS` 與阻擋清單；
  3. 通過後清理名片照片與舊客服媒體檔，在交易內刪除該用戶出的單、解除曾接他人歷史單的 `claimedById`（保留出單者側紀錄並顯示「司機已刪除」）、刪除驗證碼與簡訊紀錄、刪除 `User`（級聯刪除 `Session`、`DevicePushToken`、`DriverProfile`、`ProfilePage`、`PaymentMethod`、`GroupInvite`、`Notification` 等）；
  4. 交易完成後呼叫 `MasterBoxCustomers.remove(user.code)` 同步刪除 MasterBox 客戶資料、對話與檔案。

### 5. 獨立「商店審核測試帳號」機制（不動既有開發模式登入）

- 嚴格遵守 `.github/instructions/phone-login-development-mode.instructions.md` 的 8 條不可破壞規則，**完全不修改 `PhoneLoginDevelopmentSetting` 的行為與全站開關語意**。
- 新增獨立資料表 `AppReviewLoginSetting`（單筆 `id = "default"`：`enabled` 預設 `false`、`countryCode`、`phone`、`verificationCodeHash`、`expiresAt` 選填自動到期時間、`updatedAt`、`updatedBy`）：
  - 僅在 `enabled = true`（且未過 `expiresAt`）且申請驗證碼的 `countryCode + phone` **精確等於該單一審核測試號碼**時，不發簡訊、將該指定碼雜湊寫入該筆 `VerificationCode`；所有其他手機號碼 100% 照常走真實簡訊通道與既有頻率／錯誤次數限制；
  - 同樣只存雜湊、永不回傳或印出明碼與雜湊；僅超級管理員可在後台「登入配置」修改並寫入 `AdminAuditLog`，審核通過後可一鍵關閉或自動到期關閉。

### 6. Universal Links / App Links、監控端別與私隱政策同步

- **深層連結關聯檔**：在公開網域提供 `/.well-known/apple-app-site-association` 與 `/.well-known/assetlinks.json`（由後端依設定輸出、前端 `deploy/frontend/web.conf` 轉發），匹配司機相關路徑 `/o/*`、`/app/*`、`/p/*`、`/d/*`、`/r/*`，**明確排除乘客專屬路徑 `/c/*`、`/b/*`、`/s/*`**。
- **數據流監控端別**：擴充 `backend/src/observability/telemetry.ts`（依 `X-MD-Client: ios | android` 識別 `IOS_APP`、`ANDROID_APP`）與後台 `admin/src/pages/ObservabilityPage.vue`「用甚麼打開」分布。
- **私隱政策同步**：於 `docs/legal/privacy.txt` 補上 App 內自助刪除帳號途徑、推播裝置識別碼（僅用於發送行程與客服通知，登出即解除）及系統相簿寫入權限（僅在司機主動按「儲存到相簿」時使用，不讀取相簿其他照片）。

---

## 六、分階段開發與驗證路線

| 階段 | 開發範圍 | 驗證與交付門檻 |
|---|---|---|
| **階段 1：後端與資料庫基礎建設** | ① `main.ts` 嚴格白名單 CORS；② `DevicePushToken` 與 `AppReviewLoginSetting` Prisma schema + migration；③ `POST/DELETE /api/me/push-tokens` + APNs/FCM 推播模組 + 60 秒時間通知背景巡檢；④ `DELETE /api/me` 自助刪帳號；⑤ 後台「登入配置」審核測試號碼設定與監控端別 `IOS_APP` / `ANDROID_APP` | `npm run verify:api`、`npm run test:api:db`、`npm run verify:admin` 全部通過（新增整合測試覆蓋：推播 token 隨登出／停用自動清除、時間通知背景巡檢冪等不重發、`DELETE /api/me` 阻擋進行中訂單與成功清理、審核測試號碼絕不影響其他號碼真實簡訊及既有 `auth.db-test.ts` 8 條規則） |
| **階段 2：`web/` 原生化與自助刪帳號改造** | ① `apiUrl()` / `publicUrl()` 跨源支援與 `X-MD-Client` 標頭；② `TripGroupJoin.vue` 權限圖片 Blob 載入、`NameCardSheet.vue` / `DealCardSheet.vue` Canvas 防跨源污染、公開連結複製修正；③ `web/src/native/` 橋接層（原生憑證持久化、2 日離線行程快取、相簿存圖／系統分享／震動、返回鍵與狀態列）；④ `isNativeApp` 路由直達、隱藏版權列與點數充值提示；⑤ `MePage.vue` 自助刪除帳號流程與 `docs/legal/privacy.txt` 更新 | `npm run verify:web`（單元測試、`vue-tsc`、`vite build` 與 `build:web:app`）全部通過；瀏覽器實測網頁版既有流程與 App 模式狀態切換零回歸 |
| **階段 3：`app/` Capacitor 雙端工程建立（完成即可先推 iOS TestFlight 內測）** | ① 建立 `app/` workspace 與 `capacitor.config.ts`；② 產生 `app/ios/` 與 `app/android/` 原生專案；③ 套用品牌圖示、啟動畫面、安全區底色、最小權限宣告、Push Entitlements 與 Universal/App Links 設定；④ 根目錄補齊 `build:app` / `sync:app` 腳本與 `docs/DEVELOPMENT.md` 說明 | iOS 模擬器（及本機 Android 工程建置）成功啟動載入本地包：首屏無白屏、登入跨重啟保留、斷網可看快取行程、海報一鍵存相簿、返回鍵與上下安全區零色差；後端部署上線後即可直接由 Xcode 打包上傳 **TestFlight 內部測試** |
| **階段 4：推播金鑰聯調與商店提審準備** | ① 部署 `/.well-known/` 關聯檔與官網 APK 下載引導頁；② MasterBox 放行 `capacitor://localhost` 與 `https://localhost`；③ 正式伺服器填入 APNs `.p8` 與 FCM 憑證；④ 真機鎖屏推播、Universal/App Links 喚醒與微信／WhatsApp 網頁版共同回歸驗收；⑤ 準備商店截圖、私隱問卷與開啟審核測試號碼提審 | iPhone 與 Android 真機鎖屏收到新單／新預約／客服回覆推播，點擊直達對應詳情頁；微信與 WhatsApp 內網頁版完全不受影響 |

---

## 七、工程預設參數與階段 4 前需準備的外部憑證

為讓階段 1～3 可立即無阻塞開工，以下採用預設工程參數（如需調整名稱或識別碼，在階段 3 鎖定原生簽章前均可一鍵更改）：

1. **App 顯示名稱**：手機桌面名繁簡統一顯示 **`MasterDriver`**（產品全稱與商店完整標題採英文優先：**`MasterDriver 司機幫`**／簡體 **`MasterDriver 司机帮`**）。
2. **Bundle ID / Application ID**：**`com.masterappinc.masterdriver`**。
3. **系統權限最小化**：第一版**只申請「推播通知」與「儲存圖片至相簿（僅寫入）」**，不索取手機系統通訊錄、定位、相機或麥克風權限（出單選熟客繼續使用平台內建「客人通訊錄」，需要上傳圖片時走系統 Photo Picker 免相簿讀取權限）。
4. **階段 4 實機推播與提審前需備齊的外部憑證**（皆只放伺服器環境變數或本機簽章設定，不進 Git）：
   - **Apple Developer**：Team ID、App ID（勾選 Push Notifications 與 Associated Domains `applinks:masterdriverapp.masterappinc.com`）、APNs Auth Key（`.p8` 檔與 Key ID）；
   - **Google Play & Firebase**：Google Play Console 開發者帳號、Android Upload Keystore（記錄 SHA-256 指紋供 `assetlinks.json` 使用）、Firebase 專案的 `google-services.json` 與 FCM HTTP v1 服務帳號金鑰；
   - **MasterBox 後台**：在客服小視窗設定將 `capacitor://localhost` 與 `https://localhost` 加入允許網域清單。
