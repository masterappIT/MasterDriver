import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { carpoolCreateSchema, carpoolSeatCreateSchema } from '@masterdriver/shared';
import { createDriver, daysFromNow, rejectsWith, sampleOrder, seedPlans, setupDatabase, uniqueOrder, type TestContext } from '../test/database';

let ctx: TestContext;

before(async () => {
  ctx = await setupDatabase();
});
beforeEach(async () => {
  await ctx.reset();
  await seedPlans(ctx, 10);
});
after(async () => {
  await ctx?.prisma.$disconnect();
});

async function superAdmin() {
  const { password } = await ctx.adminAuth.createAccount({ username: 'boss', displayName: 'Boss', role: 'SUPER_ADMIN' }, null);
  const { token } = await ctx.adminAuth.login({ username: 'boss', password }, '1.1.1.1', undefined);
  return (await ctx.adminAuth.resolveSession(token))!;
}

test('the one-time password signs in; the password is stored only as a hash', async () => {
  const { password } = await ctx.adminAuth.createAccount({ username: 'ops', displayName: 'Ops', role: 'OPERATOR' }, null);
  const stored = await ctx.prisma.administrator.findUniqueOrThrow({ where: { username: 'ops' } });
  assert.ok(stored.passwordHash.startsWith('scrypt$'));
  assert.ok(!stored.passwordHash.includes(password));
  const { token, admin } = await ctx.adminAuth.login({ username: 'ops', password }, undefined, undefined);
  assert.equal(admin.role, 'OPERATOR');
  assert.ok(await ctx.adminAuth.resolveSession(token));
});

test('five wrong passwords lock the username for a while', async () => {
  const { password } = await ctx.adminAuth.createAccount({ username: 'ops', displayName: 'Ops', role: 'OPERATOR' }, null);
  for (let i = 0; i < 5; i += 1) {
    await rejectsWith(ctx.adminAuth.login({ username: 'ops', password: 'wrong' }, '2.2.2.2', undefined), 'ADMIN_LOGIN_INVALID');
  }
  await rejectsWith(ctx.adminAuth.login({ username: 'ops', password }, '2.2.2.2', undefined), 'ADMIN_LOGIN_LOCKED');
});

test('disabling an account ends its sessions; you cannot disable yourself', async () => {
  const boss = await superAdmin();
  const { password } = await ctx.adminAuth.createAccount({ username: 'sales', displayName: 'Sales', role: 'SALES' }, boss.id);
  const { token } = await ctx.adminAuth.login({ username: 'sales', password }, undefined, undefined);
  const sales = await ctx.prisma.administrator.findUniqueOrThrow({ where: { username: 'sales' } });
  await ctx.adminAuth.setDisabled(sales.id, true, boss);
  assert.equal(await ctx.adminAuth.resolveSession(token), null);
  await rejectsWith(ctx.adminAuth.login({ username: 'sales', password }, undefined, undefined), 'ADMIN_LOGIN_INVALID');
  await rejectsWith(ctx.adminAuth.setDisabled(boss.id, true, boss), 'ADMIN_CANNOT_DISABLE_SELF');
});

test('a manual top-up changes credits and is written to the audit log', async () => {
  const boss = await superAdmin();
  const user = await createDriver(ctx);
  const summary = await ctx.adminData.changeCredits(user, { type: 'TOPUP', amount: 50, note: '轉數快 #1' }, boss);
  assert.deepEqual(summary.balance, { amount: 50, currency: 'HKD' });
  const log = await ctx.prisma.adminAuditLog.findFirstOrThrow({ where: { action: 'credits.topup' } });
  assert.equal(log.targetId, user);
  await rejectsWith(ctx.adminData.changeCredits(user, { type: 'TOPUP', amount: -5, note: 'x' }, boss), 'TOPUP_MUST_BE_POSITIVE');
});

test('a plan gift lifts the quota until it is ended', async () => {
  const boss = await superAdmin();
  const user = await createDriver(ctx);
  const gifted = await ctx.adminData.createOverride(user, { planKey: 'company', reason: 'Master Travel 客戶' }, boss);
  assert.equal(gifted.entitlements.orderCreate.quota, null);
  const ended = await ctx.adminData.endOverride(user, gifted.overrides[0].id, boss);
  assert.equal(ended.entitlements.orderCreate.quota, 10);
  assert.equal(ended.overrides[0].active, false);
});

test('ending the free period from the admin takes effect immediately', async () => {
  const boss = await superAdmin();
  const catalogue = await ctx.adminData.createPolicy({ name: '上線全站免費期', planKey: 'company' }, boss);
  const user = await createDriver(ctx);
  assert.equal((await ctx.entitlements.check(user, 'order.create')).quota, null);
  await ctx.adminData.updatePolicy(catalogue.policies[0].id, { active: false }, boss);
  assert.equal((await ctx.entitlements.check(user, 'order.create')).quota, 10);
});

test('the admin sees the money marks, filters by them, and counts what is still open', async () => {
  const boss = await superAdmin();
  const dispatcher = await createDriver(ctx);
  const driver = await createDriver(ctx);
  const done = await ctx.orders.create(dispatcher, uniqueOrder());
  await ctx.orders.claim(done.code, driver);
  await ctx.orders.complete(driver, done.id);
  const own = await ctx.orders.create(dispatcher, uniqueOrder({ selfDrive: true }));
  await ctx.orders.complete(dispatcher, own.id);
  await ctx.orders.create(dispatcher, uniqueOrder());

  const page = { page: 1, by: 'pickup' as const };
  let dashboard = await ctx.adminData.dashboard();
  assert.deepEqual(dashboard.money, { unpaidCompleted: 2, unsettledCompleted: 1 }, '這單我自己做 has nobody to settle with');
  assert.equal((await ctx.adminData.listOrders({ ...page, money: 'UNPAID' }, 'SUPER_ADMIN')).total, 2);
  const unsettled = await ctx.adminData.listOrders({ ...page, money: 'UNSETTLED' }, 'SUPER_ADMIN');
  assert.deepEqual(unsettled.items.map((item) => item.id), [done.id]);
  assert.equal(unsettled.items[0].selfDrive, false);

  await ctx.orders.setPayment(dispatcher, done.id, { paid: true });
  await ctx.orders.setSettlement(dispatcher, done.id, { settled: true });
  dashboard = await ctx.adminData.dashboard();
  assert.deepEqual(dashboard.money, { unpaidCompleted: 1, unsettledCompleted: 0 });
  const detail = await ctx.adminData.getOrder(done.id, boss);
  assert.ok(detail.payment.paidAt && detail.payment.settledAt);
  assert.deepEqual([detail.selfDrive, detail.fromBooking, detail.tripGroup], [false, false, null]);
  assert.equal((await ctx.adminData.getOrder(own.id, boss)).selfDrive, true);

  const user = await ctx.adminData.getUser(dispatcher);
  assert.equal(user.paymentMethods, 0);
  assert.equal(user.profilePage, null);
});

test('停用: a suspended user is signed out and cannot sign in until restored', async () => {
  const boss = await superAdmin();
  const user = await ctx.prisma.user.create({ data: { countryCode: '+852', phone: '61234567' } });
  await ctx.developmentLogin.update({ enabled: true, code: '246810' }, 'test');
  await ctx.auth.requestCode({ countryCode: '+852', phone: '61234567' }, undefined);
  const { token } = await ctx.auth.verifyCode({ countryCode: '+852', phone: '61234567', code: '246810' }, undefined);
  assert.ok(await ctx.auth.resolveSession(token));

  const suspended = await ctx.adminData.suspendUser(user.id, { reason: '重複發假單' }, boss);
  assert.ok(suspended.suspendedAt);
  assert.equal(suspended.suspendedReason, '重複發假單');
  assert.equal(await ctx.auth.resolveSession(token), null, 'signed out everywhere');
  await rejectsWith(ctx.adminData.suspendUser(user.id, { reason: 'again' }, boss), 'USER_ALREADY_SUSPENDED');
  await ctx.prisma.verificationCode.deleteMany();
  await ctx.auth.requestCode({ countryCode: '+852', phone: '61234567' }, undefined);
  await rejectsWith(ctx.auth.verifyCode({ countryCode: '+852', phone: '61234567', code: '246810' }, undefined), 'ACCOUNT_SUSPENDED');

  await ctx.adminData.restoreUser(user.id, boss);
  await rejectsWith(ctx.adminData.restoreUser(user.id, boss), 'USER_NOT_SUSPENDED');
  await ctx.prisma.verificationCode.deleteMany();
  await ctx.auth.requestCode({ countryCode: '+852', phone: '61234567' }, undefined);
  assert.ok((await ctx.auth.verifyCode({ countryCode: '+852', phone: '61234567', code: '246810' }, undefined)).token);
  const actions = (await ctx.prisma.adminAuditLog.findMany({ where: { targetId: user.id }, orderBy: { createdAt: 'asc' } })).map((row) => row.action);
  assert.deepEqual(actions, ['user.suspend', 'user.restore']);
});

test('staff cancel an order for its dispatcher and correct a driver\'s details, both on the record', async () => {
  const boss = await superAdmin();
  const dispatcher = await createDriver(ctx);
  const driver = await createDriver(ctx);
  const order = await ctx.orders.create(dispatcher, sampleOrder);
  await ctx.orders.claim(order.code, driver);

  const cancelled = await ctx.adminData.cancelOrder(order.id, { reason: '乘客投訴，出單者失聯' }, boss);
  assert.equal(cancelled.status, 'CANCELLED');
  await rejectsWith(ctx.adminData.cancelOrder(order.id, { reason: 'again' }, boss), 'INVALID_ORDER_STATUS');
  const log = await ctx.prisma.adminAuditLog.findFirstOrThrow({ where: { action: 'order.cancel' } });
  assert.deepEqual(log.detail, { reason: '乘客投訴，出單者失聯' });

  const profile = { name: '改名師傅', vehicleOwnership: 'HK' as const, plateType: 'SINGLE' as const, hkPlate: 'XY 999', vehicleType: '埃爾法', hidePlates: false };
  const saved = await ctx.adminData.saveUserProfile(driver, profile, boss);
  assert.equal(saved.profile?.name, '改名師傅');
  assert.equal(saved.profile?.hkPlate, 'XY 999');
  const change = await ctx.prisma.adminAuditLog.findFirstOrThrow({ where: { action: 'user.profile.update' } });
  assert.ok((change.detail as { changed: string[] }).changed.includes('name'));
});

test('sales staff see orders but not passengers', async () => {
  const boss = await superAdmin();
  const dispatcher = await createDriver(ctx);
  const order = await ctx.orders.create(dispatcher, sampleOrder);
  const sales = { ...boss, role: 'SALES' as const };
  assert.equal((await ctx.adminData.getOrder(order.id, sales)).passenger, null);
  assert.equal((await ctx.adminData.getOrder(order.id, boss)).passenger?.contact, sampleOrder.passengerContact);
  assert.equal(await ctx.prisma.adminAuditLog.count({ where: { action: 'order.viewPassenger' } }), 1);
});

test('a complaint about a 名片頁: found by its link, taken down until restored, a photo and a group removed', async () => {
  const boss = await superAdmin();
  const owner = await createDriver(ctx, '陳師傅');
  const page = await ctx.profilePages.update(owner, { published: true, intro: '十年經驗', whatsapp: '+852 6000 0000' });
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
  const withPhoto = await ctx.profilePages.addPhoto(owner, jpeg);
  const photoId = withPhoto.photos[0].id;
  const png = `data:image/png;base64,${Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]).toString('base64')}`;
  const [group] = await ctx.groupInvites.create(owner, { platform: 'WECHAT', name: '', qrImage: png, showOnClaimPage: true });

  const found = await ctx.adminData.listUsers({ q: `https://md.test/p/${page.code}?from=wechat`, page: 1 });
  assert.deepEqual(found.items.map((item) => item.id), [owner], 'the page link finds its owner');

  const detail = await ctx.adminData.getUser(owner);
  assert.equal(detail.profilePage?.intro, '十年經驗');
  assert.equal(detail.profilePage?.url, `https://md.test/p/${page.code}`, 'the same link the driver shares');
  assert.deepEqual(detail.profilePage?.photoIds, [photoId]);
  assert.equal(detail.groupInvites[0].hasQr, true);
  assert.equal((await ctx.adminData.pagePhoto(owner, photoId)).mime, 'image/jpeg');
  assert.ok(await ctx.adminData.groupQr(owner, group.id));

  const blocked = await ctx.adminData.blockPage(owner, { reason: '照片含廣告' }, boss);
  assert.equal(blocked.profilePage?.published, false);
  assert.equal(blocked.profilePage?.blockedReason, '照片含廣告');
  await rejectsWith(ctx.profilePages.publicPage(page.code), 'PROFILE_PAGE_NOT_FOUND');
  await rejectsWith(ctx.profilePages.update(owner, { published: true }), 'PROFILE_PAGE_BLOCKED');
  assert.equal((await ctx.profilePages.mine(owner)).blocked?.reason, '照片含廣告', 'the owner is told why');
  await rejectsWith(ctx.adminData.blockPage(owner, { reason: '再一次' }, boss), 'PROFILE_PAGE_NOT_BLOCKABLE');

  const restored = await ctx.adminData.restorePage(owner, boss);
  assert.equal(restored.profilePage?.blockedAt, null);
  assert.equal(restored.profilePage?.published, false, 'the owner publishes it again themselves');
  await ctx.profilePages.update(owner, { published: true });

  const withoutPhoto = await ctx.adminData.removePagePhoto(owner, photoId, { reason: '不雅照片' }, boss);
  assert.deepEqual(withoutPhoto.profilePage?.photoIds, []);
  const withoutGroup = await ctx.adminData.removeGroupInvite(owner, group.id, { reason: '廣告群' }, boss);
  assert.deepEqual(withoutGroup.groupInvites, []);
  await rejectsWith(ctx.adminData.removeGroupInvite(owner, group.id, { reason: '廣告群' }, boss), 'GROUP_INVITE_NOT_FOUND');

  const log = await ctx.prisma.adminAuditLog.findMany({ where: { targetId: owner }, orderBy: { createdAt: 'asc' } });
  assert.deepEqual(log.map((entry) => entry.action), ['profile-page.block', 'profile-page.restore', 'profile-page.photo.remove', 'group-invite.remove']);
});

test("the user detail shows what the user turned off and their latest notifications", async () => {
  const dispatcher = await createDriver(ctx);
  const driver = await createDriver(ctx);
  await ctx.notifications.saveSettings(dispatcher, { off: ['BOOKINGS'] });
  const order = await ctx.orders.create(dispatcher, sampleOrder);
  await ctx.orders.claim(order.code, driver);
  const { notifications } = await ctx.adminData.getUser(dispatcher);
  assert.deepEqual(notifications.off, ['BOOKINGS']);
  assert.deepEqual(notifications.recent.map((item) => [item.kind, item.read]), [['ORDER_CLAIMED', false]]);
});

test('the order list narrows to some days, by trip date or by the day it was put out', async () => {
  const dispatcher = await createDriver(ctx);
  const early = await ctx.orders.create(dispatcher, uniqueOrder());
  const late = await ctx.orders.create(dispatcher, uniqueOrder());
  await ctx.prisma.order.update({ where: { id: early.id }, data: { pickupAt: new Date('2026-11-02T23:30:00+08:00'), createdAt: new Date('2026-10-01T10:00:00+08:00') } });
  await ctx.prisma.order.update({ where: { id: late.id }, data: { pickupAt: new Date('2026-11-03T00:30:00+08:00'), createdAt: new Date('2026-10-02T10:00:00+08:00') } });
  const list = (query: Partial<{ by: 'pickup' | 'created'; from: string; to: string }>) =>
    ctx.adminData.listOrders({ page: 1, by: 'pickup', ...query }, 'SUPER_ADMIN').then((result) => result.items.map((item) => item.id));

  assert.deepEqual(await list({ from: '2026-11-02', to: '2026-11-02' }), [early.id], 'Hong Kong days: 23:30 is still the 2nd');
  assert.deepEqual(await list({ from: '2026-11-03' }), [late.id]);
  assert.deepEqual(await list({ from: '2026-11-01', to: '2026-11-30' }), [late.id, early.id], 'latest trip first');
  assert.deepEqual(await list({ by: 'created', to: '2026-10-01' }), [early.id]);
});

test('the user list shows drivers, those without driver details, published pages or suspended accounts', async () => {
  const driver = await createDriver(ctx, '有資料');
  const bare = await ctx.prisma.user.create({ data: { countryCode: '+86', phone: '13800000001' } });
  const suspended = await createDriver(ctx, '被停用');
  await ctx.prisma.user.update({ where: { id: suspended }, data: { suspendedAt: new Date(), suspendedReason: '測試' } });
  await ctx.profilePages.update(driver, { published: true, intro: '' });
  const ids = (status?: 'DRIVER' | 'NO_PROFILE' | 'PAGE_PUBLISHED' | 'PAGE_BLOCKED' | 'SUSPENDED') =>
    ctx.adminData.listUsers({ page: 1, status }).then((result) => result.items.map((item) => item.id).sort());

  assert.deepEqual(await ids('DRIVER'), [driver, suspended].sort());
  assert.deepEqual(await ids('NO_PROFILE'), [bare.id]);
  assert.deepEqual(await ids('PAGE_PUBLISHED'), [driver]);
  assert.deepEqual(await ids('PAGE_BLOCKED'), []);
  assert.deepEqual(await ids('SUSPENDED'), [suspended]);
  assert.deepEqual((await ctx.adminData.listUsers({ page: 1, q: bare.id })).items.map((item) => item.id), [bare.id], 'found by 帳戶 ID');
  assert.deepEqual((await ctx.adminData.listUsers({ page: 1, status: 'SUSPENDED' })).summary, { all: 3, drivers: 2, published: 1, blockedPages: 0, suspended: 1 }, 'the cards count everyone');
});

test('PAGE_BLOCKED filter, dashboard radar, audit filters, and global deals list', async () => {
  const boss = await superAdmin();
  const driver = await createDriver(ctx, '特價車司機');
  await ctx.profilePages.update(driver, { published: true, intro: '' });
  await ctx.adminData.blockPage(driver, { reason: '測試下架' }, boss);
  const blocked = await ctx.adminData.listUsers({ page: 1, status: 'PAGE_BLOCKED' });
  assert.deepEqual(blocked.items.map((item) => item.id), [driver]);
  assert.equal(blocked.items[0].pageBlocked, true);
  assert.equal(blocked.summary.blockedPages, 1);

  await ctx.prisma.appSetting.upsert({
    where: { id: 'default' },
    create: { id: 'default', announcementEnabled: true, announcementText: '系統維護' },
    update: { announcementEnabled: true, announcementText: '系統維護' },
  });
  await ctx.appReviewLogin.update({ enabled: true, countryCode: '+86', phone: '13800009999', code: '654321' }, 'boss');
  await ctx.prisma.smsMessage.create({
    data: { route: 'DOMESTIC', provider: 'SMS253', countryCode: '+86', phone: '13800001111', purpose: 'OTP', status: 'failed' },
  });
  await ctx.prisma.smsMessage.create({
    data: {
      route: 'INTERNATIONAL',
      provider: 'ACCESSYOU',
      countryCode: '+852',
      phone: '91234567',
      purpose: 'OTP',
      status: 'sent',
      costMicros: 300_000,
      costCurrency: 'HKD',
    },
  });
  const dash = await ctx.adminData.dashboard();
  assert.equal(dash.radar.announcement.enabled, true);
  assert.equal(dash.radar.announcement.text, '系統維護');
  assert.equal(dash.radar.appReviewLogin.enabled, true);
  assert.equal(dash.radar.appReviewLogin.phone, '+86 13800009999');
  assert.equal(dash.radar.blockedPages, 1);
  assert.equal(dash.radar.smsFailedToday, 1);
  assert.equal(dash.smsCost.today.sent, 1);
  assert.equal(dash.smsCost.today.failed, 1);
  assert.deepEqual(dash.smsCost.today.totals, [{ currency: 'HKD', amount: 0.3 }]);
  assert.deepEqual(dash.smsCost.thisMonth.totals, [{ currency: 'HKD', amount: 0.3 }]);

  const deal = await ctx.deals.create(driver, {
    pickupAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    origin: '香港機場',
    destination: '深圳灣',
    price: 580,
    currency: 'HKD',
    autoAccept: false,
  });
  const allDeals = await ctx.adminData.listDeals({ page: 1, q: '深圳灣', state: 'OPEN' });
  assert.equal(allDeals.total, 1);
  assert.equal(allDeals.items[0].id, deal.id);
  assert.equal(allDeals.items[0].driver.id, driver);

  const auditRes = await ctx.audit.list({ page: 1, category: 'USERS', adminId: boss.id, q: driver });
  assert.ok(auditRes.total >= 1);
  assert.ok(auditRes.items.some((entry) => entry.action === 'profile-page.block'));
  assert.ok(auditRes.admins.some((a) => a.id === boss.id));
});

test('one user\'s orders: those they put out, those they drove, or both; with a status and the money marks at once', async () => {
  const dispatcher = await createDriver(ctx);
  const driver = await createDriver(ctx);
  const other = await createDriver(ctx);
  const theirs = await ctx.orders.create(dispatcher, uniqueOrder());
  await ctx.orders.claim(theirs.code, driver);
  const driven = await ctx.orders.create(other, uniqueOrder());
  await ctx.orders.claim(driven.code, dispatcher);
  await ctx.orders.complete(dispatcher, driven.id);
  await ctx.orders.create(other, uniqueOrder());
  const ids = (query: { user: string; role?: 'dispatcher' | 'driver'; status?: 'COMPLETED'; money?: 'UNPAID' }) =>
    ctx.adminData.listOrders({ page: 1, by: 'pickup', ...query }, 'SUPER_ADMIN').then((result) => result.items.map((item) => item.id).sort());

  assert.deepEqual(await ids({ user: dispatcher, role: 'dispatcher' }), [theirs.id]);
  assert.deepEqual(await ids({ user: dispatcher, role: 'driver' }), [driven.id]);
  assert.deepEqual(await ids({ user: dispatcher }), [theirs.id, driven.id].sort());
  assert.deepEqual(await ids({ user: dispatcher, money: 'UNPAID', status: 'COMPLETED' }), [driven.id], 'a status and a money mark narrow together');
});

test('刪除用戶: refused while a trip with someone else is under way, then everything of the user goes', async () => {
  const boss = await superAdmin();
  const gone = await createDriver(ctx, '要刪的師傅');
  const driver = await createDriver(ctx, '接單師傅');
  const other = await createDriver(ctx, '別的出單者');

  // The user's own orders: one another driver has, one they drive themselves, one nobody took.
  const taken = await ctx.orders.create(gone, uniqueOrder());
  await ctx.orders.claim(taken.code, driver);
  const own = await ctx.orders.create(gone, uniqueOrder({ selfDrive: true }));
  const open = await ctx.orders.create(gone, uniqueOrder());
  // Another dispatcher's order the user took.
  const theirs = await ctx.orders.create(other, uniqueOrder());
  await ctx.orders.claim(theirs.code, gone);

  const before = await ctx.adminData.userDeletion(gone);
  assert.deepEqual(new Set(before.blocking.map((order) => `${order.id}:${order.role}`)), new Set([`${taken.id}:DISPATCHED`, `${theirs.id}:CLAIMED`]));
  assert.deepEqual([before.dispatchedOrders, before.claimedOrdersKept], [3, 1]);
  await rejectsWith(ctx.adminData.deleteUser(gone, { reason: '用戶要求刪除' }, boss), 'USER_HAS_ACTIVE_ORDERS');
  assert.ok(await ctx.prisma.user.findUnique({ where: { id: gone } }), 'nothing deleted');

  await ctx.orders.complete(driver, taken.id);
  await ctx.orders.setSettlement(gone, taken.id, { settled: true });
  await ctx.orders.complete(gone, theirs.id);
  assert.equal((await ctx.adminData.userDeletion(gone)).blocking.length, 0);

  // What else the user has: a 名片頁 photo, a 客服 file, a sign-in code, another dispatcher's note on them.
  const page = await ctx.prisma.profilePage.create({ data: { userId: gone, code: 'DELME001' } });
  await ctx.mediaStorage.put(`profile/${page.id}/photo1.jpg`, Buffer.from('photo'), 'image/jpeg');
  await ctx.prisma.profilePhoto.create({ data: { id: 'photo1', pageId: page.id, storageKey: `profile/${page.id}/photo1.jpg`, mimeType: 'image/jpeg', sizeBytes: 5 } });
  const conversation = await ctx.prisma.supportConversation.create({ data: { userId: gone } });
  await ctx.mediaStorage.put(`support/${conversation.id}/media1.jpg`, Buffer.from('media'), 'image/jpeg');
  await ctx.prisma.supportMedia.create({
    data: { id: 'media1', conversationId: conversation.id, kind: 'IMAGE', mimeType: 'image/jpeg', sizeBytes: 5, storageKey: `support/${conversation.id}/media1.jpg`, checksum: 'x', expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) },
  });
  const user = await ctx.prisma.user.findUniqueOrThrow({ where: { id: gone } });
  const beforeDelete = Date.now();
  const liveCode = await ctx.prisma.verificationCode.create({
    data: { countryCode: user.countryCode, phone: user.phone, codeHash: 'x', expiresAt: new Date(beforeDelete + 10 * 60_000) },
  });
  await ctx.prisma.verificationCode.create({
    data: {
      countryCode: user.countryCode,
      phone: user.phone,
      mode: 'SMS',
      codeHash: 'y',
      consumedAt: new Date(beforeDelete),
      expiresAt: new Date(beforeDelete + 10 * 60_000),
    },
  });
  await ctx.prisma.smsMessage.create({
    data: {
      route: 'INTERNATIONAL',
      provider: 'ACCESSYOU',
      countryCode: user.countryCode,
      phone: user.phone,
      purpose: 'OTP',
      status: 'sent',
      costMicros: 300_000,
      costCurrency: 'HKD',
    },
  });
  await ctx.prisma.driverNote.create({ data: { ownerId: other, driverId: gone, favorite: true, note: '準時' } });
  assert.ok(await ctx.prisma.notification.findFirst({ where: { userId: driver, orderId: taken.id } }), 'the driver was told about the user’s order');

  assert.deepEqual(await ctx.adminData.deleteUser(gone, { reason: '用戶要求刪除' }, boss, '1.1.1.1'), {
    deleted: true,
    dispatchedOrders: 3,
    claimedOrdersKept: 1,
    masterbox: 'skipped',
  });
  const afterDelete = Date.now();

  assert.equal(await ctx.prisma.user.findUnique({ where: { id: gone } }), null);
  assert.equal(await ctx.prisma.order.count({ where: { id: { in: [taken.id, own.id, open.id] } } }), 0, 'the user’s orders are gone');
  assert.equal(await ctx.prisma.orderClaim.count({ where: { OR: [{ driverId: gone }, { orderId: taken.id }] } }), 0);
  assert.equal(await ctx.prisma.notification.count({ where: { orderId: { in: [taken.id, own.id, open.id] } } }), 0, 'nobody keeps a line about them');
  assert.equal(await ctx.prisma.profilePage.count({ where: { userId: gone } }), 0);
  assert.equal(await ctx.prisma.supportConversation.count({ where: { userId: gone } }), 0);
  assert.equal(await ctx.mediaStorage.read(`profile/${page.id}/photo1.jpg`), null, 'photo file removed');
  assert.equal(await ctx.mediaStorage.read(`support/${conversation.id}/media1.jpg`), null, '客服 file removed');
  assert.equal(await ctx.prisma.smsMessage.count({ where: { countryCode: user.countryCode, phone: user.phone } }), 1, 'SMS record stays for cost and delivery stats');
  assert.equal(await ctx.prisma.verificationCode.count({ where: { countryCode: user.countryCode, phone: user.phone } }), 2, 'verification code history stays');
  const expiredCode = await ctx.prisma.verificationCode.findUniqueOrThrow({ where: { id: liveCode.id } });
  assert.equal(expiredCode.consumedAt, null);
  assert.ok(expiredCode.expiresAt.getTime() <= afterDelete, 'unused live code is expired immediately');
  assert.equal(await ctx.prisma.driverNote.count({ where: { driverId: gone } }), 0);

  // The other dispatcher's order stays theirs, finished, with no trace of the user but when it was taken.
  const kept = await ctx.prisma.order.findUniqueOrThrow({ where: { id: theirs.id } });
  assert.deepEqual([kept.status, kept.dispatcherId, kept.claimedById], ['COMPLETED', other, null]);
  assert.ok(kept.claimedAt);
  const detail = await ctx.adminData.getOrder(theirs.id, boss);
  assert.deepEqual([detail.driver, detail.driverDeleted, detail.claims.length], [null, true, 0]);
  const listed = await ctx.adminData.listOrders({ page: 1, by: 'pickup', user: other, role: 'dispatcher' }, 'SUPER_ADMIN');
  assert.deepEqual(listed.items.map((item) => [item.id, item.driverDeleted]), [[theirs.id, true]]);
  assert.ok(await ctx.prisma.user.findUnique({ where: { id: driver } }), 'the other users stay');

  const audit = await ctx.prisma.adminAuditLog.findFirstOrThrow({ where: { action: 'user.delete' } });
  assert.equal(audit.targetId, gone);
  assert.deepEqual(audit.detail, { phone: `${user.countryCode} ${user.phone}`, name: '要刪的師傅', dispatchedOrders: 3, claimedOrdersKept: 1, reason: '用戶要求刪除' });
  await rejectsWith(ctx.adminData.deleteUser(gone, { reason: 'again' }, boss), 'USER_NOT_FOUND');
});

test('刪除用戶: a 接駁 order goes with every leg; a leg another driver still has stops it', async () => {
  const boss = await superAdmin();
  const gone = await createDriver(ctx);
  const driver = await createDriver(ctx);
  const transfer = {
    ...sampleOrder,
    origin: '香港',
    destination: '廣州',
    transfer: { place: '深圳灣口岸', pickupAt: '2026-10-15T16:00:00+08:00', requiredPlates: ['MAINLAND' as const], selfDriveLeg: null },
  };
  const order = await ctx.orders.create(gone, transfer);
  const legs = order.journey!.legs;
  assert.equal(legs.length, 2);
  const second = await ctx.prisma.order.findUniqueOrThrow({ where: { journeyId_legIndex: { journeyId: order.id, legIndex: 2 } } });
  await ctx.orders.claim(second.code, driver);

  const blocked = await ctx.adminData.userDeletion(gone);
  assert.deepEqual(blocked.blocking.map((leg) => [leg.id, leg.legIndex]), [[second.id, 2]]);
  await rejectsWith(ctx.adminData.deleteUser(gone, { reason: '測試' }, boss), 'USER_HAS_ACTIVE_ORDERS');

  await ctx.orders.complete(driver, second.id);
  const result = await ctx.adminData.deleteUser(gone, { reason: '測試' }, boss);
  assert.equal(result.dispatchedOrders, 2);
  assert.equal(await ctx.prisma.order.count({ where: { OR: [{ id: order.id }, { journeyId: order.id }] } }), 0);
});

test('刪除用戶: a 拼車 still taking seats, or with passengers holding seats, stops it until the driver cancels it', async () => {
  const boss = await superAdmin();
  const gone = await createDriver(ctx, '開拼車師傅');
  await ctx.prisma.driverProfile.update({ where: { userId: gone }, data: { seats: 7, vehicleType: '7座' } });
  const pickupAt = new Date(Date.now() + 24 * 3_600_000).toISOString();
  const trip = { pickupAt, origin: '深圳灣口岸', destination: '香港國際機場', seats: 4, seatPrice: { amount: 200, currency: 'HKD' } };

  // Still taking seats, nobody yet: the link is out there.
  const open = await ctx.carpools.create(gone, carpoolCreateSchema.parse(trip));
  let blocking = (await ctx.adminData.userDeletion(gone)).blocking;
  assert.deepEqual(blocking.map((item) => [item.id, item.role, item.parties]), [[open.id, 'CARPOOL', 0]]);

  // Stopped taking seats, one party waiting for the driver: still stops it.
  await ctx.carpools.createSeat(open.code, carpoolSeatCreateSchema.parse({ passengers: 2, luggage: 1, pickupPoint: '深圳灣口岸', passengerName: '乘客', passengerContact: '+852 61234567' }), '10.0.0.9');
  await ctx.carpools.close(gone, open.id);
  blocking = (await ctx.adminData.userDeletion(gone)).blocking;
  assert.deepEqual(blocking.map((item) => [item.id, item.parties]), [[open.id, 1]]);
  await rejectsWith(ctx.adminData.deleteUser(gone, { reason: '用戶要求刪除' }, boss), 'USER_HAS_ACTIVE_ORDERS');

  // Stopped with nobody holding a seat does not stop it, nor does a cancelled one.
  const empty = await ctx.carpools.create(gone, carpoolCreateSchema.parse({ ...trip, origin: '福田口岸' }));
  await ctx.carpools.close(gone, empty.id);
  await ctx.carpools.cancel(gone, open.id);
  assert.equal((await ctx.adminData.userDeletion(gone)).blocking.length, 0);
  await ctx.adminData.deleteUser(gone, { reason: '用戶要求刪除' }, boss);
  assert.equal(await ctx.prisma.carpool.count({ where: { driverId: gone } }), 0);
  assert.equal(await ctx.prisma.carpoolSeat.count({ where: { carpoolId: open.id } }), 0);
});

test('裝置與版本: listUsers and getUser report active native/web devices, build updates, and pushToken backfill', async () => {
  await ctx.developmentLogin.update({ enabled: true, code: '246810' }, 'test');

  // Sign in with iOS App headers
  await ctx.auth.requestCode({ countryCode: '+852', phone: '62345678' }, undefined);
  const iosLogin = await ctx.auth.verifyCode(
    { countryCode: '+852', phone: '62345678', code: '246810' },
    {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15',
      client: 'IOS_APP',
      appVersion: '1.0.0',
      appBuild: 13,
      ipRegion: '香港',
    },
  );
  // Simulate upgrading to build 14 and moving to Guangdong via resolveSession metadata refresh
  const refreshed = await ctx.auth.resolveSession(iosLogin.token, new Date(Date.now() + 60_000), {
    client: 'IOS_APP',
    appVersion: '1.0.1',
    appBuild: 14,
    ipRegion: '中国 · 广东',
  });
  assert.ok(refreshed);

  // Add a second active WeChat session with older lastSeenAt
  await ctx.prisma.session.create({
    data: {
      userId: iosLogin.user.id,
      tokenHash: 'wechat-older-session-hash',
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) MicroMessenger/8.0.50',
      client: 'WECHAT',
      createdAt: new Date(Date.now() - 3 * 86_400_000),
      lastSeenAt: new Date(Date.now() - 86_400_000),
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });

  // Add a legacy session without headers, backfilled via pushToken registration
  await ctx.auth.requestCode({ countryCode: '+852', phone: '63456789' }, undefined);
  const legacyLogin = await ctx.auth.verifyCode(
    { countryCode: '+852', phone: '63456789', code: '246810' },
    'Mozilla/5.0 (Linux; Android 14; SM-S9280 Build/UP1A.231005.007; wv)',
  );
  const legacySession = await ctx.auth.resolveSession(legacyLogin.token);
  assert.ok(legacySession);
  await ctx.push.registerToken(legacySession, {
    platform: 'ANDROID',
    token: 'fcm_device_backfill_001',
    appVersion: '1.0.0',
  });

  // Add a user with only a revoked session (fallback in listUsers)
  await ctx.auth.requestCode({ countryCode: '+852', phone: '64567890' }, undefined);
  const revokedLogin = await ctx.auth.verifyCode(
    { countryCode: '+852', phone: '64567890', code: '246810' },
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) MicroMessenger/8.0.55',
  );
  const revokedSession = await ctx.auth.resolveSession(revokedLogin.token);
  assert.ok(revokedSession);
  await ctx.auth.revokeSession(revokedSession.sessionId);

  const list = await ctx.adminData.listUsers({ page: 1 });
  const iosRow = list.items.find((item) => item.id === iosLogin.user.id)!;
  assert.equal(iosRow.activeDeviceCount, 2);
  assert.equal(iosRow.device?.client, 'IOS_APP');
  assert.equal(iosRow.device?.versionLabel, 'v1.0.1 (14)');
  assert.equal(iosRow.device?.deviceLabel, 'iPhone · iOS 18.3');
  assert.equal(iosRow.device?.ipRegion, '中国 · 广东');
  assert.equal(iosRow.device?.active, true);

  const legacyRow = list.items.find((item) => item.id === legacyLogin.user.id)!;
  assert.equal(legacyRow.activeDeviceCount, 1);
  assert.equal(legacyRow.device?.client, 'ANDROID_APP');
  assert.equal(legacyRow.device?.versionLabel, 'v1.0.0');
  assert.equal(legacyRow.device?.deviceLabel, 'SM-S9280 · Android 14');
  assert.equal(legacyRow.device?.pushEnabled, true);

  const revokedRow = list.items.find((item) => item.id === revokedLogin.user.id)!;
  assert.equal(revokedRow.activeDeviceCount, 0);
  assert.equal(revokedRow.device?.client, 'WECHAT');
  assert.equal(revokedRow.device?.versionLabel, '微信 8.0.55');
  assert.equal(revokedRow.device?.active, false);
  assert.equal(revokedRow.device?.status, 'REVOKED');

  const detail = await ctx.adminData.getUser(iosLogin.user.id);
  assert.equal(detail.devices.length, 2);
  assert.equal(detail.devices[0].client, 'IOS_APP');
  assert.equal(detail.devices[0].versionLabel, 'v1.0.1 (14)');
  assert.equal(detail.devices[0].ipRegion, '中国 · 广东');
  assert.equal(detail.devices[1].client, 'WECHAT');
  assert.equal(detail.devices[1].versionLabel, '微信 8.0.50');
});

test('poolBlock removes open pool orders, blocks new pool listings, and restores cleanly; limits & spam abuse snapshot work', async () => {
  const boss = await superAdmin();
  const dispatcher = await createDriver(ctx, '測試派單');
  const openOrder = await ctx.orders.create(dispatcher, uniqueOrder({ pickupAt: daysFromNow(2), inPool: true }));
  assert.equal(openOrder.inPool, true);

  const blocked = await ctx.adminData.blockUserPool(dispatcher, { reason: '疑似洗版接單池' }, boss);
  assert.ok(blocked.poolBlockedAt);
  assert.equal(blocked.poolBlockedReason, '疑似洗版接單池');
  const afterBlock = await ctx.orders.getForParticipant(dispatcher, openOrder.id);
  assert.equal(afterBlock.inPool, false, 'existing OPEN pool orders are pulled out');

  await rejectsWith(ctx.orders.create(dispatcher, uniqueOrder({ pickupAt: daysFromNow(3), inPool: true })), 'POOL_BLOCKED');
  await rejectsWith(ctx.orders.setPool(dispatcher, openOrder.id, { inPool: true }), 'POOL_BLOCKED');

  const list = await ctx.adminData.listUsers({ page: 1 });
  assert.equal(list.items.find((u) => u.id === dispatcher)?.poolBlocked, true);

  const restored = await ctx.adminData.restoreUserPool(dispatcher, boss);
  assert.equal(restored.poolBlockedAt, null);
  const again = await ctx.orders.setPool(dispatcher, openOrder.id, { inPool: true });
  assert.equal(again.inPool, true);

  const updatedLimits = await ctx.site.updateLimits(
    { orderCreatePerMinute: 8, openPoolOrdersPerDriver: 12, carpoolSeatPerPhonePerDay: 4, crossDriverPagesPerPhone: 5 },
    'test',
  );
  assert.equal(updatedLimits.orderCreatePerMinute, 8);
  assert.equal(updatedLimits.openPoolOrdersPerDriver, 12);
  assert.equal(updatedLimits.carpoolSeatPerPhonePerDay, 4);
  assert.equal(updatedLimits.crossDriverPagesPerPhone, 5);

  const page = await ctx.profilePages.update(dispatcher, { published: true });
  const sent = await ctx.profilePages.createBooking(
    page.code,
    {
      pickupAt: daysFromNow(3),
      origin: '香港機場',
      destination: '深圳灣口岸',
      passengers: 2,
      luggage: 0,
      transfer: false,
      roundTrip: false,
      passengerName: '垃圾單',
      passengerContact: '+852 67770001',
      locale: 'zh-Hant',
    },
    '8.8.8.8',
  );
  const row = await ctx.prisma.bookingRequest.findUniqueOrThrow({ where: { code: sent.code } });
  await ctx.profilePages.decline(dispatcher, row.id, { spam: true });

  const snap = await ctx.observability.snapshot();
  assert.equal(snap.abuse.spamBookings24h.length, 1);
  assert.equal(snap.abuse.spamBookings24h[0].phone, '+852 67****01');
  assert.equal(snap.abuse.spamBookings24h[0].ip, '8.8.8.8');
  assert.equal(snap.abuse.spamBookings24h[0].count, 1);
});
