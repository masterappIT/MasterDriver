import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  computed,
  createRenderer,
  defineComponent,
  h,
  KeepAlive,
  nextTick,
  onMounted,
  onUnmounted,
  reactive,
  ref,
  watch,
} from 'vue';

interface TestNode {
  kind: 'element' | 'text' | 'comment';
  tag?: string;
  text: string;
  parent: TestNode | null;
  children: TestNode[];
}

function createTestRenderer() {
  function removeNode(node: TestNode) {
    const parent = node.parent;
    if (!parent) return;
    const index = parent.children.indexOf(node);
    if (index >= 0) parent.children.splice(index, 1);
    node.parent = null;
  }

  const renderer = createRenderer<TestNode, TestNode>({
    insert(el, parent, anchor) {
      removeNode(el);
      el.parent = parent;
      if (anchor) {
        const index = parent.children.indexOf(anchor);
        parent.children.splice(index >= 0 ? index : parent.children.length, 0, el);
      } else {
        parent.children.push(el);
      }
    },
    remove: removeNode,
    createElement(tag) {
      return { kind: 'element', tag, text: '', parent: null, children: [] };
    },
    createText(text) {
      return { kind: 'text', text, parent: null, children: [] };
    },
    createComment(text) {
      return { kind: 'comment', text, parent: null, children: [] };
    },
    setText(node, text) {
      node.text = text;
    },
    setElementText(el, text) {
      el.children.forEach((child) => {
        child.parent = null;
      });
      el.children = text ? [{ kind: 'text', text, parent: el, children: [] }] : [];
    },
    parentNode(node) {
      return node.parent;
    },
    nextSibling(node) {
      const parent = node.parent;
      if (!parent) return null;
      const index = parent.children.indexOf(node);
      return index >= 0 ? (parent.children[index + 1] ?? null) : null;
    },
    patchProp() {},
  });

  const root: TestNode = { kind: 'element', tag: 'root', text: '', parent: null, children: [] };
  return { renderer, root };
}

test('App.vue does not bind :key on KeepAlive', () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const source = readFileSync(join(dir, 'App.vue'), 'utf8');
  const match = source.match(/<KeepAlive\b[^>]*>/);
  assert.ok(match, 'expected <KeepAlive> tag in App.vue');
  assert.doesNotMatch(match[0], /(?:^|\s)(?:v-bind)?:key\s*=/);
  assert.match(match[0], /:include="keepAliveInclude"/);
});

test('KeepAlive lifecycle preserves sign-in emit and prunes tabs on sign-out', async () => {
  const KEEP_ALIVE_TABS = ['HomePage', 'PoolPage', 'OrdersPage', 'MePage'];
  const session = reactive<{ user: { id: string } | null }>({ user: null });
  const route = reactive<{ path: string; fullPath: string; keepAlive: boolean }>({
    path: '/login',
    fullPath: '/login',
    keepAlive: false,
  });

  const counts = {
    loginMount: 0,
    loginUnmount: 0,
    signedIn: 0,
    homeMount: 0,
    homeUnmount: 0,
    meMount: 0,
    meUnmount: 0,
  };

  const hooks: { triggerVerify?: () => Promise<void> } = {};

  const SignInFormStub = defineComponent({
    name: 'SignInFormStub',
    emits: ['signedIn'],
    setup(_, { emit }) {
      hooks.triggerVerify = async () => {
        // Mirrors SignInForm.verify(): loadSession() mutates session.user before emit('signedIn').
        session.user = { id: 'u1' };
        await Promise.resolve();
        await nextTick();
        emit('signedIn');
      };
      return () => h('form');
    },
  });

  const LoginView = defineComponent({
    name: 'LoginView',
    setup() {
      onMounted(() => {
        counts.loginMount += 1;
      });
      onUnmounted(() => {
        counts.loginUnmount += 1;
      });
      return () =>
        h(SignInFormStub, {
          onSignedIn: () => {
            counts.signedIn += 1;
            route.path = '/app';
            route.fullPath = '/app';
            route.keepAlive = true;
          },
        });
    },
  });

  const HomePage = defineComponent({
    name: 'HomePage',
    setup() {
      onMounted(() => {
        counts.homeMount += 1;
      });
      onUnmounted(() => {
        counts.homeUnmount += 1;
      });
      return () => h('div', 'home');
    },
  });

  const MePage = defineComponent({
    name: 'MePage',
    setup() {
      onMounted(() => {
        counts.meMount += 1;
      });
      onUnmounted(() => {
        counts.meUnmount += 1;
      });
      return () => h('div', 'me');
    },
  });

  const AppShell = defineComponent({
    name: 'AppShell',
    setup() {
      const tabOwnerKey = ref(session.user?.id ?? '');
      watch(
        () => session.user?.id,
        (id) => {
          if (id) tabOwnerKey.value = id;
        },
      );
      const keepAliveInclude = computed(() => (session.user ? KEEP_ALIVE_TABS : []));

      return () => {
        const Component = route.path === '/app' ? HomePage : route.path === '/app/me' ? MePage : LoginView;
        return h(
          KeepAlive,
          { include: keepAliveInclude.value, max: 4 },
          {
            default: () =>
              h(Component, {
                key: route.keepAlive ? `${tabOwnerKey.value}:${route.path}` : route.fullPath,
              }),
          },
        );
      };
    },
  });

  const { renderer, root } = createTestRenderer();
  const app = renderer.createApp(AppShell);
  app.mount(root);

  try {
    // Case A: signing in from /login keeps LoginView mounted so emit('signedIn') fires and navigates to /app.
    assert.equal(counts.loginMount, 1);
    assert.equal(counts.loginUnmount, 0);
    assert.ok(hooks.triggerVerify);
    await hooks.triggerVerify();
    await nextTick();

    assert.equal(counts.signedIn, 1, 'signedIn event must be delivered without premature unmount');
    assert.equal(counts.loginMount, 1, 'LoginView must not remount when session.user is set');
    assert.equal(counts.loginUnmount, 1, 'LoginView should unmount once after navigating to /app');
    assert.equal(counts.homeMount, 1);

    // Case B: cache HomePage inactive, switch to MePage, sign out, and ensure tabs prune cleanly.
    route.path = '/app/me';
    route.fullPath = '/app/me';
    route.keepAlive = true;
    await nextTick();

    assert.equal(counts.meMount, 1);
    assert.equal(counts.homeUnmount, 0, 'HomePage should remain cached while signed in');

    // Sign out clears session.user before router.replace('/login').
    session.user = null;
    await nextTick();
    assert.equal(counts.homeUnmount, 1, 'cached HomePage must be pruned immediately on sign-out');
    assert.equal(counts.meMount, 1, 'active MePage must not remount while signing out');

    route.path = '/login';
    route.fullPath = '/login';
    route.keepAlive = false;
    await nextTick();
    assert.equal(counts.meUnmount, 1, 'MePage must unmount instead of staying cached after sign-out');

    // New user u2 signs in and visits /app: HomePage must mount fresh.
    session.user = { id: 'u2' };
    route.path = '/app';
    route.fullPath = '/app';
    route.keepAlive = true;
    await nextTick();
    assert.equal(counts.homeMount, 2, 'HomePage must mount a fresh instance for user u2');
  } finally {
    app.unmount();
  }
});
