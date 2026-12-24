import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { createDriver, rejectsWith, sampleOrder, seedPlans, setupDatabase, uniqueOrder, type TestContext } from '../test/database';

let ctx: TestContext;
const DAY = 24 * 60 * 60 * 1000;

before(async () => {
  ctx = await setupDatabase();
});
beforeEach(async () => {
  await ctx.reset();
  await seedPlans(ctx, 1000);
});
after(async () => {
  await ctx?.prisma.$disconnect();
});

test('public settings show the announcement and its target only when switched on with text', async () => {
  await ctx.site.updateAppSetting(
    { upgradeUrl: 'https://mt.example/demo', announcementText: '系統維護 22:00', announcementTarget: '/guide/faq' },
    'test',
  );
  assert.equal((await ctx.site.publicSettings()).announcement, null);
  assert.equal((await ctx.site.publicSettings()).announcementTarget, null);
  await ctx.site.updateAppSetting({ announcementEnabled: true }, 'test');
  const settings = await ctx.site.publicSettings();
  assert.equal(settings.announcement, '系統維護 22:00');
  assert.equal(settings.announcementTarget, '/guide/faq');
  assert.equal(settings.upgradeUrl, 'https://mt.example/demo');
  await ctx.site.updateAppSetting({ announcementText: '' }, 'test');
  assert.equal((await ctx.site.publicSettings()).announcementTarget, null);
});

test('the logo is uploaded as a real picture, served to public pages, and can be replaced or removed', async () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);
  const dataUrl = `data:image/png;base64,${png.toString('base64')}`;
  assert.equal((await ctx.site.publicSettings()).logoUrl, null);

  const { logoUrl } = await ctx.site.setLogo(dataUrl, 'test');
  assert.match(logoUrl ?? '', /^\/api\/public\/logo\?v=\d+$/);
  assert.equal((await ctx.site.publicSettings()).logoUrl, logoUrl);
  const stored = await ctx.site.logoImage();
  assert.equal(stored?.mime, 'image/png');
  assert.ok(Buffer.from(stored!.image).equals(png));
  assert.equal('image' in (await ctx.site.appSetting()), false, 'reading the settings never carries the picture');

  const html = `data:image/png;base64,${Buffer.from('<svg onload=alert(1)>').toString('base64')}`;
  await rejectsWith(ctx.site.setLogo(html, 'test'), 'LOGO_IMAGE_INVALID');
  await rejectsWith(ctx.site.setLogo('data:image/svg+xml;base64,PHN2Zz4=', 'test'), 'LOGO_IMAGE_INVALID');

  assert.equal((await ctx.site.removeLogo()).logoUrl, null);
  assert.equal(await ctx.site.logoImage(), null);
});

test('SEO is closed to crawlers until indexing is switched on', async () => {
  assert.equal((await ctx.site.publicSeo('HOME')).robots, 'noindex, nofollow');
  // Link-preview robots are let in apart (2026-10-22); every other robot, search engines too, is shut out.
  assert.ok((await ctx.site.robots()).endsWith('\n\nUser-agent: *\nDisallow: /\n'));
  assert.ok((await ctx.site.robots()).startsWith('User-agent: facebookexternalhit\n'));
  await ctx.site.updateSeoSite({ allowIndexing: true, canonicalOrigin: 'https://md.example', sitemapEnabled: true }, 'test');
  await ctx.site.updateSeoPage('HOME', { title: 'MasterDriver 跨境師傅幫｜有單就派，有空就接' });
  const home = await ctx.site.publicSeo('HOME');
  assert.equal(home.robots, 'index, follow');
  assert.equal(home.title, 'MasterDriver 跨境師傅幫｜有單就派，有空就接');
  assert.ok((await ctx.site.robots()).includes('Disallow: /o/'));
});

test('only live ads are served, best first, and clicks count and return the stored link', async () => {
  const now = new Date();
  await ctx.site.createAd({ position: 'HOME', title: '低', body: '', imageUrl: '', linkUrl: 'https://mt.example/a', priority: 1, active: true });
  const topId = await ctx.site.createAd({ position: 'HOME', title: '高', body: '', imageUrl: '', linkUrl: 'https://mt.example/b', priority: 9, active: true });
  await ctx.site.createAd({ position: 'HOME', title: '停用', body: '', imageUrl: '', linkUrl: 'https://mt.example/c', priority: 99, active: false });
  await ctx.site.createAd({
    position: 'HOME', title: '過期', body: '', imageUrl: '', linkUrl: 'https://mt.example/d', priority: 99, active: true,
    startsAt: new Date(now.getTime() - 2 * DAY).toISOString(), endsAt: new Date(now.getTime() - DAY).toISOString(),
  });
  await ctx.site.createAd({ position: 'CLAIM_PAGE', title: '別處', body: '', imageUrl: '', linkUrl: 'https://mt.example/e', priority: 99, active: true });

  const live = await ctx.site.liveAds('HOME');
  assert.deepEqual(live.map((ad) => ad.title), ['高', '低']);
  assert.equal(live[0].clickUrl, `/api/public/ads/${topId}/click`);

  await ctx.site.recordImpressions([topId, topId, 'unknown-id']);
  assert.equal(await ctx.site.click(topId), 'https://mt.example/b');
  assert.equal(await ctx.site.click('unknown-id'), null);
  const listed = (await ctx.site.listAds()).find((ad) => ad.id === topId)!;
  assert.deepEqual(listed.last30Days, { impressions: 1, clicks: 1 });
});

test('the 升級 entry shows only past 30 trips in 30 days: a 接駁 trip counts once, cancelled ones not at all', async () => {
  await ctx.site.updateLimits({ orderCreatePerMinute: 60, orderCreatePerHour: 100 }, 'test');
  const dispatcher = await createDriver(ctx);
  const orders = [];
  for (let i = 0; i < 31; i += 1) orders.push(await ctx.orders.create(dispatcher, uniqueOrder()));
  assert.equal((await ctx.site.upgradeOffer(dispatcher)).upgradeUrl, null, 'no link set in the admin');

  await ctx.site.updateAppSetting({ upgradeUrl: 'https://mt.example/demo' }, 'test');
  assert.equal((await ctx.site.upgradeOffer(dispatcher)).upgradeUrl, 'https://mt.example/demo');
  assert.equal((await ctx.site.upgradeOffer(dispatcher, new Date(Date.now() + 31 * DAY))).upgradeUrl, null, 'older than 30 days');

  await ctx.orders.cancel(dispatcher, orders[0].id);
  assert.equal((await ctx.site.upgradeOffer(dispatcher)).upgradeUrl, null, '30 left is not more than 30');
  await ctx.orders.cancel(dispatcher, orders[1].id);
  await ctx.orders.create(dispatcher, { ...sampleOrder, transfer: { place: '港珠澳大橋', pickupAt: '2026-10-15T16:00:00+08:00', requiredPlates: [], selfDriveLeg: null } });
  assert.equal((await ctx.site.upgradeOffer(dispatcher)).upgradeUrl, null, 'a 接駁 order is one trip, not two');
  assert.equal((await ctx.site.upgradeOffer(await createDriver(ctx))).upgradeUrl, null);
});

test('busy, growing, paying dispatchers rank first; sales notes stick', async () => {
  const busy = await createDriver(ctx, '大車隊');
  const small = await createDriver(ctx, '個體戶');
  const drivers = await Promise.all([1, 2, 3].map((i) => createDriver(ctx, `司機${i}`)));
  for (const driver of drivers) {
    const order = await ctx.orders.create(busy, uniqueOrder());
    await ctx.orders.claim(order.code, driver);
  }
  await ctx.orders.create(small, sampleOrder);
  await ctx.credits.credit(busy, 10000, { type: 'TOPUP', source: 'MANUAL', createdBy: 'test' });

  const { items } = await ctx.site.leads({ days: 30 });
  assert.deepEqual(items.map((lead) => lead.name), ['大車隊', '個體戶']);
  assert.equal(items[0].stats.drivers, 3);
  assert.equal(items[0].scoreParts.paying, 10);

  await ctx.site.updateLead(busy, { status: 'CONTACTED', note: '已約下週演示' }, 'admin:sales');
  const contacted = await ctx.site.leads({ days: 30, status: 'CONTACTED' });
  assert.deepEqual(contacted.items.map((lead) => [lead.name, lead.note]), [['大車隊', '已約下週演示']]);
  assert.deepEqual((await ctx.site.leads({ days: 30, status: 'NEW' })).items.map((lead) => lead.name), ['個體戶']);
});

test('on a new database, settings asked for by several pages at once are made once and every read succeeds', async () => {
  // Opening the site the first time asks for the general settings and the SEO from several requests together.
  const reads = await Promise.allSettled(
    Array.from({ length: 8 }, (_, index) =>
      index % 3 === 0 ? ctx.site.publicSettings() : index % 3 === 1 ? ctx.site.legalText('terms') : ctx.site.publicSeo('HOME'),
    ),
  );
  assert.deepEqual(reads.filter((read) => read.status === 'rejected').map((read) => (read as PromiseRejectedResult).reason?.code), []);
  assert.equal(await ctx.prisma.appSetting.count(), 1);
  assert.equal(await ctx.prisma.seoSiteSetting.count(), 1);
  assert.equal(await ctx.prisma.seoPageSetting.count(), 2);

  // An ad's first impressions and clicks of the day, counted from several pages at once, all count.
  const id = await ctx.site.createAd({ position: 'HOME', title: '新', body: '', imageUrl: '', linkUrl: 'https://mt.example/n', priority: 1, active: true });
  await Promise.all([...Array.from({ length: 5 }, () => ctx.site.recordImpressions([id])), ...Array.from({ length: 3 }, () => ctx.site.click(id))]);
  const listed = (await ctx.site.listAds()).find((ad) => ad.id === id)!;
  assert.deepEqual(listed.last30Days, { impressions: 5, clicks: 3 });
});

// 更新說明彈窗: one picture, shown once to every driver; a new picture shows once more.
test('更新說明彈窗 shows once per account, comes back with a new picture, and counts who closed it', async () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);
  const picture = `data:image/png;base64,${png.toString('base64')}`;
  const [a, b] = [await createDriver(ctx), await createDriver(ctx)];

  assert.deepEqual(await ctx.site.updateNoticeFor(a), { notice: null }, 'nothing before a picture');
  await rejectsWith(ctx.site.setUpdateNoticeEnabled(true, 'test'), 'NOTICE_IMAGE_MISSING');
  await rejectsWith(ctx.site.setUpdateNoticeImage('zh-Hant', 'data:image/svg+xml;base64,PHN2Zz4=', 'test'), 'NOTICE_IMAGE_INVALID');

  await ctx.site.setUpdateNoticeImage('zh-Hant', picture, 'test');
  assert.deepEqual(await ctx.site.updateNoticeFor(a), { notice: null }, 'off until switched on');
  const on = await ctx.site.setUpdateNoticeEnabled(true, 'test');
  assert.equal(on.version, 1);
  assert.deepEqual(on.images, { hant: '/api/public/update-notice/zh-Hant?v=1', hans: null });

  const shown = await ctx.site.updateNoticeFor(a);
  assert.equal(shown.notice?.version, 1);
  assert.equal(shown.notice?.images.hans, null, 'without a Simplified picture everyone gets the Traditional one');
  assert.equal(Buffer.from((await ctx.site.updateNoticeImage('zh-Hant'))!.image).equals(png), true);

  // Closed once: never again for this version, wherever they sign in; a made-up later version changes nothing.
  await ctx.site.closeUpdateNotice(a, 99);
  assert.deepEqual(await ctx.site.updateNoticeFor(a), { notice: null });
  assert.equal((await ctx.site.updateNoticeFor(b)).notice?.version, 1, 'the other driver still sees it');
  assert.equal((await ctx.site.updateNoticeStatus()).seen, 1);

  // Switching off and on again does not show it again.
  await ctx.site.setUpdateNoticeEnabled(false, 'test');
  assert.deepEqual(await ctx.site.updateNoticeFor(b), { notice: null });
  await ctx.site.setUpdateNoticeEnabled(true, 'test');
  assert.deepEqual(await ctx.site.updateNoticeFor(a), { notice: null });

  // A new picture is a new notice: everyone sees it once more, and the count starts again.
  const next = await ctx.site.setUpdateNoticeImage('zh-Hans', picture, 'test');
  assert.equal(next.version, 2);
  assert.equal(next.seen, 0);
  const again = await ctx.site.updateNoticeFor(a);
  assert.deepEqual(again.notice?.images, { hant: '/api/public/update-notice/zh-Hant?v=2', hans: '/api/public/update-notice/zh-Hans?v=2' });
  await ctx.site.closeUpdateNotice(a, 2);
  assert.equal((await ctx.site.updateNoticeStatus()).seen, 1);

  // Updating targetUrl alone does not bump version and does not re-show to drivers who already closed v2.
  const targeted = await ctx.site.updateUpdateNotice({ targetUrl: '/app/deals' }, 'test');
  assert.equal(targeted.version, 2);
  assert.equal(targeted.targetUrl, '/app/deals');
  assert.deepEqual(await ctx.site.updateNoticeFor(a), { notice: null });
  const unseenDriver = await createDriver(ctx);
  assert.equal((await ctx.site.updateNoticeFor(unseenDriver)).notice?.targetUrl, '/app/deals');

  // Uploading both Traditional and Simplified images in one save bumps version only once.
  const both = await ctx.site.updateUpdateNotice({ hantImage: picture, hansImage: picture, targetUrl: 'https://example.com/promo' }, 'test');
  assert.equal(both.version, 3);
  assert.equal(both.seen, 0);
  assert.equal(both.targetUrl, 'https://example.com/promo');
  assert.deepEqual(both.images, { hant: '/api/public/update-notice/zh-Hant?v=3', hans: '/api/public/update-notice/zh-Hans?v=3' });

  // Removing the Simplified image keeps the current version and clears hans so users fall back to Traditional.
  const removed = await ctx.site.updateUpdateNotice({ removeHans: true }, 'test');
  assert.equal(removed.version, 3);
  assert.deepEqual(removed.images, { hant: '/api/public/update-notice/zh-Hant?v=3', hans: null });
  assert.equal(await ctx.site.updateNoticeImage('zh-Hans'), null);
});

// App 意向問卷: asked once while it is on; skipping counts; the first answer stays.
test('App 意向問卷 asks each driver once, keeps the first answer, and counts every choice', async () => {
  const [a, b, c] = [await createDriver(ctx, '甲'), await createDriver(ctx, '乙'), await createDriver(ctx, '丙')];
  const noProfile = (await ctx.prisma.user.create({ data: { countryCode: '+852', phone: '98765432' } })).id;

  assert.deepEqual(await ctx.site.appInterestFor(a), { ask: false }, 'off until switched on');
  const on = await ctx.site.setAppInterestEnabled(true, 'test');
  assert.equal(on.enabled, true);
  assert.equal(on.waiting, 3, 'a user still making a profile is not counted');
  assert.deepEqual(await ctx.site.appInterestFor(a), { ask: true });
  assert.deepEqual(await ctx.site.appInterestFor(noProfile), { ask: false }, 'not before the profile is made');

  await ctx.site.answerAppInterest(a, { skipped: false, choices: ['MINIPROGRAM', 'ANDROID_APP'], note: '想要小程序卡片' });
  // From a second phone at the same time, or after the first: the first answer stays.
  await Promise.all([
    ctx.site.answerAppInterest(b, { skipped: true }),
    ctx.site.answerAppInterest(b, { skipped: false, choices: ['IOS_APP'], note: '' }),
  ]);
  await ctx.site.answerAppInterest(a, { skipped: false, choices: ['WEB_ENOUGH'], note: '改主意' });
  assert.deepEqual(await ctx.site.appInterestFor(a), { ask: false });
  assert.deepEqual(await ctx.site.appInterestFor(b), { ask: false });
  assert.deepEqual(await ctx.site.appInterestFor(c), { ask: true });

  const status = await ctx.site.appInterestStatus();
  assert.equal(status.answered + status.skipped, 2);
  assert.equal(status.waiting, 1);
  assert.equal(status.choices.MINIPROGRAM, 1);
  assert.equal(status.choices.WEB_ENOUGH, 0, 'the second answer changed nothing');
  assert.deepEqual(
    status.notes.map(({ name, note, choices }) => ({ name, note, choices })),
    [{ name: '甲', note: '想要小程序卡片', choices: ['MINIPROGRAM', 'ANDROID_APP'] }],
  );

  // Off and on again: nobody who answered is asked again.
  await ctx.site.setAppInterestEnabled(false, 'test');
  assert.deepEqual(await ctx.site.appInterestFor(c), { ask: false });
  await ctx.site.setAppInterestEnabled(true, 'test');
  assert.deepEqual(await ctx.site.appInterestFor(a), { ask: false });

  // Deleting the driver deletes their answer.
  await ctx.prisma.user.delete({ where: { id: a } });
  assert.equal(await ctx.prisma.appInterestAnswer.count({ where: { userId: a } }), 0);
});

test('public settings expose appReleases per platform only when enabled', async () => {
  assert.deepEqual((await ctx.site.publicSettings()).appReleases, { android: null, ios: null });

  await ctx.site.updateAppRelease(
    'android',
    {
      enabled: true,
      latestVersionCode: 3,
      latestVersionName: '1.0.1',
      minVersionCode: 2,
      releaseNotes: '新增多語言名片頁與特價車分享',
      downloadUrl: '',
    },
    'admin:root',
  );
  await ctx.site.updateAppRelease(
    'ios',
    {
      enabled: true,
      latestVersionCode: 7,
      latestVersionName: '1.0.1',
      minVersionCode: 0,
      releaseNotes: '支援更新提醒',
      downloadUrl: 'https://testflight.apple.com/join/example',
    },
    'admin:root',
  );

  assert.deepEqual((await ctx.site.publicSettings()).appReleases, {
    android: {
      latestVersionCode: 3,
      latestVersionName: '1.0.1',
      minVersionCode: 2,
      releaseNotes: '新增多語言名片頁與特價車分享',
      downloadUrl: null,
    },
    ios: {
      latestVersionCode: 7,
      latestVersionName: '1.0.1',
      minVersionCode: 0,
      releaseNotes: '支援更新提醒',
      downloadUrl: 'https://testflight.apple.com/join/example',
    },
  });

  await ctx.site.updateAppRelease(
    'android',
    {
      enabled: false,
      latestVersionCode: 3,
      latestVersionName: '1.0.1',
      minVersionCode: 2,
      releaseNotes: '新增多語言名片頁與特價車分享',
      downloadUrl: 'https://masterdriverapp.masterappinc.com/download/masterdriver.apk',
    },
    'admin:root',
  );
  assert.equal((await ctx.site.publicSettings()).appReleases.android, null);
  assert.equal((await ctx.site.publicSettings()).appReleases.ios?.latestVersionCode, 7);
});

test('the announcement narrows to the ends and the languages ticked, and carries the Simplified wording', async () => {
  await ctx.site.updateAppSetting(
    { announcementEnabled: true, announcementText: '系統維護', announcementTextHans: '系统维护', announcementTarget: '/guide/faq' },
    'test',
  );
  const web = { client: 'WECHAT' as const, countryCode: '+86' };
  const ios = { client: 'IOS_APP' as const, countryCode: '+852' };
  const everyone = await ctx.site.publicSettings(web);
  assert.equal(everyone.announcement, '系統維護');
  assert.equal(everyone.announcementHans, '系统维护');
  assert.equal(everyone.announcementLevel, 'IMPORTANT');
  await ctx.site.updateAppSetting({ announcementLevel: 'URGENT' }, 'test');
  assert.equal((await ctx.site.publicSettings(web)).announcementLevel, 'URGENT');
  await ctx.site.updateAppSetting({ announcementLevel: 'IMPORTANT' }, 'test');
  assert.equal((await ctx.site.publicSettings(ios)).announcement, '系統維護');

  await ctx.site.updateAppSetting({ announcementOnIos: false }, 'test');
  assert.equal((await ctx.site.publicSettings(ios)).announcement, null);
  assert.equal((await ctx.site.publicSettings(ios)).announcementTarget, null);
  assert.equal((await ctx.site.publicSettings(ios)).announcementHans, null);
  assert.equal((await ctx.site.publicSettings(ios)).announcementLevel, null);
  assert.equal((await ctx.site.publicSettings(web)).announcement, '系統維護');

  await ctx.site.updateAppSetting({ announcementOnHant: false }, 'test');
  assert.equal((await ctx.site.publicSettings(web)).announcement, '系統維護');
  assert.equal((await ctx.site.publicSettings({ client: 'BROWSER', countryCode: '+853' })).announcement, null);
  assert.equal((await ctx.site.publicSettings({ client: 'BROWSER', countryCode: null })).announcement, null);

  await ctx.site.updateAppSetting({ announcementTextHans: '' }, 'test');
  assert.equal((await ctx.site.publicSettings(web)).announcementHans, null);
});
