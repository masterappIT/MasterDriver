import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { createDriver, rejectsWith, sampleOrder, seedPlans, setupDatabase, type TestContext } from '../test/database';

let ctx: TestContext;

before(async () => {
  ctx = await setupDatabase();
});

beforeEach(async () => {
  await ctx.reset();
});

after(async () => {
  await ctx.prisma.$disconnect();
});

async function signInWithSession(userId: string) {
  const user = await ctx.prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const session = await ctx.prisma.session.create({
    data: {
      userId: user.id,
      tokenHash: `hash-${user.id}-${Math.random()}`,
      expiresAt: new Date('2027-06-01T00:00:00Z'),
    },
  });
  return {
    id: user.id,
    code: user.code,
    countryCode: user.countryCode,
    phone: user.phone,
    locale: user.locale,
    sessionId: session.id,
  };
}

/** Flush fire-and-forget push tasks spawned after order/notification writes. */
const flushAsync = () => new Promise((resolve) => setTimeout(resolve, 40));

test('商店審核測試號碼: bypasses SMS ONLY for the single configured number while real drivers still receive SMS', async () => {
  const now = new Date('2026-12-12T10:00:00+08:00');
  await rejectsWith(
    ctx.appReviewLogin.update({ enabled: true, countryCode: '+86', phone: '', code: '654321' }, 'admin:boss'),
    'APP_REVIEW_PHONE_REQUIRED',
  );

  const saved = await ctx.appReviewLogin.update(
    { enabled: true, countryCode: '+86', phone: '13800009999', code: '654321' },
    'admin:boss',
  );
  assert.equal(saved.enabled, true);
  assert.equal(saved.phone, '13800009999');
  assert.equal('code' in saved, false);
  assert.equal('verificationCodeHash' in saved, false);

  // 1) Review phone: sends NO SMS and signs in with configured code 654321.
  await ctx.auth.requestCode({ countryCode: '+86', phone: '13800009999' }, '1.2.3.4', now);
  assert.equal(ctx.sms.sent.length, 0);
  await rejectsWith(
    ctx.auth.verifyCode({ countryCode: '+86', phone: '13800009999', code: '111111' }, 'iOS', now),
    'OTP_INVALID',
  );
  const reviewSignedIn = await ctx.auth.verifyCode(
    { countryCode: '+86', phone: '13800009999', code: '654321' },
    'iOS',
    now,
  );
  assert.equal(reviewSignedIn.user.phone, '13800009999');

  // 2) Normal real driver phone at the exact same moment: MUST still send real SMS and reject review code!
  await ctx.auth.requestCode({ countryCode: '+86', phone: '13911112222' }, '1.2.3.5', now);
  assert.equal(ctx.sms.sent.length, 1);
  assert.equal(ctx.sms.sent[0].phone, '13911112222');
  await rejectsWith(
    ctx.auth.verifyCode({ countryCode: '+86', phone: '13911112222', code: '654321' }, 'iOS', now),
    'OTP_INVALID',
  );
  const realSignedIn = await ctx.auth.verifyCode(
    { countryCode: '+86', phone: '13911112222', code: ctx.sms.sent[0].code },
    'iOS',
    now,
  );
  assert.equal(realSignedIn.user.phone, '13911112222');
});

test('DevicePushToken: transfers token on same-phone re-login, wipes on logout/suspend, and drops unregistered tokens', async () => {
  await seedPlans(ctx, 20);
  const driverA = await createDriver(ctx, '甲師傅');
  const driverB = await createDriver(ctx, '乙師傅');
  const sessionA = await signInWithSession(driverA);
  const sessionB = await signInWithSession(driverB);

  // Driver A registers physical device token_1.
  await ctx.push.registerToken(sessionA, { platform: 'IOS', token: 'apns_device_token_shared_001', appVersion: '1.0.0' });
  // Driver B signs in on the SAME phone and registers token_1 -> ownership transfers to Driver B.
  await ctx.push.registerToken(sessionB, { platform: 'IOS', token: 'apns_device_token_shared_001', appVersion: '1.0.0' });

  const now = new Date('2026-12-20T10:00:00+08:00');
  await ctx.notifications.send(
    {
      userId: driverA,
      kind: 'SUPPORT_REPLY',
      group: 'SUPPORT',
    },
    now,
  );
  await flushAsync();
  assert.equal(ctx.pushSender.sent.length, 0, 'Driver A must not push to a phone now signed into Driver B');

  // Driver B receives their push; then signs out -> token wiped immediately.
  await ctx.notifications.send({ userId: driverB, kind: 'SUPPORT_REPLY', group: 'SUPPORT' }, now);
  await flushAsync();
  assert.equal(ctx.pushSender.sent.length, 1);
  assert.equal(ctx.pushSender.sent[0].content.path, '/support');

  ctx.pushSender.reset();
  await ctx.auth.revokeSession(sessionB.sessionId, now);
  assert.equal(await ctx.prisma.devicePushToken.count({ where: { userId: driverB } }), 0);

  // Unregistered token response cleans up dead token automatically.
  const sessionA2 = await signInWithSession(driverA);
  await ctx.push.registerToken(sessionA2, { platform: 'ANDROID', token: 'fcm_dead_token_000000002' });
  ctx.pushSender.unregisteredTokens.add('fcm_dead_token_000000002');
  await ctx.notifications.send({ userId: driverA, kind: 'BOOKING_NEW', group: 'BOOKINGS' }, now);
  await flushAsync();
  assert.equal(await ctx.prisma.devicePushToken.count({ where: { token: 'fcm_dead_token_000000002' } }), 0);

  // Token rotation on the same session replaces the old token, and per-user tokens are capped at 10.
  await ctx.push.registerToken(sessionA2, { platform: 'ANDROID', token: 'fcm_rot_old_0000000001' });
  await ctx.push.registerToken(sessionA2, { platform: 'ANDROID', token: 'fcm_rot_new_0000000002' });
  assert.equal(await ctx.prisma.devicePushToken.count({ where: { token: 'fcm_rot_old_0000000001' } }), 0);

  for (let i = 0; i < 12; i += 1) {
    const extraSession = await signInWithSession(driverA);
    await ctx.push.registerToken(extraSession, { platform: 'IOS', token: `apns_cap_tok_${String(i).padStart(4, '0')}_0000` });
  }
  assert.equal(await ctx.prisma.devicePushToken.count({ where: { userId: driverA } }), 10, 'capped at 10 newest tokens per user');
});

test('接單池新單推播 & 60s 定時巡檢: respects POOL switch, 先給常用司機 30 分鐘, and fires CONTACT_REVEALED / ORDER_UNCLAIMED once', async () => {
  await seedPlans(ctx, 20);
  // Base clock 2 days ahead of real wall-clock so DB-default `createdAt` is always before future reminders.
  const now = new Date(Date.now() + 2 * 86_400_000);
  const plusMinutes = (mins: number) => new Date(now.getTime() + mins * 60_000);
  const dispatcher = await createDriver(ctx, '派單師傅');
  const favoriteDriver = await createDriver(ctx, '常用師傅');
  const normalDriver = await createDriver(ctx, '普通師傅');
  const mutedDriver = await createDriver(ctx, '靜音師傅');
  await ctx.prisma.user.update({ where: { id: normalDriver }, data: { locale: 'zh-Hans' } });
  await ctx.prisma.user.update({ where: { id: mutedDriver }, data: { notificationsOff: ['POOL'] } });

  // Unprofiled user has a push token too, but cannot claim orders so should NOT receive pool broadcasts.
  const unprofiled = await ctx.prisma.user.create({ data: { countryCode: '+86', phone: '13700001111' } });

  for (const [uid, tok] of [
    [dispatcher, 'tok_dispatcher_000001'],
    [favoriteDriver, 'tok_favorite_00000002'],
    [normalDriver, 'tok_normal_0000000003'],
    [mutedDriver, 'tok_muted_00000000004'],
    [unprofiled.id, 'tok_unprofiled_000005'],
  ] as const) {
    const sess = await signInWithSession(uid);
    await ctx.push.registerToken(sess, { platform: 'IOS', token: tok });
  }

  // Make favoriteDriver a 常用司機 of dispatcher by completing one claim first.
  const warmup = await ctx.orders.create(dispatcher, { ...sampleOrder, pickupAt: plusMinutes(240).toISOString() }, now);
  await ctx.orders.claim(warmup.code, favoriteDriver, now);
  await ctx.orders.updateDriverNote(dispatcher, favoriteDriver, { favorite: true });
  ctx.pushSender.reset();

  // Create a pool order 330 min (5.5h) ahead with 先給常用司機 30 分鐘 -> at t=0 ONLY favoriteDriver receives push!
  const poolOrder = await ctx.orders.create(
    dispatcher,
    {
      ...sampleOrder,
      pickupAt: plusMinutes(330).toISOString(),
      inPool: true,
      favoritesFirst: true,
      driverPrice: { amount: 800, currency: 'HKD' },
    },
    now,
  );
  await flushAsync();

  assert.deepEqual(
    ctx.pushSender.sent.map((item) => item.target.token),
    ['tok_favorite_00000002'],
  );
  assert.equal(ctx.pushSender.sent[0].content.title, '常用司機優先新單');
  assert.equal(ctx.pushSender.sent[0].content.path, `/o/${poolOrder.code}`);

  // Toggling inPool off and back on during the 30-minute favoritesUntil window must not re-spam favoriteDriver!
  ctx.pushSender.reset();
  await ctx.orders.setPool(dispatcher, poolOrder.id, { inPool: false }, now);
  await ctx.orders.setPool(dispatcher, poolOrder.id, { inPool: true }, now);
  await flushAsync();
  assert.equal(ctx.pushSender.sent.length, 0, 'favorite drivers are not spammed on pool toggle');
  assert.equal(
    await ctx.prisma.notification.count({ where: { userId: { in: [favoriteDriver, normalDriver] } } }),
    0,
    'Pool broadcasts must not clutter the in-app bell inbox',
  );

  // At t + 31 min, favorites window expires while order is still OPEN -> scheduler pushes ONLY to normalDriver (zh-Hans)!
  ctx.pushSender.reset();
  const after31m = plusMinutes(31);
  await ctx.pushScheduler.runDue(after31m);
  await flushAsync();
  assert.deepEqual(
    ctx.pushSender.sent.map((item) => item.target.token),
    ['tok_normal_0000000003'],
  );
  assert.equal(ctx.pushSender.sent[0].content.title, '接单池有新单');
  assert.equal(ctx.pushSender.sent[0].content.path, `/o/${poolOrder.code}`);

  // Running scheduler again 1 minute later must be 100% idempotent (0 duplicate pushes).
  ctx.pushSender.reset();
  await ctx.pushScheduler.runDue(plusMinutes(32));
  await flushAsync();
  assert.equal(ctx.pushSender.sent.length, 0);

  // Within 3h before pickup (t + 155m >= 330m - 180m = 150m), scheduler fires ORDER_UNCLAIMED to dispatcher!
  const withinThreeHours = plusMinutes(155);
  await ctx.pushScheduler.runDue(withinThreeHours);
  await flushAsync();
  assert.equal(
    ctx.pushSender.sent.some((item) => item.target.token === 'tok_dispatcher_000001' && item.content.kind === 'ORDER_UNCLAIMED'),
    true,
  );

  // Driver claims an order with 60-minute contact reveal, then scheduler fires CONTACT_REVEALED when reveal time arrives!
  const revealOrder = await ctx.orders.create(
    dispatcher,
    { ...sampleOrder, pickupAt: plusMinutes(360).toISOString(), contactRevealMinutes: 60 },
    withinThreeHours,
  );
  await ctx.orders.claim(revealOrder.code, normalDriver, withinThreeHours);
  await flushAsync();
  ctx.pushSender.reset();

  await ctx.pushScheduler.runDue(plusMinutes(301));
  await flushAsync();
  assert.equal(
    ctx.pushSender.sent.some((item) => item.target.token === 'tok_normal_0000000003' && item.content.kind === 'CONTACT_REVEALED'),
    true,
  );
});

test('自助刪除帳號 (AccountDeletionService): blocks while active trip is under way and permanently cleans up once clear', async () => {
  await seedPlans(ctx, 20);
  const now = new Date('2026-12-20T10:00:00+08:00');
  const dispatcher = await createDriver(ctx, '出單甲');
  const claimer = await createDriver(ctx, '接單乙');
  const sessionClaimer = await signInWithSession(claimer);
  await ctx.push.registerToken(sessionClaimer, { platform: 'IOS', token: 'tok_claimer_delete_001' });

  const order = await ctx.orders.create(dispatcher, sampleOrder, now);
  await ctx.orders.claim(order.code, claimer, now);

  // Blocked while claimer holds an active ASSIGNED order from dispatcher.
  const preview = await ctx.accountDeletion.preview(claimer, now);
  assert.equal(preview.blocking.length, 1);
  assert.equal(preview.blocking[0].role, 'CLAIMED');
  await rejectsWith(ctx.accountDeletion.deleteAccount(claimer, { now }), 'USER_HAS_ACTIVE_ORDERS');

  // Record a consumed SMS OTP, an unused live OTP, and a billed SMS before deletion.
  await ctx.prisma.verificationCode.create({
    data: {
      countryCode: sessionClaimer.countryCode,
      phone: sessionClaimer.phone,
      mode: 'SMS',
      codeHash: 'consumed-hash',
      createdAt: new Date(now.getTime() - 15_000),
      consumedAt: now,
      expiresAt: new Date(now.getTime() + 10 * 60_000),
    },
  });
  const liveUnusedOtp = await ctx.prisma.verificationCode.create({
    data: {
      countryCode: sessionClaimer.countryCode,
      phone: sessionClaimer.phone,
      mode: 'SMS',
      codeHash: 'live-hash',
      createdAt: now,
      expiresAt: new Date(now.getTime() + 10 * 60_000),
    },
  });
  await ctx.prisma.smsMessage.create({
    data: {
      route: 'INTERNATIONAL',
      provider: 'ACCESSYOU',
      countryCode: sessionClaimer.countryCode,
      phone: sessionClaimer.phone,
      purpose: 'OTP',
      status: 'sent',
      costMicros: 300_000,
      costCurrency: 'HKD',
      createdAt: now,
    },
  });

  // Once the trip is completed, self-service deletion succeeds, wipes push tokens, expires live unused OTPs,
  // preserves SMS/verification history for statistics, and keeps dispatcher's order history.
  await ctx.orders.complete(claimer, order.id, now);
  const deleted = await ctx.accountDeletion.deleteAccount(claimer, { now });
  assert.equal(deleted.deleted, true);
  assert.equal(deleted.claimedOrdersKept, 1);
  assert.equal(await ctx.prisma.user.findUnique({ where: { id: claimer } }), null);
  assert.equal(await ctx.prisma.devicePushToken.count({ where: { token: 'tok_claimer_delete_001' } }), 0);
  const keptOrder = await ctx.prisma.order.findUniqueOrThrow({ where: { id: order.id } });
  assert.equal(keptOrder.claimedById, null);

  assert.equal(
    await ctx.prisma.smsMessage.count({ where: { countryCode: sessionClaimer.countryCode, phone: sessionClaimer.phone } }),
    1,
  );
  const costs = await ctx.smsChannels.costs('today', now);
  assert.equal(costs.periods.today.sent, 1);
  assert.equal(costs.periods.today.otpSent, 1);
  assert.deepEqual(costs.periods.today.totals, [{ currency: 'HKD', amount: 0.3 }]);

  assert.equal(
    await ctx.prisma.verificationCode.count({ where: { countryCode: sessionClaimer.countryCode, phone: sessionClaimer.phone } }),
    2,
  );
  const waits = await ctx.smsChannels.waits(now);
  const intlWait = waits.routes.find((route) => route.route === 'INTERNATIONAL');
  assert.ok(intlWait && intlWait.signedIn >= 1, 'wait-time metrics still count the deleted user’s sign-in');
  const expiredUnused = await ctx.prisma.verificationCode.findUniqueOrThrow({ where: { id: liveUnusedOtp.id } });
  assert.equal(expiredUnused.expiresAt.getTime(), now.getTime());
  assert.equal(expiredUnused.consumedAt, null);
});
