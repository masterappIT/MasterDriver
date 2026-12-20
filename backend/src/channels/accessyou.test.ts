import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  accessYouPhone,
  accessYouUrl,
  buildAccessYouRequestUrl,
  callAccessYou,
  parseAccessYouResponse,
  scrubAccessYouError,
} from './accessyou';

test('accessYouUrl resolves Part E and Part D endpoints without double-appending .php', () => {
  assert.equal(accessYouUrl('https://vercode.example.com', 'VERCODE'), 'https://vercode.example.com/sms/sendsms-vercode.php');
  assert.equal(accessYouUrl('https://otp.example.com/', 'OTP_TEMPLATE'), 'https://otp.example.com/sms/sendsms-otp.php');
  assert.equal(
    accessYouUrl('https://custom.example.com/sms/sendsms-vercode.php?', 'VERCODE'),
    'https://custom.example.com/sms/sendsms-vercode.php',
  );
  assert.equal(
    accessYouUrl('https://custom.example.com/sms/sendsms-otp.php/', 'OTP_TEMPLATE'),
    'https://custom.example.com/sms/sendsms-otp.php',
  );
  assert.equal(
    accessYouUrl('https://custom.example.com/sms/sendsms-vercode.php?accountno=1&pwd=2', 'VERCODE'),
    'https://custom.example.com/sms/sendsms-vercode.php',
  );
  assert.equal(accessYouUrl('https://otp.example.com/?foo=bar', 'OTP_TEMPLATE'), 'https://otp.example.com/sms/sendsms-otp.php');
});

test('accessYouPhone outputs digits-only country code + local number without leading zeros', () => {
  assert.equal(accessYouPhone('+852', '91234567'), '85291234567');
  assert.equal(accessYouPhone('+853', '61234567'), '85361234567');
  assert.equal(accessYouPhone('+86', '13800138000'), '8613800138000');
  assert.equal(accessYouPhone('+852', '0912-3456'), '8529123456');
});

test('parseAccessYouResponse handles XML, JSON, numeric IDs, and documented errors', () => {
  const xmlOk = '<xml><msg><msg_status>100</msg_status><msg_status_desc>Successfully submitted message</msg_status_desc><msg_id>9888</msg_id><phoneno>85291234567</phoneno></msg></xml>';
  assert.deepEqual(parseAccessYouResponse(xmlOk), { sent: true, code: '100', messageId: '9888', errorMsg: null });

  const xmlIpBlocked = '<xml><msg><msg_status>104</msg_status><msg_status_desc>1.2.3.4-Your IP is forbidden</msg_status_desc><phoneno>85291234567</phoneno></msg></xml>';
  assert.deepEqual(parseAccessYouResponse(xmlIpBlocked), {
    sent: false,
    code: '104',
    messageId: null,
    errorMsg: '1.2.3.4-Your IP is forbidden',
  });

  const jsonOk = JSON.stringify({ msg_status: 100, msg_id: '42', msg_status_desc: 'ok' });
  assert.deepEqual(parseAccessYouResponse(jsonOk), { sent: true, code: '100', messageId: '42', errorMsg: null });

  const jsonFail = JSON.stringify({ msg_status: '107' });
  assert.deepEqual(parseAccessYouResponse(jsonFail), {
    sent: false,
    code: '107',
    messageId: null,
    errorMsg: 'AccessYou 餘額不足',
  });

  assert.deepEqual(parseAccessYouResponse('123456789'), { sent: true, code: '100', messageId: '123456789', errorMsg: null });
  for (const errCode of ['104', '105', '107', '888']) {
    const parsed = parseAccessYouResponse(errCode);
    assert.equal(parsed.sent, false, `bare error code ${errCode} must not be treated as success`);
    assert.equal(parsed.code, errCode);
    assert.ok(parsed.errorMsg);
  }
  assert.deepEqual(parseAccessYouResponse('too_many_login_failure'), {
    sent: false,
    code: 'too_many_login_failure',
    messageId: null,
    errorMsg: '登入失敗次數過多，帳號已鎖定，請聯絡 AccessYou 解鎖',
  });
  const htmlError = `<html><body>${'x'.repeat(500)}</body></html>`;
  const parsedHtml = parseAccessYouResponse(htmlError);
  assert.equal(parsedHtml.sent, false);
  assert.ok(parsedHtml.errorMsg && parsedHtml.errorMsg.length <= 200);
});

test('buildAccessYouRequestUrl encodes UTF-8, #, Part E msg, Part D tid/vars, and optional from', () => {
  const partE = buildAccessYouRequestUrl({
    endpoint: 'https://vercode.example.com',
    mode: 'VERCODE',
    accountNo: '1001',
    apiUser: 'apiuser',
    apiPwd: 's3cr&t',
    phone: '85291234567',
    msg: '【MasterDriver】#驗證碼123456',
    senderId: '#Master',
  });
  const urlE = new URL(partE);
  assert.equal(urlE.origin + urlE.pathname, 'https://vercode.example.com/sms/sendsms-vercode.php');
  assert.equal(urlE.searchParams.get('accountno'), '1001');
  assert.equal(urlE.searchParams.get('user'), 'apiuser');
  assert.equal(urlE.searchParams.get('pwd'), 's3cr&t');
  assert.equal(urlE.searchParams.get('phone'), '85291234567');
  assert.equal(urlE.searchParams.get('msg'), '【MasterDriver】#驗證碼123456');
  assert.equal(urlE.searchParams.get('from'), '#Master');
  assert.ok(partE.includes('%23%E9%A9%97%E8%AD%89%E7%A2%BC123456'));

  const partD = buildAccessYouRequestUrl({
    endpoint: 'https://otp.example.com',
    mode: 'OTP_TEMPLATE',
    accountNo: '1001',
    apiUser: 'apiuser',
    apiPwd: 'pw',
    phone: '85361234567',
    templateId: 'tpl01',
    codeVar: 'b',
    code: '654321',
    minutesVar: 'c',
    minutes: '10',
  });
  const urlD = new URL(partD);
  assert.equal(urlD.origin + urlD.pathname, 'https://otp.example.com/sms/sendsms-otp.php');
  assert.equal(urlD.searchParams.get('tid'), 'tpl01');
  assert.equal(urlD.searchParams.get('b'), '654321');
  assert.equal(urlD.searchParams.get('c'), '10');
  assert.equal(urlD.searchParams.get('msg'), null);
  assert.equal(urlD.searchParams.get('from'), null);
});

test('scrubAccessYouError and callAccessYou never leak pwd on thrown network errors', async () => {
  assert.equal(
    scrubAccessYouError('fetch failed: https://otp.example.com/sms/sendsms-otp.php?user=u&pwd=supersecret&phone=85291234567'),
    'fetch failed: https://otp.example.com/sms/sendsms-otp.php?user=u&pwd=***&phone=85291234567',
  );
  await assert.rejects(
    callAccessYou(
      async (url) => {
        throw new Error(`network down for ${url}`);
      },
      {
        endpoint: 'https://vercode.example.com',
        mode: 'VERCODE',
        accountNo: '1001',
        apiUser: 'apiuser',
        apiPwd: 'top-secret-pass',
        phone: '85291234567',
        msg: 'code 123456',
      },
    ),
    (err: Error) => {
      assert.ok(!err.message.includes('top-secret-pass'));
      assert.ok(err.message.includes('pwd=***'));
      return true;
    },
  );
});
