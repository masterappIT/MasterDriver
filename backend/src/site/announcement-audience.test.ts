import assert from 'node:assert/strict';
import test from 'node:test';
import { announcementVisible, type AnnouncementAudience } from './announcement-audience';

const all: AnnouncementAudience = {
  announcementOnWeb: true,
  announcementOnIos: true,
  announcementOnAndroid: true,
  announcementOnHant: true,
  announcementOnHans: true,
};

test('everything on shows to every end, signed in or not', () => {
  for (const client of ['WECHAT', 'WHATSAPP', 'BROWSER', 'NONE', 'IOS_APP', 'ANDROID_APP'] as const) {
    assert.equal(announcementVisible(all, { client, countryCode: null }), true);
  }
});

test('ends are told apart, and web covers WeChat, WhatsApp and other browsers', () => {
  const androidOnly = { ...all, announcementOnWeb: false, announcementOnIos: false };
  assert.equal(announcementVisible(androidOnly, { client: 'ANDROID_APP', countryCode: '+86' }), true);
  assert.equal(announcementVisible(androidOnly, { client: 'IOS_APP', countryCode: '+86' }), false);
  for (const client of ['WECHAT', 'WHATSAPP', 'BROWSER', 'NONE'] as const) {
    assert.equal(announcementVisible(androidOnly, { client, countryCode: '+86' }), false);
  }
  const webOnly = { ...all, announcementOnIos: false, announcementOnAndroid: false };
  assert.equal(announcementVisible(webOnly, { client: 'WECHAT', countryCode: '+86' }), true);
  assert.equal(announcementVisible(webOnly, { client: 'IOS_APP', countryCode: '+86' }), false);
});

test('one language goes by phone region: +86 Simplified, +852 and +853 Traditional', () => {
  const hansOnly = { ...all, announcementOnHant: false };
  assert.equal(announcementVisible(hansOnly, { client: 'BROWSER', countryCode: '+86' }), true);
  assert.equal(announcementVisible(hansOnly, { client: 'BROWSER', countryCode: '+852' }), false);
  assert.equal(announcementVisible(hansOnly, { client: 'BROWSER', countryCode: '+853' }), false);
  const hantOnly = { ...all, announcementOnHans: false };
  assert.equal(announcementVisible(hantOnly, { client: 'BROWSER', countryCode: '+852' }), true);
  assert.equal(announcementVisible(hantOnly, { client: 'BROWSER', countryCode: '+853' }), true);
  assert.equal(announcementVisible(hantOnly, { client: 'BROWSER', countryCode: '+86' }), false);
});

test('a one-language announcement waits for sign-in because nobody signed out has a region', () => {
  assert.equal(announcementVisible({ ...all, announcementOnHant: false }, { client: 'BROWSER', countryCode: null }), false);
  assert.equal(announcementVisible({ ...all, announcementOnHans: false }, { client: 'BROWSER', countryCode: null }), false);
});
