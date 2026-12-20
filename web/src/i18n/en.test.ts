import assert from 'node:assert/strict';
import { test } from 'node:test';
import { translateEn } from './en';
import { clearPublicLanguage, initPublicLanguage, isPublicI18nPath, language, setPublicLanguage, t } from './index';

test('translateEn covers public page copy, api errors, charter rules and progress lines', () => {
  assert.equal(translateEn('接駁（中途換車）'), '2-Car Border Handoff');
  assert.equal(translateEn('接駁'), '2-Car Border');
  assert.equal(translateEn('日期時間（香港時間）'), 'Pickup Date & Time (HK Time, UTC+8)');
  assert.equal(translateEn('其他區號'), 'Other +code');
  assert.equal(translateEn('上車'), 'Pickup');
  assert.equal(translateEn('途經'), 'Stop');
  assert.equal(translateEn('找不到這個預約'), 'Booking request not found.');
  assert.equal(translateEn('今天送出的預約太多了，請直接聯絡司機'), 'Too many booking requests sent today. Please contact the driver directly.');
  assert.equal(translateEn('包鐘 8 小時（按小時計）'), '8-hr Private Charter (Hourly)');
  assert.equal(translateEn('8 小時，到 Oct 25 (Sun) 17:00'), '8 hr, until Oct 25 (Sun) 17:00');
  assert.equal(translateEn('HK$300，共 HK$2,400'), 'HK$300/hr · Total HK$2,400');
  assert.equal(translateEn('每小時 HK$300，每 30 分鐘計，15 分鐘內不計'), 'HK$300/hr, billed per 30 mins (15-min grace)');
  assert.equal(translateEn('按每小時計'), 'billed per hour');
  assert.equal(translateEn('路橋費、停車費、司機膳食'), 'Tolls, Parking, Driver meals');
  assert.equal(translateEn('13:50 已出發・14:20 已到上車點・14:25 乘客已上車'), '13:50 Departed · 14:20 Arrived at pickup · 14:25 On board');
  assert.equal(translateEn('4人｜3件行李｜Alphard'), '4 pax · 3 bags · Alphard');
  assert.equal(translateEn('陳師傅 為你安排的行程'), 'Trip Arranged by 陳師傅');
  assert.equal(translateEn('特價車'), 'Special Deal');
  assert.equal(translateEn('包車 HK$680'), 'Private Car HK$680');
  assert.equal(translateEn('原價 HK$900'), 'Reg. HK$900');
  assert.equal(translateEn('預約，包車 HK$680'), 'Book Private Car · HK$680');
  assert.equal(translateEn('不填就是 香港國際機場'), 'Leave blank for 香港國際機場');
  assert.equal(translateEn('這個特價車已接滿，請直接聯絡司機'), 'This special deal is fully booked. Please contact the driver directly.');
  assert.equal(translateEn('目前暫停線上預約'), 'Online bookings paused');
  assert.equal(translateEn('致電司機'), 'Call driver');
  assert.equal(translateEn('這位司機目前暫停線上預約，請直接聯絡司機'), 'This driver has paused online bookings. Please contact them directly.');
  assert.equal(translateEn('請輸入有效的上車及目的地（至少兩個字元）'), 'Please enter valid pickup and destination locations (at least 2 characters).');
});

test('public language is isolated from the signed-in driver app language', () => {
  assert.equal(isPublicI18nPath('/d/abc123'), true);
  assert.equal(isPublicI18nPath('/app/deals'), false);
  const before = language.value;
  initPublicLanguage('en');
  assert.equal(language.value, before, 'initPublicLanguage must not mutate driver language');
  setPublicLanguage('en', false);
  assert.equal(language.value, before, 'setPublicLanguage must not mutate driver language');
  clearPublicLanguage();
  assert.equal(language.value, before);
  assert.equal(t('司機名片'), '司機名片');
});
