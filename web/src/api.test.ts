import assert from 'node:assert/strict';
import { test } from 'node:test';
import { api, ApiError, clearLocalSession, ensureSession, loadSession, network, rememberToken, session } from './api';
import { dataVersion } from './cache-events';

type Reply = () => Promise<Response>;

function installMemoryStorage() {
  const store = new Map<string, string>();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => [...store.keys()][index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
  return store;
}

/** Answers fetch calls in turn and counts them. */
function serve(replies: Reply[]) {
  const calls: string[] = [];
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${url}`);
    const reply = replies.shift();
    if (!reply) throw new Error('no reply left');
    return reply();
  }) as typeof fetch;
  return calls;
}

const json = (body: unknown, status = 200) => () => Promise.resolve(new Response(JSON.stringify(body), { status }));
const fail = () => Promise.reject(new TypeError('Failed to fetch'));

test('a read is tried again after a failed connection or a waking server', async () => {
  const calls = serve([fail, json({}, 503), json({ ok: true })]);
  assert.deepEqual(await api('GET', '/public/settings'), { ok: true });
  assert.equal(calls.length, 3);
  assert.equal(network.unstable, false);
});

test('a read that keeps failing gives up with a message and flags the network', async () => {
  const calls = serve([fail, fail, fail]);
  await assert.rejects(api('GET', '/me'), (error: unknown) => error instanceof ApiError && error.code === 'NETWORK_UNSTABLE');
  assert.equal(calls.length, 3);
  assert.equal(network.unstable, true);
  serve([json({ ok: true })]);
  await api('GET', '/me');
  assert.equal(network.unstable, false);
});

test('anything that changes data is sent once, never repeated', async () => {
  const calls = serve([fail]);
  await assert.rejects(api('POST', '/o/x/claim'));
  assert.equal(calls.length, 1);
  serve([json({ code: 'INVALID_ORDER_STATUS' }, 503)]);
  await assert.rejects(api('POST', '/o/x/claim'), (error: unknown) => error instanceof ApiError && error.status === 503);
});

test('the same read while one is out shares it, each with its own copy', async () => {
  const calls = serve([json({ items: [1] })]);
  const [a, b] = await Promise.all([api<{ items: number[] }>('GET', '/orders'), api<{ items: number[] }>('GET', '/orders')]);
  assert.equal(calls.length, 1);
  assert.deepEqual(a, b);
  assert.notEqual(a, b);
});

test('successful domain writes invalidate cached tabs while telemetry writes do not', async () => {
  const before = dataVersion.orders;
  serve([json({ ok: true })]);
  await api('POST', '/orders');
  assert.equal(dataVersion.orders, before + 1);

  serve([() => Promise.resolve(new Response(null, { status: 204 }))]);
  await api('POST', '/public/load-report', { outcome: 'ready', page: '/app', ms: 120 });
  assert.equal(dataVersion.orders, before + 1);
});

test('cached session hydrates immediately and survives offline /me failure, but clears on 401', async () => {
  const store = installMemoryStorage();
  const sampleUser = { id: 'u1', code: 'ABC123', countryCode: '+852', phone: '91234567', locale: 'zh-Hant' };
  const sampleProfile = {
    name: '陳師傅',
    vehicleOwnership: 'HK',
    plateType: 'SINGLE',
    hkPlate: 'AB1234',
    macauPlate: null,
    mainlandPlate: null,
    vehicleType: '7座',
    seats: 7,
    color: '黑色',
    hkMacauPhone: '+852 91234567',
    mainlandPhone: null,
    hidePlates: false,
  };
  clearLocalSession();
  session.checked = false;
  session.verified = false;
  rememberToken('tok-1');
  store.set('md-session-v1', JSON.stringify({ v: 1, updatedAt: new Date().toISOString(), user: sampleUser, profile: sampleProfile }));

  // Background /me fails with network error -> keep cached session hydrated.
  serve([fail, fail, fail]);
  await ensureSession();
  assert.equal(session.user?.id, 'u1');
  assert.equal(session.profile?.name, '陳師傅');
  assert.equal(session.checked, true);

  await loadSession();
  assert.equal(session.user?.id, 'u1');
  assert.equal(session.verified, false);

  // Explicit 401 -> wipe session and cached records immediately.
  serve([json({ code: 'SIGN_IN_REQUIRED' }, 401)]);
  await loadSession();
  assert.equal(session.user, null);
  assert.equal(session.profile, null);
  assert.equal(session.verified, true);
  assert.equal(store.get('md-session-v1'), undefined);
});
