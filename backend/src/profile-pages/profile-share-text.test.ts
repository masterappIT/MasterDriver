import assert from 'node:assert/strict';
import { test } from 'node:test';
import { profileShareText } from './profile-share-text';

test('the 名片頁 share text says who the driver is, the car and the link', () => {
  assert.equal(
    profileShareText({ name: '張師傅', vehicleType: '埃爾法', seats: 7, plateType: 'TRIPLE' }, 'https://x.test/p/abc'),
    '【跨境接送】張師傅\n埃爾法｜7座｜三地牌\n要用車直接在這裡約我，不用註冊：https://x.test/p/abc',
  );
});

test('the 名片頁 share text skips what the driver has not filled in', () => {
  assert.equal(
    profileShareText({ name: null, vehicleType: null, seats: null, plateType: null }, 'https://x.test/p/abc'),
    '【跨境接送】司機\n要用車直接在這裡約我，不用註冊：https://x.test/p/abc',
  );
});

test('the 名片頁 share text supports Simplified Chinese and English', () => {
  assert.equal(
    profileShareText({ name: '陳師傅', enName: 'Mr. Chan', vehicleType: '埃爾法', seats: 7, plateType: 'DUAL' }, 'https://x.test/p/abc?lang=zh-Hans', 'zh-Hans'),
    '【跨境接送】陈师傅\n埃尔法｜7座｜两地牌\n要用车直接在这里约我，不用注册：https://x.test/p/abc?lang=zh-Hans',
  );
  assert.equal(
    profileShareText({ name: '陳師傅', enName: 'Mr. Chan', vehicleType: '埃爾法', seats: 7, plateType: 'DUAL' }, 'https://x.test/p/abc?lang=en', 'en'),
    '[Cross-Border Private Car] Mr. Chan\nAlphard | 7-Seater | Cross-Border Dual-Plate\nBook direct here, no sign-up required: https://x.test/p/abc?lang=en',
  );
  assert.equal(
    profileShareText({ name: '陳師傅', enName: '', vehicleType: '7座商務車', seats: 7, plateType: 'SINGLE' }, 'https://x.test/p/abc?lang=en', 'en'),
    '[Cross-Border Private Car] 陳師傅\n7-Seater MPV | Single-Plate\nBook direct here, no sign-up required: https://x.test/p/abc?lang=en',
  );
});
