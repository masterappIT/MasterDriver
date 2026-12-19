import HomePage from './pages/HomePage.vue';
import LoginPage from './pages/LoginPage.vue';
import MePage from './pages/MePage.vue';
import OrdersPage from './pages/OrdersPage.vue';
import PoolPage from './pages/PoolPage.vue';

/**
 * Native Capacitor bundle statically includes login and the 4 root tabs to avoid
 * local-disk dynamic chunk stalls and CSS injection flashes.
 */
export { LoginPage, HomePage, PoolPage, OrdersPage, MePage };

export function prefetchDriverTabs() {
  /* already bundled */
}
