import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(here, '..');
const repoRoot = resolve(appRoot, '..');
const requireFromRoot = createRequire(resolve(repoRoot, 'package.json'));
const sharp = requireFromRoot('sharp');

const assetsDir = resolve(appRoot, 'assets');
const webPublicDir = resolve(repoRoot, 'web/public');
const adminPublicDir = resolve(repoRoot, 'admin/public');

const iconOnly = resolve(assetsDir, 'icon-only.png');
const iconBg = resolve(assetsDir, 'icon-background.png');
const iconFg = resolve(assetsDir, 'icon-foreground.png');
const splashLight = resolve(assetsDir, 'splash.png');
const splashDark = resolve(assetsDir, 'splash-dark.png');
const masterboxSquare = resolve(assetsDir, 'masterbox-avatar-512.png');
const masterboxCircle = resolve(assetsDir, 'masterbox-avatar-circle-512.png');

const CLOUD_BODY =
  'M30.1289 0C23.6396 0 17.9743 3.24391 14.5237 8.13551C6.43779 8.34147 0 14.9323 0 23.0678C0 31.3062 6.6953 38 14.9357 38C15.0387 38 15.1417 38 15.2447 38H29.9743C30.0258 38 30.0774 38 30.1289 38C30.1804 38 30.2319 38 30.2834 38H30.4379C40.7898 37.8455 49.1332 29.4011 49.1332 19C49.1332 8.49595 40.6353 0 30.1289 0ZM13.0816 27.8049L8.9614 26.5176L17.2533 12.3577L21.3735 13.645L13.0816 27.8049ZM16.2232 26.5176L24.5151 12.3577L28.6353 13.645L20.3434 27.8049L16.2232 26.5176ZM37.6482 30.5339L34.9186 32.0786L32.1889 30.5339V27.393L33.7855 26.4661V17.0949L27.5537 27.8049L23.4336 26.5176L31.7254 12.3577L35.8456 13.645H36.1031V26.5176L37.6997 27.4444V30.5339H37.6482Z';
const HEX_JEWEL = 'M33.56 28.16V29.76L34.94 30.56L36.32 29.76V28.16L34.94 27.36L33.56 28.16Z';
const GOLD_RIBBON =
  'M184 712C312 818 586 828 824 622C838 609 854 627 841 644C630 886 326 876 174 726C167 719 175 704 184 712Z';
const FONT = "'PingFang TC','Hiragino Sans GB','Noto Sans CJK TC','Noto Sans TC','Microsoft JhengHei',sans-serif";

/** Option D (白玉琉璃・海藍雙色雲) 1024x1024 full-bleed App Icon SVG (NO drawn border stroke) */
function optionDIconSvg({ withBackground = true, foregroundSafeScale = 1 } = {}) {
  const tx = 512 * (1 - foregroundSafeScale);
  const ty = 512 * (1 - foregroundSafeScale);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024" fill="none">
    <defs>
      <linearGradient id="bgD" x1="0" y1="0" x2="1024" y2="1024" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#FFFFFF" />
        <stop offset="58%" stop-color="#F0F5FD" />
        <stop offset="100%" stop-color="#E2F3F2" />
      </linearGradient>
      <radialGradient id="washD" cx="20%" cy="18%" r="62%">
        <stop offset="0%" stop-color="#1F5FD6" stop-opacity="0.13" />
        <stop offset="100%" stop-color="#1F5FD6" stop-opacity="0" />
      </radialGradient>
      <linearGradient id="goldD" x1="184" y1="738" x2="848" y2="582" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#F5B014" stop-opacity="0.22" />
        <stop offset="35%" stop-color="#F5B014" />
        <stop offset="100%" stop-color="#D98800" />
      </linearGradient>
      <linearGradient id="cloudD" x1="2" y1="4" x2="48" y2="36" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#1749A8" />
        <stop offset="52%" stop-color="#1F5FD6" />
        <stop offset="100%" stop-color="#0E9F9A" />
      </linearGradient>
    </defs>
    ${withBackground ? `<rect width="1024" height="1024" fill="url(#bgD)" /><rect width="1024" height="1024" fill="url(#washD)" />` : ''}
    <g transform="translate(${tx} ${ty}) scale(${foregroundSafeScale})">
      <path d="${GOLD_RIBBON}" fill="url(#goldD)" />
      <circle cx="858" cy="578" r="18" fill="#E6A206" />
      <g transform="translate(212 240) scale(12)">
        <path d="${CLOUD_BODY}" fill="#1749A8" fill-opacity="0.13" />
      </g>
      <g transform="translate(212 222) scale(12)">
        <path d="${CLOUD_BODY}" fill="url(#cloudD)" />
        <path d="${HEX_JEWEL}" fill="#F5B014" />
      </g>
    </g>
  </svg>`;
}

/** Frameless transparent square favicon SVG (no outer box, no border frame) */
function framelessFaviconSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="728" height="728" viewBox="0 0 728 728" fill="none">
    <defs>
      <linearGradient id="favGold" x1="24" y1="582" x2="688" y2="426" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#F5B014" stop-opacity="0.28" />
        <stop offset="32%" stop-color="#F5B014" />
        <stop offset="100%" stop-color="#D98800" />
      </linearGradient>
      <linearGradient id="favCloud" x1="52" y1="68" x2="640" y2="524" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#1749A8" />
        <stop offset="52%" stop-color="#1F5FD6" />
        <stop offset="100%" stop-color="#0E9F9A" />
      </linearGradient>
    </defs>
    <g transform="translate(-160 -156)">
      <path d="${GOLD_RIBBON}" fill="url(#favGold)" />
      <circle cx="858" cy="578" r="22" fill="#E6A206" />
      <g transform="translate(212 224) scale(12)">
        <path d="${CLOUD_BODY}" fill="url(#favCloud)" />
        <path d="${HEX_JEWEL}" fill="#F5B014" />
      </g>
    </g>
  </svg>`;
}

function optionDBackgroundSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024" fill="none">
    <defs>
      <linearGradient id="bgD" x1="0" y1="0" x2="1024" y2="1024" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#FFFFFF" />
        <stop offset="58%" stop-color="#F0F5FD" />
        <stop offset="100%" stop-color="#E2F3F2" />
      </linearGradient>
      <radialGradient id="washD" cx="20%" cy="18%" r="62%">
        <stop offset="0%" stop-color="#1F5FD6" stop-opacity="0.13" />
        <stop offset="100%" stop-color="#1F5FD6" stop-opacity="0" />
      </radialGradient>
    </defs>
    <rect width="1024" height="1024" fill="url(#bgD)" />
    <rect width="1024" height="1024" fill="url(#washD)" />
  </svg>`;
}

/** Frameless Option D mark group (width = height * 728/616, ZERO outer box) */
function embeddedFramelessMark(idPrefix, x, y, height, onDark = false) {
  const scale = height / 616;
  if (onDark) {
    return `
      <defs>
        <linearGradient id="${idPrefix}-gold" x1="184" y1="738" x2="848" y2="582" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#FFEBA3" stop-opacity="0.34" />
          <stop offset="32%" stop-color="#FFD45E" />
          <stop offset="75%" stop-color="#F5B014" />
          <stop offset="100%" stop-color="#E08E00" />
        </linearGradient>
      </defs>
      <g transform="translate(${x} ${y}) scale(${scale})">
        <g transform="translate(-160 -212)">
          <path d="${GOLD_RIBBON}" fill="url(#${idPrefix}-gold)" />
          <circle cx="858" cy="578" r="19" fill="#FFE082" />
          <g transform="translate(212 224) scale(12)">
            <path d="${CLOUD_BODY}" fill="#FFFFFF" />
            <path d="${HEX_JEWEL}" fill="#FFD55A" />
          </g>
        </g>
      </g>`;
  }
  return `
    <defs>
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
    </defs>
    <g transform="translate(${x} ${y}) scale(${scale})">
      <g transform="translate(-160 -212)">
        <path d="${GOLD_RIBBON}" fill="url(#${idPrefix}-gold)" />
        <circle cx="858" cy="578" r="19" fill="#E6A206" />
        <g transform="translate(212 224) scale(12)">
          <path d="${CLOUD_BODY}" fill="url(#${idPrefix}-cloud)" />
          <path d="${HEX_JEWEL}" fill="#F5B014" />
        </g>
      </g>
    </g>`;
}

/** Anchor mark SVG for iOS LaunchScreen & Android fallback splash: exact white cloud + gold jewel, no ribbon. */
function splashAnchorMarkSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="728" height="616" viewBox="0 0 728 616" fill="none">
    <g transform="translate(-160 -212)">
      <g transform="translate(212 224) scale(12)">
        <path d="${CLOUD_BODY}" fill="#FFFFFF" />
        <path d="${HEX_JEWEL}" fill="#FFE066" />
      </g>
    </g>
  </svg>`;
}

/** 2732x2732 Splash screen SVG (solid deep harbour night-blue #09193D + centered anchor mark for legacy fallback) */
function splashSvg() {
  const markH = 260;
  const markW = Math.round((markH * 728) / 616);
  const x = Math.round(1366 - markW / 2);
  const y = Math.round(1366 - markH / 2);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="2732" height="2732" viewBox="0 0 2732 2732" fill="none">
    <rect width="2732" height="2732" fill="#09193D" />
    <g transform="translate(${x} ${y}) scale(${markH / 616})">
      <g transform="translate(-160 -212)">
        <g transform="translate(212 224) scale(12)">
          <path d="${CLOUD_BODY}" fill="#FFFFFF" />
          <path d="${HEX_JEWEL}" fill="#FFE066" />
        </g>
      </g>
    </g>
  </svg>`;
}

/** 600x600 web/public/share-square.jpg (frameless mark in top blue band + frameless Option D mark on left) */
function shareSquareSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600" fill="none">
    <defs>
      <linearGradient id="sqBand" x1="0" y1="0" x2="600" y2="108" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#1F5FD6" />
        <stop offset="100%" stop-color="#0E9F9A" />
      </linearGradient>
      <linearGradient id="sqBody" x1="0" y1="108" x2="600" y2="600" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#EAF1FB" />
        <stop offset="100%" stop-color="#DFF2F0" />
      </linearGradient>
    </defs>
    <rect width="600" height="600" fill="url(#sqBody)" />
    <rect width="600" height="108" fill="url(#sqBand)" />
    ${embeddedFramelessMark('sqTop', 118, 25, 58, true)}
    <text x="202" y="69" font-family="${FONT}" font-size="40" font-weight="800" fill="#FFFFFF" letter-spacing="1">MasterDriver</text>

    <!-- Connector curves from frameless Option D mark to the 3 feature cards -->
    <path d="M162 346 C 190 250, 200 186, 236 186" stroke="#8E9FB6" stroke-width="4.5" stroke-dasharray="9 9" stroke-linecap="round" />
    <path d="M164 348 L 236 348" stroke="#8E9FB6" stroke-width="4.5" stroke-dasharray="9 9" stroke-linecap="round" />
    <path d="M162 350 C 190 446, 200 510, 236 510" stroke="#8E9FB6" stroke-width="4.5" stroke-dasharray="9 9" stroke-linecap="round" />

    <!-- Left frameless Option D mark (no outer box) -->
    ${embeddedFramelessMark('sqHub', 26, 294, 110, false)}

    <!-- 3 Feature cards -->
    <rect x="236" y="124" width="330" height="124" rx="28" fill="#FFFFFF" />
    <circle cx="284" cy="186" r="14" fill="#1F5FD6" />
    <text x="320" y="206" font-family="${FONT}" font-size="60" font-weight="800" fill="#142033" letter-spacing="4">派單</text>

    <rect x="236" y="286" width="330" height="124" rx="28" fill="#FFFFFF" />
    <circle cx="284" cy="348" r="14" fill="#0E9F9A" />
    <text x="320" y="368" font-family="${FONT}" font-size="60" font-weight="800" fill="#142033" letter-spacing="4">接單</text>

    <rect x="236" y="448" width="330" height="124" rx="28" fill="#FFFFFF" />
    <circle cx="284" cy="510" r="14" fill="#E6A206" />
    <text x="320" y="530" font-family="${FONT}" font-size="60" font-weight="800" fill="#142033" letter-spacing="4">獲客</text>
  </svg>`;
}

/** 1200x630 web/public/share-card.jpg (frameless mark in top blue hero + frameless Option D mark on right hub) */
function shareCardSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" fill="none">
    <defs>
      <linearGradient id="scBody" x1="0" y1="180" x2="1200" y2="630" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#EDF2FA" />
        <stop offset="100%" stop-color="#DFF2F0" />
      </linearGradient>
      <linearGradient id="scHero" x1="0" y1="0" x2="1140" y2="210" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#1F5FD6" />
        <stop offset="56%" stop-color="#1B7AC4" />
        <stop offset="100%" stop-color="#0E9F9A" />
      </linearGradient>
    </defs>
    <rect width="1200" height="630" fill="url(#scBody)" />
    <path d="M0 0 H1200 V24 C1128 156 760 228 0 244 Z" fill="url(#scHero)" />

    <!-- Top hero brand lockup using frameless mark (no outer box) -->
    ${embeddedFramelessMark('scTop', 90, 58, 108, true)}
    <text x="242" y="116" font-family="${FONT}" font-size="58" font-weight="800" fill="#FFFFFF" letter-spacing="1">MasterDriver</text>
    <text x="244" y="162" font-family="${FONT}" font-size="32" font-weight="700" fill="#FFFFFF" fill-opacity="0.92" letter-spacing="4">司機幫</text>

    <!-- Left headline & pills -->
    <text x="92" y="366" font-family="${FONT}" font-size="68" font-weight="800" fill="#142033" letter-spacing="2">派單、接單、</text>
    <text x="92" y="454" font-family="${FONT}" font-size="68" font-weight="800" fill="#1F5FD6" letter-spacing="2">客人直接找你</text>

    <rect x="92" y="500" width="152" height="58" rx="29" fill="#FFFFFF" />
    <text x="168" y="538" text-anchor="middle" font-family="${FONT}" font-size="27" font-weight="700" fill="#142033">即開即用</text>

    <rect x="260" y="500" width="112" height="58" rx="29" fill="#FFF3D6" />
    <text x="316" y="538" text-anchor="middle" font-family="${FONT}" font-size="27" font-weight="800" fill="#8A5A00">免費</text>

    <!-- Right hub diagram using frameless Option D mark (no outer box) -->
    <path d="M744 428 C 762 356, 770 310, 792 310" stroke="#8E9FB6" stroke-width="3.5" stroke-dasharray="7 7" stroke-linecap="round" />
    <path d="M746 430 L 792 430" stroke="#8E9FB6" stroke-width="3.5" stroke-dasharray="7 7" stroke-linecap="round" />
    <path d="M744 432 C 762 504, 770 548, 792 548" stroke="#8E9FB6" stroke-width="3.5" stroke-dasharray="7 7" stroke-linecap="round" />

    ${embeddedFramelessMark('scHub', 622, 382, 98, false)}

    <rect x="792" y="264" width="368" height="92" rx="20" fill="#FFFFFF" />
    <circle cx="824" cy="310" r="9" fill="#1F5FD6" />
    <text x="846" y="321" font-family="${FONT}" font-size="32" font-weight="800" fill="#142033">派單</text>
    <text x="924" y="319" font-family="${FONT}" font-size="23" font-weight="600" fill="#34445A">一條連結貼多個群</text>

    <rect x="792" y="384" width="368" height="92" rx="20" fill="#FFFFFF" />
    <circle cx="824" cy="430" r="9" fill="#0E9F9A" />
    <text x="846" y="441" font-family="${FONT}" font-size="32" font-weight="800" fill="#142033">接單</text>
    <text x="924" y="439" font-family="${FONT}" font-size="23" font-weight="600" fill="#34445A">點連結搶單，先搶先得</text>

    <rect x="792" y="502" width="368" height="92" rx="20" fill="#FFFFFF" />
    <circle cx="824" cy="548" r="9" fill="#E6A206" />
    <text x="846" y="559" font-family="${FONT}" font-size="32" font-weight="800" fill="#142033">獲客</text>
    <text x="924" y="557" font-family="${FONT}" font-size="23" font-weight="600" fill="#34445A">名片頁客人直接約你</text>
  </svg>`;
}

async function writeResized(input, output, width, height, options = {}) {
  mkdirSync(dirname(output), { recursive: true });
  let pipeline = sharp(input).resize(width, height, {
    fit: options.fit ?? 'cover',
    position: 'centre',
  });
  if (options.opaque) {
    pipeline = pipeline.flatten({ background: options.opaque }).removeAlpha();
  }
  await pipeline.png().toFile(output);
}

async function writeCircleIcon(input, output, size) {
  mkdirSync(dirname(output), { recursive: true });
  const r = size / 2;
  const mask = Buffer.from(
    `<svg width="${size}" height="${size}"><circle cx="${r}" cy="${r}" r="${r}" fill="#fff"/></svg>`,
  );
  const resized = await sharp(input).resize(size, size).png().toBuffer();
  await sharp(resized)
    .composite([{ input: mask, blend: 'dest-in' }])
    .png()
    .toFile(output);
}

async function main() {
  mkdirSync(assetsDir, { recursive: true });
  mkdirSync(webPublicDir, { recursive: true });
  mkdirSync(adminPublicDir, { recursive: true });

  // 0) Render canonical Option D source PNGs & Web/Admin/Share/MasterBox brand assets
  await sharp(Buffer.from(optionDIconSvg({ withBackground: true })))
    .flatten({ background: '#f0f5fd' })
    .removeAlpha()
    .png()
    .toFile(iconOnly);

  await sharp(Buffer.from(optionDBackgroundSvg()))
    .flatten({ background: '#f0f5fd' })
    .removeAlpha()
    .png()
    .toFile(iconBg);

  // Android adaptive icon foreground scaled safely inside 66/108 circle mask
  await sharp(Buffer.from(optionDIconSvg({ withBackground: false, foregroundSafeScale: 0.74 })))
    .png()
    .toFile(iconFg);

  // Splash anchor (solid #09193D + centered cloud mark, matching AppLaunchSplash.vue frame 0)
  await sharp(Buffer.from(splashSvg())).flatten({ background: '#09193d' }).removeAlpha().png().toFile(splashLight);
  await sharp(Buffer.from(splashSvg())).flatten({ background: '#09193d' }).removeAlpha().png().toFile(splashDark);

  // MasterBox 512x512 customer support avatars
  await writeResized(iconOnly, masterboxSquare, 512, 512, { opaque: '#f0f5fd' });
  await writeCircleIcon(iconOnly, masterboxCircle, 512);

  // Web & Admin Favicons: frameless transparent 32x32 PNG + 180x180 opaque Apple Touch Icon (no drawn outer border)
  const framelessFavBuf = await sharp(Buffer.from(framelessFaviconSvg())).resize(32, 32).png().toBuffer();
  await sharp(framelessFavBuf).png().toFile(resolve(webPublicDir, 'favicon-32x32.png'));
  await sharp(framelessFavBuf).png().toFile(resolve(adminPublicDir, 'favicon-32x32.png'));
  await writeResized(iconOnly, resolve(webPublicDir, 'apple-touch-icon.png'), 180, 180, { opaque: '#f0f5fd' });
  await writeResized(iconOnly, resolve(adminPublicDir, 'apple-touch-icon.png'), 180, 180, { opaque: '#f0f5fd' });

  // Static link-preview cards (web/public/share-square.jpg & share-card.jpg, frameless marks)
  await sharp(Buffer.from(shareSquareSvg())).jpeg({ quality: 90 }).toFile(resolve(webPublicDir, 'share-square.jpg'));
  await sharp(Buffer.from(shareCardSvg())).jpeg({ quality: 90 }).toFile(resolve(webPublicDir, 'share-card.jpg'));

  // 1) iOS Universal 1024x1024 opaque RGB App Icon (no alpha channel per App Store ITMS-90717)
  const iosAssets = resolve(appRoot, 'ios/App/App/Assets.xcassets');
  await writeResized(iconOnly, resolve(iosAssets, 'AppIcon.appiconset/AppIcon-512@2x.png'), 1024, 1024, {
    opaque: '#f0f5fd',
  });

  // 2) iOS Splash imageset (legacy fallback) + SplashMark imageset (transparent anchor mark for LaunchScreen.storyboard)
  const iosSplash = resolve(iosAssets, 'Splash.imageset');
  await writeResized(splashLight, resolve(iosSplash, 'splash-2732x2732.png'), 2732, 2732, { opaque: '#09193d' });
  await writeResized(splashLight, resolve(iosSplash, 'splash-2732x2732-1.png'), 1822, 1822, { opaque: '#09193d' });
  await writeResized(splashLight, resolve(iosSplash, 'splash-2732x2732-2.png'), 911, 911, { opaque: '#09193d' });

  const iosSplashMark = resolve(iosAssets, 'SplashMark.imageset');
  mkdirSync(iosSplashMark, { recursive: true });
  const markSvgBuf = Buffer.from(splashAnchorMarkSvg());
  await sharp(markSvgBuf).resize(108, 91, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toFile(resolve(iosSplashMark, 'splash-mark@1x.png'));
  await sharp(markSvgBuf).resize(216, 183, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toFile(resolve(iosSplashMark, 'splash-mark@2x.png'));
  await sharp(markSvgBuf).resize(324, 274, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toFile(resolve(iosSplashMark, 'splash-mark@3x.png'));
  writeFileSync(
    resolve(iosSplashMark, 'Contents.json'),
    JSON.stringify(
      {
        images: [
          { idiom: 'universal', filename: 'splash-mark@1x.png', scale: '1x' },
          { idiom: 'universal', filename: 'splash-mark@2x.png', scale: '2x' },
          { idiom: 'universal', filename: 'splash-mark@3x.png', scale: '3x' },
        ],
        info: { version: 1, author: 'xcode' },
      },
      null,
      2,
    ) + '\n',
  );

  // 3) Android mipmap launcher icons & adaptive foregrounds
  const androidRes = resolve(appRoot, 'android/app/src/main/res');
  const mipmaps = [
    ['mipmap-mdpi', 48, 108],
    ['mipmap-hdpi', 72, 162],
    ['mipmap-xhdpi', 96, 216],
    ['mipmap-xxhdpi', 144, 324],
    ['mipmap-xxxhdpi', 192, 432],
  ];
  for (const [folder, legacySize, adaptiveSize] of mipmaps) {
    await writeResized(iconOnly, resolve(androidRes, folder, 'ic_launcher.png'), legacySize, legacySize, {
      opaque: '#f0f5fd',
    });
    await writeCircleIcon(iconOnly, resolve(androidRes, folder, 'ic_launcher_round.png'), legacySize);
    await writeResized(iconFg, resolve(androidRes, folder, 'ic_launcher_foreground.png'), adaptiveSize, adaptiveSize);
  }

  // 4) Android portrait & landscape splash screens
  const splashes = [
    ['drawable', 480, 320],
    ['drawable-port-mdpi', 320, 480],
    ['drawable-port-hdpi', 480, 800],
    ['drawable-port-xhdpi', 720, 1280],
    ['drawable-port-xxhdpi', 960, 1600],
    ['drawable-port-xxxhdpi', 1280, 1920],
    ['drawable-land-mdpi', 480, 320],
    ['drawable-land-hdpi', 800, 480],
    ['drawable-land-xhdpi', 1280, 720],
    ['drawable-land-xxhdpi', 1600, 960],
    ['drawable-land-xxxhdpi', 1920, 1280],
  ];
  for (const [folder, w, h] of splashes) {
    await writeResized(splashLight, resolve(androidRes, folder, 'splash.png'), w, h, { opaque: '#09193d' });
  }
  console.log('Generated all Option D native App icons, frameless splash screens, frameless favicons, share cards, and MasterBox avatars.');
}

void main();
