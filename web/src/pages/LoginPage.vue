<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import mark from '../assets/brand/masterdriver-mark-light.svg';
import AppDownloadBanner from '../components/AppDownloadBanner.vue';
import AppIcon from '../components/AppIcon.vue';
import SignInForm from '../components/SignInForm.vue';
import { language, setLanguage, t } from '../i18n';
import { isNativeApp } from '../native';

// #3b7de6 is the exact top-bar hex verified in iOS 26 Safari (see BrandPanel.vue, commit f6eaee0)
// so Safari paints its status bar & Dynamic Island region in the exact same blue with white icons.
const STAGE_TOP_HEX = '#3b7de6';
const SHEET_HEX = '#ffffff';
const TAKE_COLOUR_MS = 850;

const FEATURES = ['一單多群同步', '車費直接收付', '專屬客源名片'];

const route = useRoute();
const router = useRouter();
const sent = ref(false);

// Only show a back button when a web visitor stepped in from a public page (such as / or /guide).
const previous = typeof window !== 'undefined' ? ((window.history.state as { back?: unknown } | null)?.back ?? null) : null;
const backPath = typeof previous === 'string' ? previous.split(/[?#]/)[0] : null;
const canBackToSite = Boolean(backPath && !backPath.startsWith('/app') && backPath !== '/login');

// Top & bottom zero-seam safe-area sync:
// 1. Bottom safe area: html.login-viewport sets html/body background to pure #ffffff (removing base.css's
//    #edf2f7 grey wash while on /login), so Safari's bottom safe area & home-indicator region match the
//    white sheet with zero grey tint or seam.
// 2. Top safe area: Safari samples a `position: fixed; top: 0` bar at the exact moment it is inserted into
//    the DOM. Mounting from false -> requestAnimationFrame(true) guarantees fresh sampling on both full
//    navigation and HMR updates; it turns transparent once sampled and unmounts if scrolled off-screen.
const stageEl = ref<HTMLElement | null>(null);
const stageShown = ref(false);
const statusPainted = ref(true);
let scrollFrame = 0;
let mountFrame = 0;
let fadeTimer: ReturnType<typeof setTimeout> | undefined;
let originalThemeColor: string | null = null;

function setThemeColor(color: string) {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', color);
}

function updateStageVisibility(visible: boolean) {
  if (visible === stageShown.value) return;
  stageShown.value = visible;
  clearTimeout(fadeTimer);
  setThemeColor(visible ? STAGE_TOP_HEX : SHEET_HEX);
  if (!visible) return;
  statusPainted.value = true;
  fadeTimer = setTimeout(() => (statusPainted.value = false), TAKE_COLOUR_MS);
}

function measureStage() {
  scrollFrame = 0;
  updateStageVisibility((stageEl.value?.getBoundingClientRect().bottom ?? 0) > 0);
}

function onScroll() {
  if (!scrollFrame) scrollFrame = requestAnimationFrame(measureStage);
}

onMounted(() => {
  document.documentElement.classList.add('login-viewport');
  originalThemeColor = document.querySelector('meta[name="theme-color"]')?.getAttribute('content') ?? '#1f5fd6';
  setThemeColor(STAGE_TOP_HEX);
  mountFrame = requestAnimationFrame(() => {
    measureStage();
  });
  window.addEventListener('scroll', onScroll, { passive: true });
});

onBeforeUnmount(() => {
  document.documentElement.classList.remove('login-viewport');
  window.removeEventListener('scroll', onScroll);
  if (scrollFrame) cancelAnimationFrame(scrollFrame);
  if (mountFrame) cancelAnimationFrame(mountFrame);
  clearTimeout(fadeTimer);
  if (originalThemeColor) setThemeColor(originalThemeColor);
});

function goBack() {
  router.back();
}

function done() {
  const next = typeof route.query.next === 'string' && route.query.next.startsWith('/') ? route.query.next : '/app';
  void router.replace(next);
}
</script>

<template>
  <div v-if="stageShown" class="login-status" :class="{ 'login-status--clear': !statusPainted }" aria-hidden="true"></div>

  <div class="login">
    <div class="login__stage-wrap">
      <!-- Pull-down overscroll above the top edge stays continuous #3b7de6, never showing white. -->
      <div class="login__above" aria-hidden="true"></div>

      <section ref="stageEl" class="login__stage">
        <header class="login__top">
          <div>
            <button v-if="canBackToSite" class="login__top-btn" type="button" @click="goBack">
              <AppIcon name="back" :size="19" />
              <span>{{ t('返回') }}</span>
            </button>
          </div>

          <div class="login__top-right">
            <div class="login__lang" role="group" :aria-label="t('介面語言')">
              <button type="button" :aria-pressed="language === 'zh-Hant'" @click="setLanguage('zh-Hant')">繁</button>
              <button type="button" :aria-pressed="language === 'zh-Hans'" @click="setLanguage('zh-Hans')">简</button>
            </div>
            <RouterLink class="login__top-btn" to="/support">
              <AppIcon name="chat" :size="15" />
              <span>{{ t('客服') }}</span>
            </RouterLink>
          </div>
        </header>

        <div class="login__brand">
          <div class="login__emblem" aria-hidden="true">
            <img :src="mark" alt="" />
          </div>
          <div class="login__title-block">
            <strong>MasterDriver</strong>
            <div class="login__meta-row">
              <span class="login__en">{{ t('司機幫') }}</span>
              <span class="login__plates" :aria-label="t('香港、內地、澳門跨境')">
                <b class="login__plate login__plate--hk">{{ t('港') }}</b>
                <b class="login__plate login__plate--black">{{ t('粵・澳') }}</b>
              </span>
            </div>
          </div>
        </div>
      </section>
    </div>

    <main class="login__sheet">
      <div class="login__sheet-body">
        <header class="login__heading">
          <h1>{{ sent ? t('輸入驗證碼') : t('手機號碼登入') }}</h1>
          <p>{{ sent ? t('請輸入簡訊收到的 6 位數字驗證碼') : t(isNativeApp ? '新號碼驗證後自動建立帳號' : '選擇所屬地區，新號碼驗證後自動建立帳號') }}</p>
        </header>

        <SignInForm @step="sent = $event" @signed-in="done" />
        <AppDownloadBanner class="login__download" />
      </div>

      <footer class="login__foot">
        <ul class="login__pillars" aria-hidden="true">
          <li v-for="item in FEATURES" :key="item">{{ t(item) }}</li>
        </ul>
        <p class="login__legal">
          {{ t('登入即表示你同意') }}<RouterLink to="/legal/terms">{{ t('服務條款') }}</RouterLink>{{ t('和') }}<RouterLink to="/legal/privacy">{{ t('私隱政策') }}</RouterLink>
        </p>
      </footer>
    </main>
  </div>
</template>

<style>
/* Zero bottom safe-area seam: while on /login, html and body match the white sheet (#ffffff) instead of #edf2f7,
   and mobile screens up to 520px (e.g. 440px iPhone Pro Max) span edge-to-edge with no 5px side margins. */
html.login-viewport,
html.login-viewport body {
  background: #ffffff !important;
}
@media (max-width: 520px) {
  html.login-viewport #app {
    max-width: none;
  }
}
</style>

<style scoped>
.login__sheet-body .login__download {
  margin: var(--space-lg) 0 0;
}
.login-status,
.login {
  --login-stage-top: #3b7de6;
}
.login-status {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: 20;
  height: 10px;
  background: var(--login-stage-top);
  pointer-events: none;
}
.login-status--clear {
  background: transparent;
}

.login {
  --login-pad-left: max(var(--space-xl), calc(var(--space-lg) + env(safe-area-inset-left, 0px)));
  --login-pad-right: max(var(--space-xl), calc(var(--space-lg) + env(safe-area-inset-right, 0px)));
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  min-height: 100svh;
  min-height: 100dvh;
}

/* Upper stage: top edge is flat #3b7de6 so Safari's #3b7de6 top bar meets it with zero seam. */
.login__stage-wrap {
  position: relative;
}
.login__above {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 100%;
  height: 100vh;
  background: var(--login-stage-top);
  pointer-events: none;
}
.login__stage {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 20px;
  padding: calc(14px + env(safe-area-inset-top, 0px)) var(--login-pad-right) 54px var(--login-pad-left);
  color: var(--color-on-primary);
  overflow: hidden;
  background:
    linear-gradient(180deg, var(--login-stage-top) 0, var(--login-stage-top) 14px, rgba(59, 125, 230, 0) 76px),
    radial-gradient(80% 90% at 95% 95%, rgba(14, 159, 154, 0.45), transparent 66%),
    linear-gradient(135deg, var(--login-stage-top) 0%, #2768dc 52%, #18a5a0 100%);
}
/* Wholly inside the stage (top >= 18px) so nothing clips against the status bar seam. */
.login__stage::before,
.login__stage::after {
  content: '';
  position: absolute;
  border-radius: 50%;
  pointer-events: none;
}
.login__stage::before {
  width: 220px;
  height: 220px;
  top: 18px;
  right: -76px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: radial-gradient(circle, rgba(255, 255, 255, 0.12) 0%, rgba(255, 255, 255, 0.02) 70%);
}
.login__stage::after {
  width: 124px;
  height: 124px;
  top: 66px;
  right: -28px;
  border: 1px solid rgba(255, 255, 255, 0.16);
}

/* Stage top bar */
.login__top {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-sm);
  min-height: 34px;
  max-width: 430px;
  width: 100%;
  margin: 0 auto;
}
.login__top-right {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
}
.login__top-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 32px;
  padding: 0 12px;
  border: 1px solid rgba(255, 255, 255, 0.26);
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.16);
  color: var(--color-on-primary);
  font: inherit;
  font-size: var(--font-caption);
  font-weight: 600;
  cursor: pointer;
}
.login__top-btn:active {
  background: rgba(255, 255, 255, 0.26);
}
.login__lang {
  display: inline-flex;
  padding: 2px;
  border: 1px solid rgba(255, 255, 255, 0.26);
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.14);
}
.login__lang button {
  min-width: 30px;
  min-height: 28px;
  padding: 0 9px;
  border: none;
  border-radius: var(--radius-pill);
  background: transparent;
  color: rgba(255, 255, 255, 0.88);
  font: inherit;
  font-size: var(--font-caption);
  font-weight: 700;
  cursor: pointer;
}
.login__lang button[aria-pressed='true'] {
  background: var(--color-surface);
  color: var(--color-primary-dark);
}

/* Brand lockup */
.login__brand {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 14px;
  max-width: 430px;
  width: 100%;
  margin: 0 auto;
}
.login__emblem {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.login__emblem img {
  display: block;
  width: 54px;
  height: auto;
}
.login__title-block {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.login__title-block strong {
  font-size: 24px;
  font-weight: 800;
  letter-spacing: 0.015em;
  line-height: 1.15;
}
.login__meta-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-sm);
}
.login__en {
  font-size: 13.5px;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: rgba(255, 255, 255, 0.9);
}
.login__plates {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.login__plate {
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.04em;
  line-height: 1.35;
}
.login__plate--hk {
  background: var(--plate-gold);
  color: #171717;
  box-shadow: inset 0 0 0 1px rgba(23, 23, 23, 0.42);
}
.login__plate--black {
  background: #101826;
  color: var(--color-on-primary);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.68);
}

/* Lower rounded sheet: pure #ffffff meeting html/body #ffffff seamlessly at the bottom safe area. */
.login__sheet {
  position: relative;
  z-index: 2;
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: var(--space-xl);
  margin-top: -26px;
  padding: 30px var(--login-pad-right) calc(20px + var(--safe-bottom)) var(--login-pad-left);
  border-radius: 26px 26px 0 0;
  background: var(--color-surface);
  box-shadow: 0 -8px 24px rgba(16, 40, 84, 0.12);
}
.login__sheet-body,
.login__foot {
  max-width: 430px;
  width: 100%;
  margin: 0 auto;
}
.login__sheet-body {
  display: flex;
  flex-direction: column;
  gap: 22px;
  animation: sheet-rise 0.3s ease-out both;
}
@keyframes sheet-rise {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  .login__sheet-body {
    animation: none;
  }
}
.login__heading h1 {
  margin: 0 0 5px;
  font-size: 24px;
  font-weight: 800;
  color: var(--color-text);
  letter-spacing: 0.01em;
}
.login__heading p {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: var(--font-caption);
  line-height: 1.5;
}

/* Quiet bottom capability strip & legal terms */
.login__foot {
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
  padding-top: var(--space-sm);
}
.login__pillars {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  margin: 0;
  padding: 0;
  list-style: none;
  color: var(--color-text-muted);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.02em;
}
.login__pillars li + li::before {
  content: '';
  display: inline-block;
  width: 1px;
  height: 10px;
  margin: 0 10px;
  vertical-align: -1px;
  background: var(--color-divider);
}
.login__legal {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-caption);
  line-height: 1.6;
  text-align: center;
}
.login__legal a {
  margin: 0 2px;
  font-weight: 600;
}

@media (max-width: 359px) {
  .login {
    --login-pad-left: max(var(--space-lg), env(safe-area-inset-left, 0px));
    --login-pad-right: max(var(--space-lg), env(safe-area-inset-right, 0px));
  }
  .login__title-block strong {
    font-size: 21px;
  }
  .login__heading h1 {
    font-size: 21px;
  }
}
</style>
