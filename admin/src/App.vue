<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ROLE_LABEL, session, type AdminRole } from './api';
import brandMark from './assets/masterdriver-mark-light.svg';
import FeedbackLayer from './components/FeedbackLayer.vue';
import { COPYRIGHT } from './copyright';

const route = useRoute();
const router = useRouter();

type IconName =
  | 'dashboard'
  | 'orders'
  | 'users'
  | 'leads'
  | 'guides'
  | 'outreach'
  | 'releases'
  | 'billing'
  | 'site'
  | 'sms'
  | 'security'
  | 'monitor'
  | 'accounts'
  | 'audit'
  | 'password'
  | 'logout';

interface NavLink {
  to: string;
  label: string;
  icon: IconName;
  roles?: AdminRole[];
}
interface NavGroup {
  label: string;
  items: NavLink[];
}

const WRITE: AdminRole[] = ['SUPER_ADMIN', 'OPERATOR'];

// 16×16 stroke icons matching one visual weight (1.7px, round caps/joins).
const ICON_PATHS: Record<IconName, string> = {
  dashboard: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  orders: '<path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M9 12h6M9 16h4"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  leads: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  guides: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
  outreach: '<path d="M3 11l18-5v12L3 13v-2z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
  releases: '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M12 18h.01M12 8v5M9.5 10.5L12 8l2.5 2.5"/>',
  billing: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M6 15h4"/>',
  site: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  sms: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 9h8M8 13h5"/>',
  security: '<path d="M12 2l7 4v6c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6l7-4z"/><path d="M9.5 12l1.8 1.8L15 10"/>',
  monitor: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  accounts: '<path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z"/><path d="M4 20a8 8 0 0 1 13.4-5.9"/><path d="M19 16v5M16.5 18.5h5"/>',
  audit: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  password: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5M21 12H9"/>',
};

const NAV: (NavLink | NavGroup)[] = [
  { to: '/', label: '總覽', icon: 'dashboard' },
  {
    label: '業務與用戶',
    items: [
      { to: '/orders', label: '訂單', icon: 'orders' },
      { to: '/users', label: '用戶與司機', icon: 'users' },
      { to: '/leads', label: '潛在客戶', icon: 'leads' },
      { to: '/guides', label: '教學連結', icon: 'guides', roles: ['SALES'] },
    ],
  },
  {
    label: '營運與發佈',
    items: [
      { to: '/outreach', label: '司機端觸達', icon: 'outreach', roles: WRITE },
      { to: '/app-releases', label: 'App 版本發佈', icon: 'releases', roles: WRITE },
      { to: '/billing', label: '收費與方案', icon: 'billing', roles: WRITE },
    ],
  },
  {
    label: '系統配置',
    items: [
      { to: '/settings/site', label: '品牌與網站', icon: 'site', roles: WRITE },
      { to: '/settings/login', label: '簡訊與登入', icon: 'sms', roles: WRITE },
      { to: '/settings/security', label: '安全與通道', icon: 'security', roles: WRITE },
      { to: '/observability', label: '系統監控', icon: 'monitor', roles: WRITE },
      { to: '/accounts', label: '後台帳號', icon: 'accounts', roles: ['SUPER_ADMIN'] },
      { to: '/audit', label: '操作紀錄', icon: 'audit', roles: ['SUPER_ADMIN'] },
    ],
  },
];

const allowed = (item: NavLink) => !item.roles || (session.admin && item.roles.includes(session.admin.role));
const nav = computed(() =>
  NAV.map((entry) => ('items' in entry ? { ...entry, items: entry.items.filter(allowed) } : entry)).filter((entry) =>
    'items' in entry ? entry.items.length > 0 : allowed(entry),
  ),
);
const isActive = (to: string) => (to === '/' ? route.path === '/' : route.path === to || route.path.startsWith(`${to}/`));

const section = computed(() => {
  for (const entry of NAV) {
    if ('items' in entry && entry.items.some((item) => isActive(item.to))) return entry.label;
  }
  return '管理控制台';
});

const adminInitial = computed(() => (session.admin?.displayName || session.admin?.username || 'A').slice(0, 1).toUpperCase());

watch(
  () => session.admin,
  (admin) => {
    if (session.checked && !admin && !route.meta.public) {
      void router.replace({ path: '/login', query: { next: route.fullPath } });
    }
  },
);

const mobileNavOpen = ref(false);
watch(
  () => route.path,
  () => {
    mobileNavOpen.value = false;
  },
);

async function logout() {
  await api('POST', '/auth/logout').catch(() => undefined);
  session.admin = null;
  await router.push('/login');
}
</script>

<template>
  <div v-if="session.admin && !route.meta.public" class="admin-shell">
    <aside class="admin-shell__side" :class="{ 'admin-shell__side--open': mobileNavOpen }">
      <div class="admin-shell__brand">
        <span class="admin-shell__brand-badge" aria-hidden="true"><img :src="brandMark" alt="" /></span>
        <div class="admin-shell__brand-text">
          <strong>MasterDriver</strong>
          <span>司機幫｜平台後台</span>
        </div>
      </div>

      <button
        type="button"
        class="admin-shell__toggle"
        :aria-expanded="mobileNavOpen ? 'true' : 'false'"
        aria-controls="admin-navigation"
        :aria-label="mobileNavOpen ? '關閉選單' : '開啟選單'"
        @click="mobileNavOpen = !mobileNavOpen"
      >
        <span aria-hidden="true"></span>
      </button>

      <nav id="admin-navigation" class="admin-shell__nav">
        <template v-for="entry in nav" :key="entry.label">
          <div v-if="'items' in entry" class="admin-shell__group">
            <div class="admin-shell__group-label">{{ entry.label }}</div>
            <div class="admin-shell__group-items">
              <RouterLink v-for="item in entry.items" :key="item.to" :to="item.to" :class="{ active: isActive(item.to) }">
                <svg class="admin-shell__icon" viewBox="0 0 24 24" aria-hidden="true" v-html="ICON_PATHS[item.icon]"></svg>
                <span>{{ item.label }}</span>
              </RouterLink>
            </div>
          </div>
          <RouterLink v-else :to="entry.to" :class="{ active: isActive(entry.to) }">
            <svg class="admin-shell__icon" viewBox="0 0 24 24" aria-hidden="true" v-html="ICON_PATHS[entry.icon]"></svg>
            <span>{{ entry.label }}</span>
          </RouterLink>
        </template>
        <RouterLink to="/password" class="admin-shell__mobile-only" :class="{ active: isActive('/password') }">
          <svg class="admin-shell__icon" viewBox="0 0 24 24" aria-hidden="true" v-html="ICON_PATHS.password"></svg>
          <span>修改密碼</span>
        </RouterLink>
        <button type="button" class="admin-shell__mobile-only" @click="logout">
          <svg class="admin-shell__icon" viewBox="0 0 24 24" aria-hidden="true" v-html="ICON_PATHS.logout"></svg>
          <span>登出</span>
        </button>
      </nav>

      <div class="admin-shell__footer">
        <div class="admin-shell__me">
          <span class="admin-shell__avatar" aria-hidden="true">{{ adminInitial }}</span>
          <div class="admin-shell__me-text">
            <b>{{ session.admin.displayName }}</b>
            <span class="admin-shell__role-pill">{{ ROLE_LABEL[session.admin.role] }}</span>
          </div>
        </div>
        <div class="admin-shell__account">
          <RouterLink to="/password" :class="{ active: isActive('/password') }">
            <svg class="admin-shell__icon" viewBox="0 0 24 24" aria-hidden="true" v-html="ICON_PATHS.password"></svg>
            <span>修改密碼</span>
          </RouterLink>
          <button type="button" @click="logout">
            <svg class="admin-shell__icon" viewBox="0 0 24 24" aria-hidden="true" v-html="ICON_PATHS.logout"></svg>
            <span>登出</span>
          </button>
        </div>
      </div>
    </aside>

    <main class="admin-shell__main">
      <div v-if="!route.meta.detail" class="admin-shell__section-row">
        <span class="admin-shell__section-pill">{{ section }}</span>
      </div>
      <RouterView :key="route.path" />
    </main>
  </div>
  <template v-else-if="route.meta.public">
    <RouterView />
    <footer class="admin-shell__copyright">{{ COPYRIGHT }}</footer>
  </template>
  <FeedbackLayer />
</template>

<style scoped>
.admin-shell {
  display: flex;
  min-height: 100vh;
  background:
    radial-gradient(circle at 12% 0%, rgba(23, 105, 224, 0.045), transparent 34%),
    radial-gradient(circle at 92% 4%, rgba(19, 112, 68, 0.03), transparent 28%),
    #f4f7fc;
}

.admin-shell__side {
  position: sticky;
  top: 0;
  display: flex;
  flex: 0 0 244px;
  flex-direction: column;
  width: 244px;
  height: 100vh;
  padding: 20px 14px 16px;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  color: #fff;
  background: linear-gradient(175deg, #0f1e33 0%, #152b47 52%, #1b3658 100%);
  border-right: 1px solid rgba(255, 255, 255, 0.06);
  box-shadow: 4px 0 24px rgba(15, 23, 42, 0.08);
}

.admin-shell__brand {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 4px 10px 16px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}

.admin-shell__brand-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  flex-shrink: 0;
  padding: 5px;
  border-radius: 11px;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.12);
}

.admin-shell__brand-badge img {
  display: block;
  width: 100%;
  height: auto;
}

.admin-shell__brand-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.admin-shell__brand strong {
  font-size: 16px;
  font-weight: 750;
  letter-spacing: -0.01em;
}

.admin-shell__brand span {
  color: rgba(196, 212, 232, 0.78);
  font-size: 11px;
}

.admin-shell__toggle {
  display: none;
}

.admin-shell__nav {
  display: grid;
  gap: 2px;
  margin-top: 14px;
}

.admin-shell__nav a,
.admin-shell__nav button,
.admin-shell__account a,
.admin-shell__account button {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 9px 12px;
  border: 1px solid transparent;
  border-radius: 10px;
  color: rgba(208, 222, 240, 0.86);
  background: transparent;
  font-size: 13.5px;
  font-weight: 500;
  line-height: 1.25;
  text-align: left;
  text-decoration: none;
  transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}

.admin-shell__icon {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: 0.86;
}

.admin-shell__nav a:hover,
.admin-shell__nav button:hover,
.admin-shell__account a:hover,
.admin-shell__account button:hover {
  color: #fff;
  background: rgba(255, 255, 255, 0.08);
  text-decoration: none;
}

.admin-shell__nav a.active,
.admin-shell__account a.active {
  color: #fff;
  background: linear-gradient(90deg, rgba(48, 126, 240, 0.34), rgba(48, 126, 240, 0.14));
  border-color: rgba(96, 165, 250, 0.28);
  font-weight: 650;
}

.admin-shell__nav a.active::before,
.admin-shell__account a.active::before {
  content: '';
  position: absolute;
  left: -14px;
  top: 8px;
  bottom: 8px;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: #60a5fa;
}

.admin-shell__nav a.active .admin-shell__icon,
.admin-shell__account a.active .admin-shell__icon {
  color: #93c5fd;
  opacity: 1;
}

.admin-shell__group {
  margin-top: 14px;
  padding-top: 10px;
  border-top: 1px solid rgba(255, 255, 255, 0.06);
}

.admin-shell__group-label {
  padding: 0 12px 6px;
  color: rgba(163, 184, 212, 0.7);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
}

.admin-shell__group-items {
  display: grid;
  gap: 2px;
}

.admin-shell__mobile-only {
  display: none !important;
}

.admin-shell__footer {
  margin-top: auto;
  padding-top: 14px;
}

.admin-shell__me {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 10px;
  margin-bottom: 6px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.08);
}

.admin-shell__avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  border-radius: 50%;
  background: linear-gradient(135deg, #2563eb, #3b82f6);
  color: #fff;
  font-size: 13px;
  font-weight: 700;
}

.admin-shell__me-text {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.admin-shell__me-text b {
  font-size: 13px;
  font-weight: 650;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.admin-shell__role-pill {
  display: inline-block;
  width: fit-content;
  padding: 1px 7px;
  border-radius: 999px;
  background: rgba(147, 197, 253, 0.16);
  color: #bfdbfe;
  font-size: 10.5px;
  font-weight: 600;
}

.admin-shell__account {
  display: grid;
  gap: 2px;
}

.admin-shell__main {
  flex: 1 1 auto;
  width: min(100%, var(--admin-content-max-width));
  min-width: 0;
  padding: 28px 36px 48px;
}

.admin-shell__section-row {
  margin-bottom: 10px;
}

.admin-shell__section-pill {
  display: inline-flex;
  align-items: center;
  padding: 3px 10px;
  border-radius: 999px;
  background: #e8f0fc;
  color: #245687;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.06em;
}

.admin-shell__copyright {
  position: fixed;
  right: 0;
  bottom: 16px;
  left: 0;
  color: rgba(255, 255, 255, 0.55);
  font-size: var(--font-caption);
  text-align: center;
}

@media (max-width: 1100px) {
  .admin-shell__side {
    flex-basis: 216px;
    width: 216px;
  }

  .admin-shell__main {
    padding: 24px 22px 40px;
  }
}

@media (max-width: 700px) {
  .admin-shell {
    flex-direction: column;
  }

  .admin-shell__side {
    position: sticky;
    z-index: 20;
    flex: 0 0 auto;
    width: 100%;
    height: auto;
    padding: max(10px, env(safe-area-inset-top)) 14px 10px;
    overflow: visible;
    border-right: 0;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  }

  .admin-shell__footer {
    display: none;
  }

  .admin-shell__side--open {
    box-shadow: 0 12px 28px rgb(15 23 42 / 18%);
  }

  .admin-shell__brand {
    min-height: 44px;
    padding: 2px 150px 2px 2px;
    border-bottom: 0;
  }

  .admin-shell__brand-badge {
    width: 34px;
    height: 34px;
  }

  .admin-shell__brand strong {
    font-size: 15px;
  }

  .admin-shell__toggle {
    position: absolute;
    z-index: 22;
    top: calc(max(10px, env(safe-area-inset-top)) + 22px);
    right: 10px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 38px;
    height: 38px;
    padding: 0;
    transform: translateY(-50%);
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 10px;
    color: #fff;
    background: rgba(255, 255, 255, 0.08);
  }

  .admin-shell__toggle span {
    position: relative;
    display: block;
    width: 18px;
    height: 14px;
  }

  .admin-shell__toggle span::before {
    content: '';
    position: absolute;
    top: 1px;
    left: 0;
    width: 18px;
    height: 2px;
    border-radius: 999px;
    background: currentColor;
    box-shadow: 0 5px 0 currentColor, 0 10px 0 currentColor;
  }

  .admin-shell__nav {
    display: none;
  }

  .admin-shell__side--open .admin-shell__nav {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
    margin-top: 12px;
    padding-top: 12px;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
  }

  .admin-shell__group,
  .admin-shell__group-items {
    display: contents;
  }

  .admin-shell__group-label {
    display: none;
  }

  .admin-shell__nav a,
  .admin-shell__nav button {
    padding: 9px 10px;
    border-radius: 10px;
    font-size: 13px;
  }

  .admin-shell__nav a.active::before {
    display: none;
  }

  .admin-shell__mobile-only {
    display: flex !important;
  }

  .admin-shell__main {
    width: 100%;
    padding: 20px 14px 40px;
  }
}
</style>
