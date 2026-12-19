import type { RouteComponent } from 'vue-router';

export const LoginPage = (): Promise<RouteComponent> => import('./pages/LoginPage.vue');
export const HomePage = (): Promise<RouteComponent> => import('./pages/HomePage.vue');
export const PoolPage = (): Promise<RouteComponent> => import('./pages/PoolPage.vue');
export const OrdersPage = (): Promise<RouteComponent> => import('./pages/OrdersPage.vue');
export const MePage = (): Promise<RouteComponent> => import('./pages/MePage.vue');

let prefetched = false;

/**
 * Prefetches the 4 primary driver tabs while idle on Web so tab switches feel instant
 * without bloating public passenger link pages (/o/, /c/, /p/, /r/, /d/).
 */
export function prefetchDriverTabs() {
  if (prefetched) return;
  prefetched = true;
  const run = () => {
    void HomePage();
    void PoolPage();
    void OrdersPage();
    void MePage();
  };
  const ric = (globalThis as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void }).requestIdleCallback;
  if (typeof ric === 'function') {
    ric(run, { timeout: 1500 });
  } else {
    setTimeout(run, 600);
  }
}
