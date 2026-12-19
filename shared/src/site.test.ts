import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  adCreateSchema,
  announcementTargetSchema,
  appSettingUpdateSchema,
  seoSiteUpdateSchema,
  updateNoticeSettingSchema,
} from './site';

test('links must be https; javascript: and http: are rejected', () => {
  assert.equal(appSettingUpdateSchema.safeParse({ upgradeUrl: 'https://mastertravel.example/demo' }).success, true);
  assert.equal(appSettingUpdateSchema.safeParse({ upgradeUrl: '' }).success, true);
  assert.equal(appSettingUpdateSchema.safeParse({ upgradeUrl: 'javascript:alert(1)' }).success, false);
  assert.equal(appSettingUpdateSchema.safeParse({ upgradeUrl: 'http://insecure.example' }).success, false);
});

test('verification and analytics fields accept plain ids, never markup', () => {
  assert.equal(seoSiteUpdateSchema.safeParse({ googleVerification: 'abc-DEF_123=' }).success, true);
  assert.equal(seoSiteUpdateSchema.safeParse({ baiduTongjiId: '<script>x</script>' }).success, false);
  assert.equal(seoSiteUpdateSchema.safeParse({ canonicalOrigin: 'https://example.com/' }).success, false);
});

test('an ad needs a title and an https link', () => {
  assert.equal(adCreateSchema.safeParse({ position: 'HOME', title: 'x', linkUrl: '' }).success, false);
  const ad = adCreateSchema.parse({ position: 'HOME', title: '自己品牌的系統', linkUrl: 'https://example.com/demo' });
  assert.equal(ad.active, true);
  assert.equal(ad.priority, 0);
});

test('announcement targets accept empty, safe internal paths, guides, and https urls only', () => {
  for (const valid of [
    '',
    '/app',
    '/app/deals',
    '/app/orders?tab=claimed',
    '/guide',
    '/guide/deal',
    '/support',
    '/legal/terms',
    'https://masterdriverapp.masterappinc.com/download/',
  ]) {
    assert.equal(announcementTargetSchema.safeParse(valid).success, true, `expected valid: ${valid}`);
  }
  for (const invalid of [
    'http://insecure.example',
    'javascript:alert(1)',
    '//evil.example/path',
    '/o/abc123',
    '/app/../secret',
    '/app/foo bar',
    'app/deals',
  ]) {
    assert.equal(announcementTargetSchema.safeParse(invalid).success, false, `expected invalid: ${invalid}`);
  }
  assert.equal(appSettingUpdateSchema.safeParse({ announcementTarget: '/app/carpools' }).success, true);
  assert.equal(updateNoticeSettingSchema.safeParse({}).success, false);
  assert.equal(updateNoticeSettingSchema.safeParse({ targetUrl: '/guide/carpool' }).success, true);
  assert.equal(updateNoticeSettingSchema.safeParse({ removeHans: true }).success, true);
  assert.equal(updateNoticeSettingSchema.safeParse({ targetUrl: 'http://bad.example' }).success, false);
});
