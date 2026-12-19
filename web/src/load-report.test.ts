import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resetBootTierForTest } from './boot-tier';
import { buildReport, pageOf, recordBootReady, reportFirstScreenData, resetLoadReportForTest } from './load-report';

test('the page is reported as the route, never its codes', () => {
  assert.equal(pageOf([{ path: '/o/:code' }]), '/o/:code');
  assert.equal(pageOf([{ path: '/app' }, { path: '/app/orders/:id' }]), '/app/orders/:id');
  assert.equal(pageOf([]), '(none)');
});

test('a report keeps to what the server accepts', () => {
  assert.deepEqual(buildReport('ready', '/p/:code', 2345.6, '4g', false), { outcome: 'ready', page: '/p/:code', ms: 2346, net: '4g' });
  assert.deepEqual(buildReport('ready', '/', 10, undefined, true), { outcome: 'ready', page: '/', ms: 10, afterStall: true });
  assert.deepEqual(buildReport('offline-cache', '/app', 12.4, '3g', false, { dataMs: 38.7, cached: true }), {
    outcome: 'offline-cache',
    page: '/app',
    ms: 12,
    dataMs: 39,
    cached: true,
    net: '3g',
  });
  assert.equal(buildReport('network-failed', '/', 9_000_000, '', false).ms, 3_600_000);
  assert.equal(buildReport('ready', '/', -5, 1, false).net, undefined);
});

test('coordinated boot emits one report carrying first-screen data metrics', async () => {
  resetBootTierForTest();
  resetLoadReportForTest();
  const bodies: Record<string, unknown>[] = [];
  globalThis.fetch = ((_url: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
    return Promise.resolve(new Response(null, { status: 204 }));
  }) as typeof fetch;

  recordBootReady([{ path: '/app' }]);
  reportFirstScreenData({ cached: true, offlineFallback: true });
  // Subsequent calls during the same boot must not double-report.
  reportFirstScreenData({ cached: false, offlineFallback: false });

  await new Promise((done) => setTimeout(done, 10));
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].outcome, 'offline-cache');
  assert.equal(bodies[0].page, '/app');
  assert.equal(bodies[0].cached, true);
  assert.equal(typeof bodies[0].dataMs, 'number');
  resetBootTierForTest();
  resetLoadReportForTest();
});
