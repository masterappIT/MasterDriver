import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import { api, session, type AdminAccount, type AdminRole } from './api';

declare module 'vue-router' {
  interface RouteMeta {
    title?: string;
    roles?: AdminRole[];
    public?: boolean;
    /** A detail page: its 返回 link stands where a list page names its section. */
    detail?: boolean;
  }
}

const WRITE: AdminRole[] = ['SUPER_ADMIN', 'OPERATOR'];

const routes: RouteRecordRaw[] = [
  { path: '/login', component: () => import('./pages/LoginPage.vue'), meta: { public: true, title: '登入' } },
  { path: '/', component: () => import('./pages/DashboardPage.vue'), meta: { title: '總覽' } },

  // 業務與用戶
  { path: '/orders', component: () => import('./pages/OrdersPage.vue'), meta: { title: '訂單' } },
  { path: '/orders/:id', component: () => import('./pages/OrderDetailPage.vue'), meta: { title: '訂單詳情', detail: true } },
  { path: '/users', component: () => import('./pages/UsersPage.vue'), meta: { title: '用戶與司機' } },
  { path: '/users/:id', redirect: (to) => ({ path: '/users', query: { open: String(to.params.id) } }) },
  { path: '/leads', component: () => import('./pages/LeadsPage.vue'), meta: { title: '潛在客戶' } },
  {
    path: '/guides',
    component: () => import('./pages/GuideLinksPage.vue'),
    meta: { title: '教學連結' },
    beforeEnter: () => (session.admin && WRITE.includes(session.admin.role) ? { path: '/outreach', query: { tab: 'guides' } } : true),
  },

  // 營運與發佈
  { path: '/outreach', component: () => import('./pages/OutreachPage.vue'), meta: { title: '司機端觸達', roles: WRITE } },
  { path: '/app-releases', component: () => import('./pages/AppReleasesPage.vue'), meta: { title: 'App 版本發佈', roles: WRITE } },
  { path: '/billing', component: () => import('./pages/BillingPage.vue'), meta: { title: '收費與方案', roles: WRITE } },

  // 系統配置
  { path: '/settings/site', component: () => import('./pages/SiteSettingsPage.vue'), meta: { title: '品牌與網站', roles: WRITE } },
  { path: '/settings/login', component: () => import('./pages/LoginSettingsPage.vue'), meta: { title: '簡訊與登入', roles: WRITE } },
  { path: '/settings/security', component: () => import('./pages/SecurityChannelsPage.vue'), meta: { title: '安全與通道', roles: WRITE } },
  { path: '/observability', component: () => import('./pages/ObservabilityPage.vue'), meta: { title: '系統監控', roles: WRITE } },
  { path: '/accounts', component: () => import('./pages/AccountsPage.vue'), meta: { title: '後台帳號', roles: ['SUPER_ADMIN'] } },
  { path: '/audit', component: () => import('./pages/AuditPage.vue'), meta: { title: '操作紀錄', roles: ['SUPER_ADMIN'] } },
  { path: '/password', component: () => import('./pages/PasswordPage.vue'), meta: { title: '修改密碼' } },

  // 舊路徑相容導向
  { path: '/ads', redirect: { path: '/outreach', query: { tab: 'ads' } } },
  { path: '/service-fee', redirect: { path: '/billing', query: { tab: 'service-fee' } } },
  { path: '/settings/general', redirect: { path: '/settings/site', query: { tab: 'brand' } } },
  { path: '/seo', redirect: { path: '/settings/site', query: { tab: 'seo' } } },
  { path: '/settings/limits', redirect: { path: '/settings/security', query: { tab: 'limits' } } },
  { path: '/payment-channels', redirect: { path: '/settings/security', query: { tab: 'payment' } } },
  { path: '/settings/development-login', redirect: { path: '/settings/login', query: { tab: 'testing' } } },
  { path: '/sms-channels', redirect: { path: '/settings/login', query: { tab: 'channels' } } },

  { path: '/:pathMatch(.*)*', redirect: '/' },
];

export const router = createRouter({ history: createWebHistory(), routes });

router.beforeEach(async (to) => {
  if (!session.checked) {
    try {
      session.admin = (await api<{ admin: AdminAccount }>('GET', '/auth/me')).admin;
    } catch {
      session.admin = null;
    }
    session.checked = true;
  }
  if (to.meta.public) return session.admin ? '/' : true;
  if (!session.admin) return { path: '/login', query: { next: to.fullPath } };
  if (to.meta.roles && !to.meta.roles.includes(session.admin.role)) return '/';
  return true;
});

router.afterEach((to) => {
  document.title = `${to.meta.title ?? ''}｜MasterDriver 平台後台`;
});
