import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(here, '..');
const repoRoot = resolve(appRoot, '..');
const requireFromRoot = createRequire(resolve(repoRoot, 'package.json'));
const requireFromWeb = createRequire(resolve(repoRoot, 'web/package.json'));
const sharp = requireFromRoot('sharp');
const QRCode = requireFromWeb('qrcode');

const downloadDir = resolve(repoRoot, 'deploy/frontend/download');
const badgesDir = resolve(downloadDir, 'badges');
const DOWNLOAD_URL = 'https://masterdriverapp.masterappinc.com/download/';

const CLOUD_BODY =
  'M30.1289 0C23.6396 0 17.9743 3.24391 14.5237 8.13551C6.43779 8.34147 0 14.9323 0 23.0678C0 31.3062 6.6953 38 14.9357 38C15.0387 38 15.1417 38 15.2447 38H29.9743C30.0258 38 30.0774 38 30.1289 38C30.1804 38 30.2319 38 30.2834 38H30.4379C40.7898 37.8455 49.1332 29.4011 49.1332 19C49.1332 8.49595 40.6353 0 30.1289 0ZM13.0816 27.8049L8.9614 26.5176L17.2533 12.3577L21.3735 13.645L13.0816 27.8049ZM16.2232 26.5176L24.5151 12.3577L28.6353 13.645L20.3434 27.8049L16.2232 26.5176ZM37.6482 30.5339L34.9186 32.0786L32.1889 30.5339V27.393L33.7855 26.4661V17.0949L27.5537 27.8049L23.4336 26.5176L31.7254 12.3577L35.8456 13.645H36.1031V26.5176L37.6997 27.4444V30.5339H37.6482Z';
const HEX_JEWEL = 'M33.56 28.16V29.76L34.94 30.56L36.32 29.76V28.16L34.94 27.36L33.56 28.16Z';
const GOLD_RIBBON =
  'M184 712C312 818 586 828 824 622C838 609 854 627 841 644C630 886 326 876 174 726C167 719 175 704 184 712Z';
const FONT = "'PingFang TC','Hiragino Sans GB','Noto Sans CJK TC','Noto Sans TC','Microsoft JhengHei',sans-serif";

function guillochePath(cx, cy, scale) {
  let d = '';
  function ring(R, A, f, ph, n) {
    for (let i = 0; i <= n; i++) {
      const t = (2 * Math.PI * i) / n;
      const r = (R + A * Math.sin(f * t + ph)) * scale;
      d += (i ? 'L' : 'M') + (cx + r * Math.cos(t)).toFixed(1) + ' ' + (cy + r * Math.sin(t)).toFixed(1);
    }
    d += 'Z';
  }
  for (let j = 0; j < 12; j++) ring(160, 22, 14, (j * Math.PI) / 6, 180);
  for (let k = 0; k < 12; k++) ring(238, 16, 22, (k * Math.PI) / 6, 220);
  return d;
}

function roundedAppIconGroup(idPrefix, x, y, size) {
  const rx = (size * 0.2237).toFixed(2);
  const scale = size / 1024;
  return `
    <defs>
      <clipPath id="${idPrefix}-clip">
        <rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${rx}" />
      </clipPath>
      <linearGradient id="${idPrefix}-bg" x1="0" y1="0" x2="1024" y2="1024" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#FFFFFF" />
        <stop offset="58%" stop-color="#F0F5FD" />
        <stop offset="100%" stop-color="#E2F3F2" />
      </linearGradient>
      <radialGradient id="${idPrefix}-wash" cx="20%" cy="18%" r="62%">
        <stop offset="0%" stop-color="#1F5FD6" stop-opacity="0.14" />
        <stop offset="100%" stop-color="#1F5FD6" stop-opacity="0" />
      </radialGradient>
      <linearGradient id="${idPrefix}-gold" x1="184" y1="738" x2="848" y2="582" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#F5B014" stop-opacity="0.24" />
        <stop offset="35%" stop-color="#F5B014" />
        <stop offset="100%" stop-color="#D98800" />
      </linearGradient>
      <linearGradient id="${idPrefix}-cloud" x1="2" y1="4" x2="48" y2="36" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#1749A8" />
        <stop offset="52%" stop-color="#1F5FD6" />
        <stop offset="100%" stop-color="#0E9F9A" />
      </linearGradient>
      <filter id="${idPrefix}-shadow" x="-15%" y="-12%" width="130%" height="134%">
        <feDropShadow dx="0" dy="${(size * 0.045).toFixed(1)}" stdDeviation="${(size * 0.06).toFixed(1)}" flood-color="#142033" flood-opacity="0.12" />
      </filter>
    </defs>
    <g filter="url(#${idPrefix}-shadow)">
      <g clip-path="url(#${idPrefix}-clip)">
        <g transform="translate(${x} ${y}) scale(${scale})">
          <rect width="1024" height="1024" fill="url(#${idPrefix}-bg)" />
          <rect width="1024" height="1024" fill="url(#${idPrefix}-wash)" />
          <path d="${GOLD_RIBBON}" fill="url(#${idPrefix}-gold)" />
          <circle cx="858" cy="578" r="18" fill="#E6A206" />
          <g transform="translate(212 240) scale(12)">
            <path d="${CLOUD_BODY}" fill="#1749A8" fill-opacity="0.13" />
          </g>
          <g transform="translate(212 222) scale(12)">
            <path d="${CLOUD_BODY}" fill="url(#${idPrefix}-cloud)" />
            <path d="${HEX_JEWEL}" fill="#F5B014" />
          </g>
        </g>
      </g>
      <rect x="${x + 0.75}" y="${y + 0.75}" width="${size - 1.5}" height="${size - 1.5}" rx="${rx}" stroke="#FFFFFF" stroke-opacity="0.92" stroke-width="1.5" fill="none" />
    </g>`;
}

function downloadSquareSvg() {
  const iconSize = 264;
  const iconX = Math.round((600 - iconSize) / 2);
  const iconY = 104;
  const cx = 300;
  const cy = iconY + iconSize / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600" fill="none">
    <defs>
      <linearGradient id="dlSqBg" x1="0" y1="0" x2="600" y2="600" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#F3F7FD" />
        <stop offset="100%" stop-color="#EAF4F4" />
      </linearGradient>
    </defs>
    <rect width="600" height="600" fill="url(#dlSqBg)" />
    <path d="${guillochePath(cx, cy, 0.7)}" stroke="#1F5FD6" stroke-opacity="0.065" stroke-width="1" fill="none" />
    ${roundedAppIconGroup('dlSqIcon', iconX, iconY, iconSize)}

    <!-- English-first brand lockup + App badge -->
    <text x="262" y="468" text-anchor="middle" font-family="${FONT}" font-size="44" font-weight="800" fill="#142033" letter-spacing="0.5">MasterDriver 司機幫</text>
    <rect x="492" y="432" width="68" height="42" rx="10" fill="#1F5FD6" />
    <text x="526" y="461" text-anchor="middle" font-family="${FONT}" font-size="23" font-weight="700" fill="#FFFFFF">App</text>

    <text x="300" y="524" text-anchor="middle" font-family="${FONT}" font-size="25" font-weight="500" fill="#556579">iPhone · Android 手機 App</text>
  </svg>`;
}

function downloadWideBaseSvg(apkX) {
  const iconSize = 184;
  const iconX = Math.round((1200 - iconSize) / 2);
  const iconY = 74;
  const cx = 600;
  const cy = iconY + iconSize / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" fill="none">
    <defs>
      <linearGradient id="dlWideBg" x1="0" y1="0" x2="1200" y2="630" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#F3F7FD" />
        <stop offset="100%" stop-color="#EAF4F4" />
      </linearGradient>
    </defs>
    <rect width="1200" height="630" fill="url(#dlWideBg)" />
    <path d="${guillochePath(cx, cy, 0.5)}" stroke="#1F5FD6" stroke-opacity="0.065" stroke-width="1" fill="none" />
    ${roundedAppIconGroup('dlWideIcon', iconX, iconY, iconSize)}

    <text x="556" y="346" text-anchor="middle" font-family="${FONT}" font-size="54" font-weight="800" fill="#142033" letter-spacing="1">MasterDriver 司機幫</text>
    <rect x="836" y="302" width="84" height="52" rx="12" fill="#1F5FD6" />
    <text x="878" y="338" text-anchor="middle" font-family="${FONT}" font-size="28" font-weight="700" fill="#FFFFFF">App</text>

    <text x="600" y="406" text-anchor="middle" font-family="${FONT}" font-size="26" font-weight="500" fill="#556579">有單就派，有空就接 · 新單與預約鎖屏即時通知</text>

    <!-- Android APK direct download card on the right of the two store badges -->
    <rect x="${apkX}" y="448" width="276" height="64" rx="11" fill="#FFFFFF" stroke="#D3DCE7" stroke-width="1.5" />
    <text x="${apkX + 66}" y="476" font-family="${FONT}" font-size="15.5" font-weight="500" fill="#556579">Download from our server</text>
    <text x="${apkX + 66}" y="500" font-family="${FONT}" font-size="21" font-weight="800" fill="#142033">Android APK</text>

    <text x="600" y="562" text-anchor="middle" font-family="${FONT}" font-size="21" font-weight="500" fill="#556579">App Store 與 Google Play 即將上架，Android 手機請先下載 APK</text>
  </svg>`;
}

async function dimmedBadgeBuffer(pngPath, targetHeight, cropTopBottomRatio = 0) {
  let img = sharp(pngPath);
  const meta = await img.metadata();
  if (cropTopBottomRatio > 0 && meta.width && meta.height) {
    const cropPx = Math.round(meta.height * cropTopBottomRatio);
    img = img.extract({ left: 0, top: cropPx, width: meta.width, height: meta.height - cropPx * 2 });
  }
  const resized = await img.resize({ height: targetHeight }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 3; i < resized.data.length; i += 4) {
    resized.data[i] = Math.round(resized.data[i] * 0.38);
  }
  return sharp(resized.data, {
    raw: { width: resized.info.width, height: resized.info.height, channels: 4 },
  })
    .png()
    .toBuffer();
}

async function generateQrSvg(url) {
  const qr = QRCode.create(url, { errorCorrectionLevel: 'M' });
  const size = qr.modules.size;
  const margin = 4;
  const total = size + margin * 2;
  let path = '';
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (qr.modules.get(x, y)) {
        path += `M${x + margin} ${y + margin}h1v1h-1z`;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#fff"/><path fill="#142033" d="${path}"/></svg>\n`;
}

async function main() {
  mkdirSync(downloadDir, { recursive: true });

  // 1) QR code SVG pointing to https://masterdriverapp.masterappinc.com/download/
  const qrSvg = await generateQrSvg(DOWNLOAD_URL);
  writeFileSync(resolve(downloadDir, 'qr-download.svg'), qrSvg, 'utf8');

  // 2) 600x600 square share preview image (WeChat & default og:image)
  await sharp(Buffer.from(downloadSquareSvg()))
    .jpeg({ quality: 90 })
    .toFile(resolve(downloadDir, 'share-square.jpg'));

  // 3) 1200x630 wide share preview image (WhatsApp, Facebook, iMessage, Telegram, LINE)
  const appleDimmed = await dimmedBadgeBuffer(resolve(badgesDir, 'app-store-zh-hk.png'), 64, 0);
  // google-play-zh-hk.png is 646x250 with 29px transparent top/bottom border (visible 646x192)
  const googleDimmed = await dimmedBadgeBuffer(resolve(badgesDir, 'google-play-zh-hk.png'), 64, 29 / 250);
  const androidHead = await sharp(readFileSync(resolve(badgesDir, 'android-head.svg'))).resize({ width: 38 }).png().toBuffer();

  const appleMeta = await sharp(appleDimmed).metadata();
  const googleMeta = await sharp(googleDimmed).metadata();
  const appleW = appleMeta.width ?? 192;
  const googleW = googleMeta.width ?? 215;
  const apkW = 276;
  const gap = 28;
  const totalW = appleW + gap + googleW + gap + apkW;
  const appleX = Math.round((1200 - totalW) / 2);
  const googleX = appleX + appleW + gap;
  const apkX = googleX + googleW + gap;

  await sharp(Buffer.from(downloadWideBaseSvg(apkX)))
    .composite([
      { input: appleDimmed, left: appleX, top: 448 },
      { input: googleDimmed, left: googleX, top: 448 },
      { input: androidHead, left: apkX + 18, top: 468 },
    ])
    .jpeg({ quality: 90 })
    .toFile(resolve(downloadDir, 'share-wide.jpg'));

  console.log('Generated deploy/frontend/download/{qr-download.svg, share-square.jpg, share-wide.jpg}.');
}

void main();
