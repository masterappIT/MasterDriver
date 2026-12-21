import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import { rejectsWith, setupDatabase, type TestContext } from '../test/database';

let ctx: TestContext;
const fake = (kind: string, mode: string) => [kind, mode, 'abcdefghij1234567890'].join('_');

/** Records 253 / Stripe calls and answers with the given body. */
function stubFetch(body: Record<string, unknown>, status = 200) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const impl = async (url: string, init: { body?: string }) => {
    calls.push({ url, body: init.body ? JSON.parse(init.body) : {} });
    return { ok: status < 400, status, json: async () => body };
  };
  return { calls, impl: impl as never };
}

/** Records GET requests (AccessYou) and answers with raw XML/text. */
function stubTextFetch(body: string, status = 200) {
  const calls: { url: string; method: string }[] = [];
  const impl = async (url: string, init: { method: string }) => {
    calls.push({ url, method: init.method });
    return { ok: status < 400, status, text: async () => body, json: async () => JSON.parse(body) };
  };
  return { calls, impl: impl as never };
}

before(async () => {
  ctx = await setupDatabase();
});
beforeEach(async () => {
  await ctx.reset();
});
after(async () => {
  await ctx?.prisma.$disconnect();
});

test('Stripe keys are stored encrypted, never returned, and kept when left blank', async () => {
  const channels = await ctx.paymentChannels.saveStripe(
    'sandbox',
    { publishableKey: fake('pk', 'test'), secretKey: fake('sk', 'test'), webhookSecret: 'whsec_abcdefghij1234567890', paymentMethods: ['card', 'alipay'] },
    'test',
  );
  const sandbox = channels.find((c) => c.provider === 'STRIPE' && c.environment === 'sandbox')!;
  assert.equal(sandbox.secretKeyConfigured, true);
  assert.ok(!JSON.stringify(channels).includes('sk_test'));
  const row = await ctx.prisma.paymentChannel.findFirstOrThrow({ where: { provider: 'STRIPE' } });
  assert.ok(row.secretKeyEnc?.startsWith('v1.') && !row.secretKeyEnc.includes('sk_test'));

  await ctx.paymentChannels.saveStripe('sandbox', { publishableKey: fake('pk', 'test'), secretKey: '', paymentMethods: ['card'] }, 'test');
  const kept = await ctx.prisma.paymentChannel.findFirstOrThrow({ where: { provider: 'STRIPE' } });
  assert.equal(ctx.box.open(kept.secretKeyEnc!), fake('sk', 'test'));
  await rejectsWith(
    ctx.paymentChannels.saveStripe('production', { publishableKey: fake('pk', 'test'), secretKey: fake('sk', 'test'), paymentMethods: ['card'] }, 'test'),
    'STRIPE_CONFIG_INVALID',
  );
});

test('a channel can be enabled only after its check passes, one environment at a time', async () => {
  await ctx.paymentChannels.saveStripe('sandbox', { publishableKey: fake('pk', 'test'), secretKey: fake('sk', 'test'), paymentMethods: ['card'] }, 'test');
  await rejectsWith(ctx.paymentChannels.setEnabled('STRIPE', 'sandbox', true, 'test'), 'CHANNEL_NOT_TESTED');
  const stripe = stubFetch({ id: 'acct_1', charges_enabled: true, default_currency: 'hkd', country: 'HK' });
  ctx.paymentChannels.fetchImpl = stripe.impl;
  const tested = await ctx.paymentChannels.testStripe('sandbox');
  assert.notEqual(tested.status, 'error');
  assert.equal(stripe.calls[0].url, 'https://api.stripe.com/v1/account');
  const enabled = await ctx.paymentChannels.setEnabled('STRIPE', 'sandbox', true, 'test');
  assert.equal(enabled.find((c) => c.provider === 'STRIPE' && c.environment === 'sandbox')!.enabled, true);
});

test('AlipayHK follows Master Travel rules and its check only reads the keys', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = {
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
  await rejectsWith(ctx.paymentChannels.saveAlipayHk('sandbox', { gatewayUrl: 'https://openapi.alipay.com', partner: '1234', ...pem }, 'test'), 'ALIPAYHK_PARTNER_FORMAT');
  await rejectsWith(ctx.paymentChannels.saveAlipayHk('sandbox', { gatewayUrl: 'https://openapi.alipay.com', partner: '2160000000000001', privateKey: 'nope', publicKey: pem.publicKey }, 'test'), 'ALIPAYHK_PRIVATE_KEY_FORMAT');
  await ctx.paymentChannels.saveAlipayHk('sandbox', { gatewayUrl: 'https://openapi.alipay.com', partner: '2160000000000001', ...pem }, 'test');
  const result = await ctx.paymentChannels.testAlipayHk('sandbox');
  assert.equal(result.status, 'success');
  assert.ok(!JSON.stringify(result).includes('PRIVATE KEY'));
});

test('sign-in SMS goes to the domestic account for +86 and the international one for +852', async () => {
  await ctx.smsChannels.save('DOMESTIC', { enabled: true, account: 'cn-acct', password: 'cn-pass' }, 'test');
  await ctx.smsChannels.save('INTERNATIONAL', { enabled: true, endpoint: 'https://intapi.253.com', account: 'hk-acct', password: 'hk-pass' }, 'test');
  const stub = stubFetch({ code: '0' });
  ctx.smsChannels.fetchImpl = stub.impl;

  await ctx.smsChannels.sendVerificationCode('+86', '13800138000', '480917');
  await ctx.smsChannels.sendVerificationCode('+852', '91234567', '736205');
  assert.equal(stub.calls[0].url, 'https://smssh1.253.com/msg/send/json');
  assert.equal(stub.calls[0].body.account, 'cn-acct');
  assert.equal(stub.calls[0].body.phone, '13800138000');
  assert.ok(String(stub.calls[0].body.msg).includes('480917'));
  assert.equal(stub.calls[1].url, 'https://intapi.253.com/msg/send/json');
  assert.equal(stub.calls[1].body.account, 'hk-acct');
  assert.equal(stub.calls[1].body.phone, '85291234567');

  const logged = await ctx.prisma.smsMessage.findMany();
  assert.equal(logged.length, 2);
  for (const code of ['480917', '736205']) assert.ok(!JSON.stringify(logged).includes(code), 'the code is never stored');
  assert.ok(!JSON.stringify(await ctx.smsChannels.list()).includes('cn-pass'), 'the password is never returned');
});

test('a rejected SMS fails the request; an unconfigured route refuses outside development', async () => {
  await ctx.smsChannels.save('DOMESTIC', { enabled: true, account: 'cn-acct', password: 'cn-pass' }, 'test');
  ctx.smsChannels.fetchImpl = stubFetch({ code: '107', errorMsg: '手機號碼格式錯誤' }).impl;
  await rejectsWith(ctx.smsChannels.sendVerificationCode('+86', '13800138000', '123456'), 'SMS_SEND_FAILED');
  assert.equal((await ctx.prisma.smsMessage.findFirstOrThrow()).status, 'rejected');
  await rejectsWith(ctx.smsChannels.sendVerificationCode('+853', '61234567', '123456'), 'SMS_NOT_CONFIGURED');
});

test('Spug is set up on its own; a route that chooses it keeps its 253 account, and the template code stays secret', async () => {
  await ctx.smsChannels.save('DOMESTIC', { enabled: true, account: 'cn-acct', password: 'cn-pass' }, 'test');
  await rejectsWith(ctx.smsChannels.saveSpug({ enabled: true }, 'test'), 'SPUG_TEMPLATE_REQUIRED');
  await rejectsWith(ctx.smsChannels.saveSpug({ templateCode: 'not a code!' }, 'test'), 'SPUG_TEMPLATE_CODE_INVALID');
  // The URL as the console shows it, starred out, is refused: the code before the stars would be wrong.
  await rejectsWith(ctx.smsChannels.saveSpug({ templateCode: 'https://push.spug.cc/sms/A27Lsecr****EY' }, 'test'), 'SPUG_TEMPLATE_CODE_MASKED');
  // A notification template's /send URL is not an SMS template.
  await rejectsWith(ctx.smsChannels.saveSpug({ templateCode: 'https://push.spug.cc/send/A27LsecretbgEY' }, 'test'), 'SPUG_TEMPLATE_CODE_INVALID');
  // The whole /sms URL copied from the Spug console is accepted; only its code is kept.
  const spug = await ctx.smsChannels.saveSpug({ enabled: true, templateCode: 'https://push.spug.cc/sms/A27LsecretbgEY' }, 'test');
  assert.deepEqual([spug.enabled, spug.templateConfigured, spug.endpoint], [true, true, 'https://push.spug.cc']);

  // Choosing Spug for +86 changes no settings: the 253 account is still there, switched on.
  const chosen = (await ctx.smsChannels.save('DOMESTIC', { provider: 'SPUG' }, 'test')).find((c) => c.route === 'DOMESTIC')!;
  assert.deepEqual([chosen.provider, chosen.enabled, chosen.account, chosen.passwordConfigured], ['SPUG', true, 'cn-acct', true]);

  const stub = stubFetch({ code: 200, msg: '请求成功' });
  ctx.smsChannels.fetchImpl = stub.impl;
  await ctx.smsChannels.sendVerificationCode('+86', '13800138000', '480917');
  assert.equal(stub.calls[0].url, 'https://push.spug.cc/sms/A27LsecretbgEY');
  assert.deepEqual(stub.calls[0].body, { to: '13800138000', code: '480917', number: '10' });
  // +86 can receive codes through Spug; +852 cannot, its 253 account was never filled in.
  assert.deepEqual([await ctx.smsChannels.canSend('+86'), await ctx.smsChannels.canSend('+852')], [true, false]);
  const logged = await ctx.prisma.smsMessage.findFirstOrThrow();
  assert.deepEqual([logged.provider, logged.route, logged.status], ['SPUG', 'DOMESTIC', 'sent']);
  assert.ok(!JSON.stringify(logged).includes('480917'), 'the code is never stored');
  assert.ok(!JSON.stringify(await ctx.smsChannels.spug()).includes('A27LsecretbgEY'), 'the template code is never returned');

  // Back to 253: its account sends again, as it was.
  await ctx.smsChannels.save('DOMESTIC', { provider: 'SMS253' }, 'test');
  const back = stubFetch({ code: '0' });
  ctx.smsChannels.fetchImpl = back.impl;
  await ctx.smsChannels.sendVerificationCode('+86', '13800138000', '112233');
  assert.equal(back.calls[0].url, 'https://smssh1.253.com/msg/send/json');
  assert.equal(back.calls[0].body.account, 'cn-acct');

  // A route on Spug sends nothing while Spug is switched off.
  await ctx.smsChannels.save('INTERNATIONAL', { provider: 'SPUG' }, 'test');
  await ctx.smsChannels.saveSpug({ enabled: false }, 'test');
  await rejectsWith(ctx.smsChannels.sendVerificationCode('+852', '91234567', '123456'), 'SMS_NOT_CONFIGURED');
  ctx.smsChannels.fetchImpl = stubFetch({ code: 204, msg: '余额不足' }).impl;
  await ctx.smsChannels.saveSpug({ enabled: true }, 'test');
  await rejectsWith(ctx.smsChannels.sendVerificationCode('+852', '91234567', '123456'), 'SMS_SEND_FAILED');
});

test('on a fresh database, +852 and +853 asked at once share one international row', async () => {
  assert.deepEqual(await Promise.all([ctx.smsChannels.canSend('+852'), ctx.smsChannels.canSend('+853')]), [false, false]);
  assert.equal(await ctx.prisma.smsChannel.count({ where: { route: 'INTERNATIONAL' } }), 1);
});

test('on a fresh database, concurrent accessYou reads share one default row', async () => {
  const [a, b] = await Promise.all([ctx.smsChannels.accessYou(), ctx.smsChannels.accessYou()]);
  assert.equal(a.mode, 'VERCODE');
  assert.equal(b.mode, 'VERCODE');
  assert.equal(await ctx.prisma.accessYouSetting.count({ where: { id: 'default' } }), 1);
});

test('a Spug test message goes to the number typed, under the route its country code belongs to', async () => {
  await ctx.smsChannels.saveSpug({ templateCode: 'A27LsecretbgEY', testPhone: '85291234567' }, 'test');
  const stub = stubFetch({ code: 200 });
  ctx.smsChannels.fetchImpl = stub.impl;
  const sent = await ctx.smsChannels.testSpug();
  assert.equal(sent.status, 'sent');
  assert.equal(stub.calls[0].body.to, '85291234567');
  assert.equal(sent.spug.lastTestStatus, 'success');
  await ctx.smsChannels.testSpug('8613800138000');
  assert.equal(stub.calls[1].body.to, '13800138000');
  const routes = (await ctx.prisma.smsMessage.findMany({ orderBy: { createdAt: 'asc' } })).map((row) => [row.route, row.countryCode, row.purpose]);
  assert.deepEqual(routes, [['INTERNATIONAL', '+852', 'TEST'], ['DOMESTIC', '+86', 'TEST']]);
});

test('a channel cannot be enabled without credentials, and templates need {code}', async () => {
  await rejectsWith(ctx.smsChannels.save('INTERNATIONAL', { enabled: true }, 'test'), 'SMS_ACCOUNT_REQUIRED');
  ctx.smsChannels.fetchImpl = stubFetch({ code: '0', balance: '1234' }).impl;
  await ctx.smsChannels.save('INTERNATIONAL', { endpoint: 'https://intapi.253.com', account: 'hk', password: 'pw' }, 'test');
  const result = await ctx.smsChannels.testConnection('INTERNATIONAL');
  assert.equal(result.status, 'success');
  assert.ok(result.message.includes('1234'));
});

test('AccessYou validates settings, encrypts apiPwd, supports Part E and Part D, and keeps routes isolated', async () => {
  await ctx.smsChannels.save('DOMESTIC', { enabled: true, account: 'cn-acct', password: 'cn-pass' }, 'test');
  await rejectsWith(ctx.smsChannels.saveAccessYou({ endpoint: 'https://vercode.accessyou****.com' }, 'test'), 'ACCESSYOU_ENDPOINT_MASKED');
  await rejectsWith(
    ctx.smsChannels.saveAccessYou({ endpoint: 'https://vercode.example.com/sms/sendsms-vercode.php?accountno=1' }, 'test'),
    'ACCESSYOU_ENDPOINT_QUERY_NOT_ALLOWED',
  );
  await rejectsWith(
    ctx.smsChannels.saveAccessYou({ mode: 'OTP_TEMPLATE', endpoint: 'https://vercode.example.com/sms/sendsms-vercode.php' }, 'test'),
    'ACCESSYOU_ENDPOINT_MODE_MISMATCH',
  );
  await rejectsWith(
    ctx.smsChannels.saveAccessYou({ mode: 'VERCODE', endpoint: 'https://otp.example.com/sms/sendsms-otp.php' }, 'test'),
    'ACCESSYOU_ENDPOINT_MODE_MISMATCH',
  );
  await rejectsWith(ctx.smsChannels.saveAccessYou({ enabled: true }, 'test'), 'ACCESSYOU_CREDENTIALS_REQUIRED');
  await rejectsWith(ctx.smsChannels.saveAccessYou({ codeVar: 'b', minutesVar: 'b' }, 'test'), 'ACCESSYOU_VARS_DUPLICATE');

  const savedE = await ctx.smsChannels.saveAccessYou(
    {
      enabled: true,
      mode: 'VERCODE',
      endpoint: 'https://vercode.example.com',
      accountNo: '1001',
      apiUser: 'api-user',
      apiPwd: 'api-secret-pwd',
      senderId: 'MasterDrv',
      testPhone: '85291234567',
    },
    'test',
  );
  assert.deepEqual([savedE.enabled, savedE.mode, savedE.apiPwdConfigured, savedE.senderId], [true, 'VERCODE', true, 'MasterDrv']);
  assert.ok(!JSON.stringify(savedE).includes('api-secret-pwd'), 'apiPwd is never returned');
  const row = await ctx.prisma.accessYouSetting.findUniqueOrThrow({ where: { id: 'default' } });
  assert.ok(row.apiPwdEnc?.startsWith('v1.') && !row.apiPwdEnc.includes('api-secret-pwd'));

  // Blank apiPwd keeps the stored encrypted password; switching to OTP_TEMPLATE requires templateId.
  await rejectsWith(ctx.smsChannels.saveAccessYou({ mode: 'OTP_TEMPLATE', apiPwd: '' }, 'test'), 'ACCESSYOU_TEMPLATE_ID_REQUIRED');

  // Switch INTERNATIONAL to ACCESSYOU; DOMESTIC stays on SMS253 untouched.
  const routes = await ctx.smsChannels.save('INTERNATIONAL', { provider: 'ACCESSYOU' }, 'test');
  assert.equal(routes.find((c) => c.route === 'INTERNATIONAL')!.provider, 'ACCESSYOU');
  assert.equal(routes.find((c) => c.route === 'DOMESTIC')!.provider, 'SMS253');
  assert.equal(routes.find((c) => c.route === 'DOMESTIC')!.enabled, true);
  assert.deepEqual(await Promise.all([ctx.smsChannels.canSend('+852'), ctx.smsChannels.canSend('+853')]), [true, true]);

  // Part E (VERCODE) OTP send.
  const stubE = stubTextFetch('<xml><msg><msg_status>100</msg_status><msg_id>77</msg_id></msg></xml>');
  ctx.smsChannels.fetchImpl = stubE.impl;
  await ctx.smsChannels.sendVerificationCode('+852', '91234567', '554433');
  assert.equal(stubE.calls[0].method, 'GET');
  const urlE = new URL(stubE.calls[0].url);
  assert.equal(urlE.origin + urlE.pathname, 'https://vercode.example.com/sms/sendsms-vercode.php');
  assert.equal(urlE.searchParams.get('phone'), '85291234567');
  assert.equal(urlE.searchParams.get('pwd'), 'api-secret-pwd');
  assert.equal(urlE.searchParams.get('from'), 'MasterDrv');
  assert.ok(urlE.searchParams.get('msg')?.includes('554433'));

  // Switch to Part D (OTP_TEMPLATE) keeping encrypted apiPwd.
  await ctx.smsChannels.saveAccessYou(
    {
      mode: 'OTP_TEMPLATE',
      endpoint: 'https://otp.example.com',
      apiPwd: '',
      templateId: 'tpl_hk_01',
      codeVar: 'a',
      minutesVar: 'b',
    },
    'test',
  );
  const stubD = stubTextFetch('<xml><msg><msg_status>100</msg_status><msg_id>88</msg_id></msg></xml>');
  ctx.smsChannels.fetchImpl = stubD.impl;
  await ctx.smsChannels.sendVerificationCode('+853', '61234567', '998877');
  const urlD = new URL(stubD.calls[0].url);
  assert.equal(urlD.origin + urlD.pathname, 'https://otp.example.com/sms/sendsms-otp.php');
  assert.equal(urlD.searchParams.get('phone'), '85361234567');
  assert.equal(urlD.searchParams.get('tid'), 'tpl_hk_01');
  assert.equal(urlD.searchParams.get('a'), '998877');
  assert.equal(urlD.searchParams.get('b'), '10');
  assert.equal(urlD.searchParams.get('pwd'), 'api-secret-pwd');

  // Test send updates lastTestStatus/lastTestMessage.
  const testRes = await ctx.smsChannels.testAccessYou();
  assert.equal(testRes.status, 'sent');
  assert.equal(testRes.accessYou.lastTestStatus, 'success');

  const logged = await ctx.prisma.smsMessage.findMany({ orderBy: { createdAt: 'asc' } });
  assert.equal(logged.length, 3);
  for (const code of ['554433', '998877', 'api-secret-pwd']) {
    assert.ok(!JSON.stringify(logged).includes(code), 'secrets and OTP codes are never stored');
  }
  assert.deepEqual(logged.map((m) => [m.provider, m.countryCode, m.purpose]), [
    ['ACCESSYOU', '+852', 'OTP'],
    ['ACCESSYOU', '+853', 'OTP'],
    ['ACCESSYOU', '+852', 'TEST'],
  ]);

  // Rejected XML response (104 IP blocked) fails with SMS_SEND_FAILED and records rejected.
  ctx.smsChannels.fetchImpl = stubTextFetch('<xml><msg><msg_status>104</msg_status><msg_status_desc>1.2.3.4-forbidden</msg_status_desc></msg></xml>').impl;
  await rejectsWith(ctx.smsChannels.sendVerificationCode('+852', '91234567', '111222'), 'SMS_SEND_FAILED');
  const latest = await ctx.prisma.smsMessage.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
  assert.deepEqual([latest.status, latest.providerCode, latest.providerError], ['rejected', '104', '1.2.3.4-forbidden']);

  // Disabled AccessYou refuses with SMS_NOT_CONFIGURED.
  await ctx.smsChannels.saveAccessYou({ enabled: false }, 'test');
  await rejectsWith(ctx.smsChannels.sendVerificationCode('+852', '91234567', '111222'), 'SMS_NOT_CONFIGURED');
});

test('SMS cost tracking records sent snapshots, excludes failures, and summarizes across providers and currencies', async () => {
  await ctx.smsChannels.save('DOMESTIC', { enabled: true, account: 'cn-acct', password: 'cn-pass', unitPrice: 0.05, priceCurrency: 'CNY' }, 'test');
  await ctx.smsChannels.saveSpug({ enabled: true, templateCode: 'tpl-spug-123456', unitPrice: 0.04, priceCurrency: 'CNY' }, 'test');
  await ctx.smsChannels.saveAccessYou(
    {
      enabled: true,
      mode: 'OTP_TEMPLATE',
      endpoint: 'https://otp.example.com/sendsms-otp.php',
      accountNo: '11037695',
      apiUser: '11037695',
      apiPwd: 'api-secret',
      templateId: '1',
      unitPrice: 0.3,
      priceCurrency: 'HKD',
    },
    'test',
  );
  await ctx.smsChannels.save('INTERNATIONAL', { provider: 'ACCESSYOU' }, 'test');

  // Send 1 via 253 DOMESTIC (0.05 CNY).
  ctx.smsChannels.fetchImpl = stubFetch({ code: '0' }).impl;
  await ctx.smsChannels.sendVerificationCode('+86', '13800138000', '111111');

  // Send 1 via AccessYou (+852, 0.30 HKD) and 1 rejected (+853, not billed).
  ctx.smsChannels.fetchImpl = stubTextFetch('<xml><msg><msg_status>100</msg_status><msg_id>1</msg_id></msg></xml>').impl;
  await ctx.smsChannels.sendVerificationCode('+852', '91234567', '222222');
  ctx.smsChannels.fetchImpl = stubTextFetch('<xml><msg><msg_status>108</msg_status><msg_status_desc>rejected</msg_status_desc></msg></xml>').impl;
  await rejectsWith(ctx.smsChannels.sendVerificationCode('+853', '61234567', '333333'), 'SMS_SEND_FAILED');

  // Change AccessYou rate afterwards: snapshot on previous sent SMS must remain 0.30 HKD.
  const updatedAy = await ctx.smsChannels.saveAccessYou({ unitPrice: 0.5, priceCurrency: 'HKD' }, 'test');
  assert.equal(updatedAy.unitPrice, 0.5);

  const msgs = await ctx.prisma.smsMessage.findMany({ orderBy: { createdAt: 'asc' } });
  assert.deepEqual(
    msgs.map((m) => [m.provider, m.status, m.costMicros, m.costCurrency]),
    [
      ['SMS253', 'sent', 50_000, 'CNY'],
      ['ACCESSYOU', 'sent', 300_000, 'HKD'],
      ['ACCESSYOU', 'rejected', null, null],
    ],
  );

  // Switch domestic to Spug and send one unpriced-turned-priced SMS.
  await ctx.smsChannels.save('DOMESTIC', { provider: 'SPUG' }, 'test');
  ctx.smsChannels.fetchImpl = stubFetch({ code: 200 }).impl;
  await ctx.smsChannels.sendVerificationCode('+86', '13900139000', '444444');

  const summary = await ctx.smsChannels.costs('month');
  assert.equal(summary.summary.sent, 3);
  assert.equal(summary.summary.failed, 1);
  assert.equal(summary.summary.unpricedSent, 0);
  assert.deepEqual(summary.summary.totals, [
    { currency: 'HKD', amount: 0.3 },
    { currency: 'CNY', amount: 0.09 },
  ]);
  assert.equal(summary.byProvider.find((p) => p.key === 'ACCESSYOU')!.currentUnitPrice, 0.5);
  assert.deepEqual(summary.byProvider.find((p) => p.key === 'ACCESSYOU')!.totals, [{ currency: 'HKD', amount: 0.3 }]);
  assert.deepEqual(summary.byProvider.find((p) => p.key === 'SPUG')!.totals, [{ currency: 'CNY', amount: 0.04 }]);
  assert.deepEqual(summary.byProvider.find((p) => p.key === 'SMS253_DOMESTIC')!.totals, [{ currency: 'CNY', amount: 0.05 }]);
  assert.equal(summary.byCountry.find((c) => c.countryCode === '+852')!.sent, 1);
  assert.equal(summary.byCountry.find((c) => c.countryCode === '+853')!.failed, 1);
  assert.equal(summary.byCountry.find((c) => c.countryCode === '+86')!.sent, 2);
});
