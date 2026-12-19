import assert from 'node:assert/strict';
import test from 'node:test';
import { openAnnouncementTarget, type TargetRouter } from './announcement-target';

function createFakeRouter(path: string, fullPath = path) {
  const pushed: string[] = [];
  const router: TargetRouter = {
    currentRoute: { value: { path, fullPath } },
    async push(to: string) {
      pushed.push(to);
      router.currentRoute.value = { path: to.split('?')[0] || to, fullPath: to };
    },
  };
  return { router, pushed };
}

test('openAnnouncementTarget routes internal paths in-app and skips duplicate navigation', async () => {
  const { router, pushed } = createFakeRouter('/app');
  assert.equal(await openAnnouncementTarget('/app/deals', router), true);
  assert.deepEqual(pushed, ['/app/deals']);

  assert.equal(await openAnnouncementTarget('/app/deals', router), true);
  assert.deepEqual(pushed, ['/app/deals']);

  assert.equal(await openAnnouncementTarget('/app/deals?from=banner', router), true);
  assert.deepEqual(pushed, ['/app/deals', '/app/deals?from=banner']);
});

test('openAnnouncementTarget delegates https urls externally and rejects unsafe values', async () => {
  const { router, pushed } = createFakeRouter('/app');
  const opened: string[] = [];
  const external = async (url: string) => {
    opened.push(url);
    return true;
  };

  assert.equal(await openAnnouncementTarget('https://masterdriverapp.masterappinc.com/download/', router, external), true);
  assert.deepEqual(opened, ['https://masterdriverapp.masterappinc.com/download/']);
  assert.deepEqual(pushed, []);

  for (const invalid of ['', '   ', null, undefined, '//evil.example', 'javascript:alert(1)', 'http://insecure.example', '/app/../x']) {
    assert.equal(await openAnnouncementTarget(invalid, router, external), false);
  }
  assert.deepEqual(opened, ['https://masterdriverapp.masterappinc.com/download/']);
  assert.deepEqual(pushed, []);
});
