import { createRequire } from 'node:module';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(here, '..');
const repoRoot = resolve(appRoot, '..');
const requireFromRoot = createRequire(resolve(repoRoot, 'package.json'));
const sharp = requireFromRoot('sharp');

const assetsDir = resolve(appRoot, 'assets');
const iconOnly = resolve(assetsDir, 'icon-only.png');
const iconFg = resolve(assetsDir, 'icon-foreground.png');
const splashLight = resolve(assetsDir, 'splash.png');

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
  if (!existsSync(iconOnly) || !existsSync(iconFg) || !existsSync(splashLight)) {
    throw new Error('Missing source PNGs in app/assets/ (expected icon-only.png, icon-foreground.png, splash.png)');
  }

  // 1) iOS Universal 1024x1024 opaque RGB App Icon (no alpha channel per App Store ITMS-90717)
  const iosAssets = resolve(appRoot, 'ios/App/App/Assets.xcassets');
  await writeResized(iconOnly, resolve(iosAssets, 'AppIcon.appiconset/AppIcon-512@2x.png'), 1024, 1024, {
    opaque: '#1f5fd6',
  });

  // 2) iOS Splash imageset (3x: 2732, 2x: 1822, 1x: 911)
  const iosSplash = resolve(iosAssets, 'Splash.imageset');
  await writeResized(splashLight, resolve(iosSplash, 'splash-2732x2732.png'), 2732, 2732, { opaque: '#1f5fd6' });
  await writeResized(splashLight, resolve(iosSplash, 'splash-2732x2732-1.png'), 1822, 1822, { opaque: '#1f5fd6' });
  await writeResized(splashLight, resolve(iosSplash, 'splash-2732x2732-2.png'), 911, 911, { opaque: '#1f5fd6' });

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
    await writeResized(iconOnly, resolve(androidRes, folder, 'ic_launcher.png'), legacySize, legacySize);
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
    await writeResized(splashLight, resolve(androidRes, folder, 'splash.png'), w, h, { opaque: '#1f5fd6' });
  }
  console.log('Generated all iOS and Android icons and splash screens.');
}

void main();
