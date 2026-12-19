import { reactive, watch } from 'vue';
import { api, session } from './api';
import { onDeferredBoot } from './boot-tier';
import { language, t } from './i18n';
import { isNativeApp, nativePlatform } from './native';
import { toast } from './toast';
import { unread } from './unread';

/**
 * 客服 is MasterBox Chat Box (2026-11-18).
 *
 * - On Web and Android (`https://` document origin): `widget.js` runs directly inside the page (`data-button="none"`),
 *   covering the screen on mobile with MasterBox's own header and close button.
 * - On iOS native (`capacitor://localhost`): WebKit's W3C CSP3 `frame-ancestors *` check blocks `https://` iframes
 *   inside custom `capacitor://` schemes, and MasterBox's widget handshake requires an `http(s)://` parent origin.
 *   Therefore iOS opens MasterBox via `MasterBoxSupportPlugin` (a full-screen native `WKWebView` modal rooted at
 *   `https://masterdriverapp.masterappinc.com/support`), keeping full widget handshake, close button, and storage sync.
 */
const SCRIPT = 'https://masterboxapp.masterappinc.com/c/widget.js';
const LINK = 'tSUBL-vltmvYVArtvkzXCZxd';

type Command = [string, ...unknown[]];
interface Widget {
  push(...commands: Command[]): unknown;
}

interface NativeMasterBoxPlugin {
  open(options: {
    link: string;
    locale: string;
    token?: string | null;
    src?: string;
  }): Promise<void>;
  close(): Promise<void>;
  addListener?(eventName: 'unread', listener: (data: { count?: number }) => void): unknown;
  addListener?(eventName: 'closed', listener: () => void): unknown;
}

function nativeMasterBoxPlugin(): NativeMasterBoxPlugin | null {
  if (!isNativeApp || nativePlatform() !== 'ios' || typeof window === 'undefined') return null;
  const cap = (window as unknown as { Capacitor?: { Plugins?: Record<string, unknown> } }).Capacitor;
  const plugin = cap?.Plugins?.MasterBoxSupport as NativeMasterBoxPlugin | undefined;
  return plugin && typeof plugin.open === 'function' ? plugin : null;
}

export function hasNativeSupportModal(): boolean {
  return nativeMasterBoxPlugin() !== null;
}

function widget(): Widget {
  const holder = window as unknown as { MasterBoxChat?: Widget };
  holder.MasterBoxChat ??= [] as Command[];
  return holder.MasterBoxChat;
}
const send = (...command: Command) => widget().push(command);

/** What the 客服 page shows: 'loading' until the widget is ready, 'failed' when it could not be loaded. */
export const supportChat = reactive({ state: 'idle' as 'idle' | 'loading' | 'ready' | 'failed' });

/** How long to wait for widget.js on a slow network before saying 客服 cannot open. */
const READY_WAIT_MS = 10000;
let loaded = false;
let ready = false;
let readyTimer: ReturnType<typeof setTimeout> | undefined;
let scriptTag: HTMLScriptElement | null = null;
/** Whose chat the widget has: a driver's id, or null for a visitor. */
let loadedFor: string | null = null;
/** Cached native credential so opening the native iOS sheet is instant while staying fresh (< 15 min). */
let cachedNativeCredential: { userId: string; token: string | null; expiresAt: number } | null = null;
/** True once this server said it has no MasterBox key: drivers chat as visitors and it is not asked again. */
let notConfigured = false;

function load(token: string | null) {
  if (loaded) return;
  loaded = true;
  supportChat.state = 'loading';
  clearTimeout(readyTimer);
  readyTimer = setTimeout(() => {
    if (!ready) supportChat.state = 'failed';
  }, READY_WAIT_MS);
  const script = document.createElement('script');
  script.src = SCRIPT;
  script.async = true;
  script.dataset.link = LINK;
  script.dataset.button = 'none';
  script.dataset.src = 'masterdriver';
  script.dataset.locale = language.value;
  // Given as data-token rather than setToken: the chat is made once, as the driver, not first as a visitor.
  if (token) script.dataset.token = token;
  script.onerror = () => {
    clearTimeout(readyTimer);
    supportChat.state = 'failed';
  };
  scriptTag = script;
  document.body.appendChild(script);
}

/** The credential for the signed-in driver; null when this server has no MasterBox key; throws when it cannot be had. */
async function credential(): Promise<string | null> {
  if (notConfigured) return null;
  const { token, expiresInSeconds } = await api<{ token: string | null; expiresInSeconds?: number }>(
    'GET',
    '/support/masterbox-credential',
  );
  if (!token) {
    notConfigured = true;
    return null;
  }
  const userId = session.user?.id;
  if (userId) {
    const ttlMs = Math.max(60, (expiresInSeconds ?? 3600) - 120) * 1000;
    cachedNativeCredential = { userId, token, expiresAt: Date.now() + ttlMs };
  }
  return token;
}

/**
 * Makes the widget the signed-in driver's (or the visitor's), loading it when a driver signs in. 'none': nobody is
 * signed in, or this server has no MasterBox key (the driver chats as a visitor); 'failed': no credential now.
 */
async function follow(userId: string | null): Promise<'ok' | 'none' | 'failed'> {
  if (!userId) {
    cachedNativeCredential = null;
    if (loaded && loadedFor !== null) {
      loadedFor = null;
      send('setToken', null);
    }
    return 'none';
  }

  // On iOS native, still fetch /support/masterbox-credential on sign-in so the server syncs driver details to MasterBox
  // (docs/DECISIONS.md 2026-11-28), without injecting widget.js into the capacitor://localhost document.
  if (hasNativeSupportModal()) {
    if (cachedNativeCredential?.userId === userId && cachedNativeCredential.expiresAt > Date.now()) return 'ok';
    try {
      const token = await credential();
      if (session.user?.id !== userId) return 'failed';
      return token ? 'ok' : 'none';
    } catch {
      return 'failed';
    }
  }

  if (loadedFor === userId) return 'ok';
  try {
    const token = await credential();
    if (session.user?.id !== userId) return 'failed';
    if (!token) return 'none';
    loadedFor = userId;
    if (loaded) send('setToken', token);
    else load(token);
    return 'ok';
  } catch {
    return 'failed';
  }
}

/** Opens the full-screen native MasterBox modal on iOS without navigating away from the current page. */
export async function openNativeSupportModal(): Promise<boolean> {
  const plugin = nativeMasterBoxPlugin();
  if (!plugin) return false;

  let token: string | null = null;
  const userId = session.user?.id ?? null;
  if (userId) {
    if (cachedNativeCredential?.userId === userId && cachedNativeCredential.expiresAt > Date.now()) {
      token = cachedNativeCredential.token;
    } else {
      try {
        token = await credential();
        if (session.user?.id !== userId) return true;
      } catch {
        toast(t('客服暫時打不開，請檢查網路後再試'));
        return true;
      }
    }
  }

  try {
    await plugin.open({
      link: LINK,
      locale: language.value,
      token,
      src: 'masterdriver',
    });
    return true;
  } catch {
    toast(t('客服暫時打不開，請檢查網路後再試'));
    return true;
  }
}

/** What the 客服 page does when the driver closes the chat (MasterBox's close button): go back. */
let onClosed: (() => void) | null = null;

/**
 * Called by the 客服 page on Web / Android: loads the widget if it is not yet and opens the chat; `closed` runs when
 * the driver closes it. Returns what closes it when the page is left another way (the phone's back gesture, a link).
 */
export function openSupportChat(closed: () => void): () => void {
  if (!loaded) {
    supportChat.state = 'loading';
    // A signed-in driver opens their own conversation, never a visitor's in their place.
    void follow(session.user?.id ?? null).then((result) => {
      if (result === 'failed') supportChat.state = 'failed';
      else if (!loaded) load(null);
    });
  }
  onClosed = closed;
  // Queued until widget.js has loaded, then run.
  send('open');
  return () => {
    // Taken off first, so closing it here is not read as the driver closing it.
    if (onClosed === closed) onClosed = null;
    send('close');
  };
}

/** Retries loading MasterBox when widget.js or the credential request failed on a flaky connection. */
export function retrySupportChat(closed: () => void): () => void {
  if (!ready) {
    clearTimeout(readyTimer);
    scriptTag?.remove();
    scriptTag = null;
    loaded = false;
    loadedFor = null;
  }
  return openSupportChat(closed);
}

/** Wires the widget to the app: who is signed in and the red dot. */
export function startSupportChat() {
  const plugin = nativeMasterBoxPlugin();
  if (plugin) {
    plugin.addListener?.('unread', (data) => {
      if (typeof data?.count === 'number') unread.support = Math.max(0, data.count);
    });
  } else {
    send('on', 'ready', () => {
      ready = true;
      clearTimeout(readyTimer);
      supportChat.state = 'ready';
    });
    send('on', 'close', () => {
      const closed = onClosed;
      onClosed = null;
      closed?.();
    });
    send('on', 'unread', (count: number) => (unread.support = count));
  }

  watch(
    () => session.user?.id ?? null,
    (id) => {
      if (!id) {
        void follow(null);
        return;
      }
      onDeferredBoot(() => void follow(id));
    },
    { immediate: true },
  );
  watch(language, (lang) => {
    if (loaded) send('setLocale', lang);
  });
}
