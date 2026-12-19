<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { finishLaunchSplash, launchSplash } from '../boot-warmup';
import { t } from '../i18n';
import { hideNativeSplash, setNativeStatusBar } from '../native';

const CLOUD_BODY =
  'M30.1289 0C23.6396 0 17.9743 3.24391 14.5237 8.13551C6.43779 8.34147 0 14.9323 0 23.0678C0 31.3062 6.6953 38 14.9357 38C15.0387 38 15.1417 38 15.2447 38H29.9743C30.0258 38 30.0774 38 30.1289 38C30.1804 38 30.2319 38 30.2834 38H30.4379C40.7898 37.8455 49.1332 29.4011 49.1332 19C49.1332 8.49595 40.6353 0 30.1289 0ZM13.0816 27.8049L8.9614 26.5176L17.2533 12.3577L21.3735 13.645L13.0816 27.8049ZM16.2232 26.5176L24.5151 12.3577L28.6353 13.645L20.3434 27.8049L16.2232 26.5176ZM37.6482 30.5339L34.9186 32.0786L32.1889 30.5339V27.393L33.7855 26.4661V17.0949L27.5537 27.8049L23.4336 26.5176L31.7254 12.3577L35.8456 13.645H36.1031V26.5176L37.6997 27.4444V30.5339H37.6482Z';
const HEX_JEWEL = 'M33.56 28.16V29.76L34.94 30.56L36.32 29.76V28.16L34.94 27.36L33.56 28.16Z';
const GOLD_RIBBON =
  'M184 712C312 818 586 828 824 622C838 609 854 627 841 644C630 886 326 876 174 726C167 719 175 704 184 712Z';
const RIBBON_GUIDE = 'M174 718 C318 848 612 858 846 630';

interface Particle {
  x: number;
  y: number;
  r: number;
  vy: number;
  phase: number;
  gold: boolean;
}

const route = useRoute();
const rootEl = ref<HTMLElement | null>(null);
const canvasEl = ref<HTMLCanvasElement | null>(null);
const ribbonEl = ref<SVGPathElement | null>(null);
const dotWrapEl = ref<SVGGElement | null>(null);
const sheenEl = ref<SVGRectElement | null>(null);
const starEl = ref<SVGGElement | null>(null);
const lockupEl = ref<HTMLElement | null>(null);
const progressFillEl = ref<HTMLElement | null>(null);
const progressWrapEl = ref<HTMLElement | null>(null);

const exiting = ref(false);
const statusLabel = computed(() => {
  if (launchSplash.timedOut) return '已載入離線快取';
  if (launchSplash.readyToExit || launchSplash.ratio >= 0.99) return '所有分頁已就緒';
  return '正在同步行程與接單池…';
});
const progressPercent = ref(0);

let rafId = 0;
let startMs = 0;
let exitStartMs = 0;
let exitDurationMs = 360;
let nativeSplashHandedOff = false;
let unmounted = false;
let viewW = 1;
let viewH = 1;
let ctx: CanvasRenderingContext2D | null = null;
const particles: Particle[] = [];

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const lerp = (a: number, b: number, tVal: number) => a + (b - a) * tVal;
const easeOutCubic = (tVal: number) => 1 - Math.pow(1 - tVal, 3);
const easeInOutCubic = (tVal: number) => (tVal < 0.5 ? 4 * tVal * tVal * tVal : 1 - Math.pow(-2 * tVal + 2, 3) / 2);
const easeOutBack = (tVal: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(tVal - 1, 3) + c1 * Math.pow(tVal - 1, 2);
};

function seedParticles() {
  particles.length = 0;
  for (let i = 0; i < 40; i++) {
    particles.push({
      x: Math.random(),
      y: Math.random(),
      r: 0.8 + Math.random() * 1.9,
      vy: 0.014 + Math.random() * 0.036,
      phase: Math.random() * Math.PI * 2,
      gold: Math.random() > 0.36,
    });
  }
}

function resizeCanvas() {
  const canvas = canvasEl.value;
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  viewW = Math.max(1, rect.width || window.innerWidth);
  viewH = Math.max(1, rect.height || window.innerHeight);
  canvas.width = Math.round(viewW * dpr);
  canvas.height = Math.round(viewH * dpr);
  ctx = canvas.getContext('2d');
  if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function drawQuadraticPartial(
  c: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  t0: number,
  t1: number,
) {
  const steps = 26;
  c.beginPath();
  for (let i = 0; i <= steps; i++) {
    const u = lerp(t0, t1, i / steps);
    const inv = 1 - u;
    const x = inv * inv * x0 + 2 * inv * u * cx + u * u * x1;
    const y = inv * inv * y0 + 2 * inv * u * cy + u * u * y1;
    if (i === 0) c.moveTo(x, y);
    else c.lineTo(x, y);
  }
  c.stroke();
}

function pointOnQuadratic(x0: number, y0: number, cx: number, cy: number, x1: number, y1: number, u: number) {
  const inv = 1 - u;
  return {
    x: inv * inv * x0 + 2 * inv * u * cx + u * u * x1,
    y: inv * inv * y0 + 2 * inv * u * cy + u * u * y1,
  };
}

function drawHarbourScene(p: number, elapsedSec: number) {
  if (!ctx) return;
  const w = viewW;
  const h = viewH;

  // Deep harbour night-blue anchor base (matches native LaunchScreen / Theme.SplashScreen).
  ctx.fillStyle = '#09193d';
  ctx.fillRect(0, 0, w, h);

  // Soft harbour-blue & jade aurora breathing washes.
  const a1 = 0.28 + Math.sin(elapsedSec * 2.1) * 0.07 + p * 0.26;
  const g1 = ctx.createRadialGradient(w * 0.28, h * 0.24, 10, w * 0.28, h * 0.24, w * 0.95);
  g1.addColorStop(0, `rgba(31, 95, 214, ${a1})`);
  g1.addColorStop(1, 'rgba(31, 95, 214, 0)');
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, w, h);

  const g2 = ctx.createRadialGradient(w * 0.78, h * 0.72, 10, w * 0.78, h * 0.72, w * 0.85);
  g2.addColorStop(0, `rgba(14, 159, 154, ${0.14 + p * 0.34})`);
  g2.addColorStop(1, 'rgba(14, 159, 154, 0)');
  ctx.fillStyle = g2;
  ctx.fillRect(0, 0, w, h);

  // Center atmospheric glow directly behind the 50%/50% emblem anchor.
  const bloom = ctx.createRadialGradient(w * 0.5, h * 0.5, 8, w * 0.5, h * 0.5, w * 0.58);
  bloom.addColorStop(0, `rgba(110, 175, 255, ${0.1 + Math.sin(p * Math.PI) * 0.22})`);
  bloom.addColorStop(1, 'rgba(31, 95, 214, 0)');
  ctx.fillStyle = bloom;
  ctx.fillRect(0, 0, w, h);

  // Three golden cross-border highway light trails converging toward the emblem base.
  const targetX = w * 0.5;
  const targetY = h * 0.5;
  const trails = [
    { x0: -28, y0: h * 0.92, cx: w * 0.14, cy: h * 0.62, x1: targetX + 34, y1: targetY + 18, start: 0.08, end: 0.56, width: 3.2 },
    { x0: w * 0.2, y0: h + 24, cx: w * 0.42, cy: h * 0.72, x1: targetX + 26, y1: targetY + 20, start: 0.14, end: 0.62, width: 2.3 },
    { x0: w + 28, y0: h * 0.85, cx: w * 0.82, cy: h * 0.64, x1: targetX + 38, y1: targetY + 14, start: 0.18, end: 0.66, width: 2.5 },
  ];

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const tr of trails) {
    const tp = clamp01((p - tr.start) / (tr.end - tr.start));
    if (tp <= 0 || tp >= 1) continue;
    const head = easeOutCubic(tp);
    const tail = Math.max(0, head - 0.34);
    const grad = ctx.createLinearGradient(tr.x0, tr.y0, tr.x1, tr.y1);
    grad.addColorStop(0, 'rgba(245, 176, 20, 0)');
    grad.addColorStop(0.55, `rgba(245, 176, 20, ${0.65 * (1 - tp * 0.35)})`);
    grad.addColorStop(1, `rgba(255, 244, 196, ${0.95 * (1 - tp * 0.25)})`);
    ctx.strokeStyle = grad;
    ctx.lineWidth = tr.width;
    ctx.lineCap = 'round';
    drawQuadraticPartial(ctx, tr.x0, tr.y0, tr.cx, tr.cy, tr.x1, tr.y1, tail, head);

    const pt = pointOnQuadratic(tr.x0, tr.y0, tr.cx, tr.cy, tr.x1, tr.y1, head);
    const flare = ctx.createRadialGradient(pt.x, pt.y, 0.5, pt.x, pt.y, 14);
    flare.addColorStop(0, 'rgba(255, 250, 224, 0.96)');
    flare.addColorStop(0.4, 'rgba(245, 176, 20, 0.45)');
    flare.addColorStop(1, 'rgba(245, 176, 20, 0)');
    ctx.fillStyle = flare;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 14, 0, Math.PI * 2);
    ctx.fill();
  }

  // Ambient rising stardust.
  for (const pt of particles) {
    const y = (((pt.y - elapsedSec * pt.vy) % 1) + 1) % 1;
    const x = pt.x + Math.sin(elapsedSec * 1.4 + pt.phase) * 0.015;
    const twinkle = 0.22 + 0.55 * (0.5 + 0.5 * Math.sin(elapsedSec * 3.1 + pt.phase));
    ctx.fillStyle = pt.gold
      ? `rgba(255, 214, 102, ${twinkle * (0.28 + p * 0.48)})`
      : `rgba(173, 216, 255, ${twinkle * 0.38})`;
    ctx.beginPath();
    ctx.arc(x * w, y * h, pt.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function beginExit() {
  if (exiting.value || unmounted) return;
  exiting.value = true;
  exitStartMs = performance.now();
  exitDurationMs = launchSplash.aborted ? 120 : launchSplash.mode === 'compact' ? 260 : 360;
  const keepLight = route.path === '/login' || route.path === '/';
  void setNativeStatusBar(keepLight ? 'light-content' : 'dark-content');
}

function tick(now: number) {
  if (unmounted) return;
  if (!nativeSplashHandedOff) {
    nativeSplashHandedOff = true;
    void setNativeStatusBar('light-content');
    void hideNativeSplash(120);
  }

  const elapsed = now - startMs;
  const elapsedSec = elapsed / 1000;
  const minMs = Math.max(1, launchSplash.minMs || 1_100);
  const actP = launchSplash.readyToExit ? 1 : clamp01(elapsed / minMs);

  drawHarbourScene(actP, elapsedSec);

  // Sync gold ribbon stroke draw, trailing dot pop, specular clip sheen, and star flare.
  const ribP = clamp01((actP - 0.22) / 0.36);
  if (ribbonEl.value) {
    ribbonEl.value.setAttribute('stroke-dashoffset', String(lerp(100, 0, easeOutCubic(ribP))));
  }
  const dotP = clamp01((actP - 0.56) / 0.16);
  if (dotWrapEl.value) {
    dotWrapEl.value.style.opacity = String(dotP);
    dotWrapEl.value.style.transform = `scale(${lerp(0.25, 1, easeOutBack(dotP))})`;
  }
  if (sheenEl.value) {
    const sp = clamp01((actP - 0.42) / 0.32);
    sheenEl.value.setAttribute('x', String(lerp(-28, 66, easeInOutCubic(sp))));
  }
  if (starEl.value) {
    const flp = clamp01((actP - 0.58) / 0.28);
    const flash = Math.sin(flp * Math.PI);
    starEl.value.style.opacity = String(flash);
    starEl.value.style.transform = `scale(${lerp(0.3, 1.35, flash)}) rotate(${flp * 55}deg)`;
  }

  const exitP = exiting.value ? clamp01((now - exitStartMs) / exitDurationMs) : 0;
  const eExit = easeInOutCubic(exitP);

  // Lockup fades in gracefully below the emblem without shifting the 50%/50% mark anchor.
  const wordP = clamp01((actP - 0.26) / 0.26);
  if (lockupEl.value) {
    lockupEl.value.style.opacity = String(easeOutCubic(wordP) * (1 - exitP * 1.4));
    lockupEl.value.style.transform = `translateY(${lerp(10, 0, easeOutCubic(wordP))}px)`;
  }

  // Progress filament blends elapsed timeline with real completed prewarm task ratio.
  const blended = launchSplash.readyToExit ? 1 : Math.min(0.98, Math.max(actP * 0.85, launchSplash.ratio));
  progressPercent.value = Math.round(blended * 100);
  if (progressFillEl.value) {
    progressFillEl.value.style.width = `${progressPercent.value}%`;
  }
  if (progressWrapEl.value) {
    progressWrapEl.value.style.opacity = String(1 - exitP * 1.6);
  }

  // Act 3: lens zoom-through dissolve revealing the prewarmed screen beneath.
  if (exiting.value && rootEl.value) {
    rootEl.value.style.opacity = String(1 - Math.pow(eExit, 1.25));
    rootEl.value.style.transform = `scale(${lerp(1, 1.14, eExit)})`;
    if (exitP >= 1) {
      finishLaunchSplash();
      return;
    }
  }

  rafId = requestAnimationFrame(tick);
}

watch(
  () => launchSplash.readyToExit,
  (ready) => {
    if (ready) beginExit();
  },
);

onMounted(() => {
  seedParticles();
  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);
  startMs = performance.now();
  // Paint frame 0 immediately (pure #09193d anchor, ribbon hidden) before handing off from native splash.
  drawHarbourScene(0, 0);
  if (launchSplash.readyToExit) beginExit();
  rafId = requestAnimationFrame(tick);
});

onBeforeUnmount(() => {
  unmounted = true;
  if (rafId) cancelAnimationFrame(rafId);
  window.removeEventListener('resize', resizeCanvas);
});
</script>

<template>
  <div
    ref="rootEl"
    class="launch-splash"
    :class="{ 'launch-splash--exiting': exiting }"
    role="presentation"
    aria-hidden="true"
  >
    <canvas ref="canvasEl" class="launch-splash__canvas" />

    <!-- Anchor mark sits strictly at viewport (50%, 50%) matching iOS LaunchScreen & Android SplashScreen API -->
    <div class="launch-splash__mark">
      <svg width="108" height="91.38" viewBox="0 0 728 616" fill="none" class="launch-splash__svg">
        <defs>
          <linearGradient id="md-ls-gold" x1="184" y1="738" x2="848" y2="582" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#FFEBA3" stop-opacity="0.34" />
            <stop offset="35%" stop-color="#F5B014" />
            <stop offset="100%" stop-color="#FFB703" />
          </linearGradient>
          <linearGradient id="md-ls-sheen" x1="0" y1="0" x2="1" y2="0.3">
            <stop offset="0%" stop-color="white" stop-opacity="0" />
            <stop offset="50%" stop-color="rgba(255,244,200,0.9)" stop-opacity="0.95" />
            <stop offset="100%" stop-color="white" stop-opacity="0" />
          </linearGradient>
          <clipPath id="md-ls-cloud-clip">
            <path :d="CLOUD_BODY" />
          </clipPath>
          <mask id="md-ls-ribbon-mask" maskUnits="userSpaceOnUse" x="120" y="540" width="760" height="330">
            <path
              ref="ribbonEl"
              :d="RIBBON_GUIDE"
              stroke="white"
              stroke-width="88"
              stroke-linecap="round"
              fill="none"
              pathLength="100"
              stroke-dasharray="100"
              stroke-dashoffset="100"
            />
          </mask>
        </defs>
        <g transform="translate(-160 -212)">
          <g mask="url(#md-ls-ribbon-mask)">
            <path :d="GOLD_RIBBON" fill="url(#md-ls-gold)" />
          </g>
          <g ref="dotWrapEl" style="transform-origin: 858px 578px; opacity: 0">
            <circle cx="858" cy="578" r="22" fill="#FFE27A" />
            <circle cx="858" cy="578" r="36" fill="#FFE27A" fill-opacity="0.28" />
          </g>
          <g transform="translate(212 224) scale(12)">
            <path :d="CLOUD_BODY" fill="#FFFFFF" />
            <g clip-path="url(#md-ls-cloud-clip)">
              <rect ref="sheenEl" x="-28" y="-12" width="16" height="66" transform="rotate(20)" fill="url(#md-ls-sheen)" />
            </g>
            <path :d="HEX_JEWEL" fill="#FFE066" />
            <g ref="starEl" transform="translate(34.94 28.96)" style="opacity: 0; transform-origin: 0 0">
              <path d="M0 -8 L1.1 -1.1 L8 0 L1.1 1.1 L0 8 L-1.1 1.1 L-8 0 L-1.1 -1.1 Z" fill="#FFF8DC" />
            </g>
          </g>
        </g>
      </svg>
    </div>

    <div ref="lockupEl" class="launch-splash__lockup" style="opacity: 0">
      <div class="launch-splash__title">MasterDriver</div>
      <div class="launch-splash__sub">{{ t('跨境司機幫 · 派單 · 接單 · 獲客') }}</div>
      <div class="launch-splash__pill">
        <span class="launch-splash__pill-dot" />
        <span>{{ t(statusLabel) }}</span>
      </div>
    </div>

    <div ref="progressWrapEl" class="launch-splash__progress">
      <div class="launch-splash__track">
        <div ref="progressFillEl" class="launch-splash__fill" />
      </div>
      <div class="launch-splash__prog-text">{{ t(statusLabel) }} · {{ progressPercent }}%</div>
    </div>
  </div>
</template>

<style scoped>
.launch-splash {
  position: fixed;
  inset: 0;
  z-index: 9999;
  overflow: hidden;
  background: #09193d;
  will-change: transform, opacity;
  transform-origin: 50% 50%;
}
.launch-splash--exiting {
  pointer-events: none;
}
.launch-splash__canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
}
.launch-splash__mark {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 108px;
  height: 91.38px;
  transform: translate(-50%, -50%);
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}
.launch-splash__svg {
  overflow: visible;
  display: block;
}
.launch-splash__lockup {
  position: absolute;
  left: 0;
  right: 0;
  top: calc(50% + 58px);
  text-align: center;
  padding: 0 24px;
  pointer-events: none;
  will-change: transform, opacity;
}
.launch-splash__title {
  color: #ffffff;
  font-size: 24px;
  font-weight: 800;
  letter-spacing: 0.04em;
  line-height: 1.15;
}
.launch-splash__sub {
  margin-top: 6px;
  color: rgba(255, 255, 255, 0.86);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.22em;
  padding-left: 0.22em;
}
.launch-splash__pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-top: 14px;
  padding: 5px 12px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.13);
  border: 1px solid rgba(255, 255, 255, 0.2);
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.02em;
}
.launch-splash__pill-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #ffe27a;
}
.launch-splash__progress {
  position: absolute;
  left: 40px;
  right: 40px;
  bottom: calc(36px + env(safe-area-inset-bottom, 0px));
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  pointer-events: none;
}
.launch-splash__track {
  width: 100%;
  max-width: 280px;
  height: 2.5px;
  border-radius: 999px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.16);
}
.launch-splash__fill {
  height: 100%;
  width: 0%;
  border-radius: 999px;
  background: linear-gradient(90deg, #f5b014, #ffe28a, #0e9f9a);
  will-change: width;
}
.launch-splash__prog-text {
  color: rgba(255, 255, 255, 0.82);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  font-variant-numeric: tabular-nums;
}
</style>
