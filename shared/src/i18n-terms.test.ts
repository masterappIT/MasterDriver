import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  formatColorForLocale,
  formatDriverDisplayName,
  formatPlateKindForLocale,
  formatPlateRegionForLocale,
  formatSeatsForLocale,
  formatSpokenLanguagesLine,
  formatVehicleTermForLocale,
  normalizePublicLocale,
} from './i18n-terms';
import { bookingCreateSchema, bookingQuoteSchema } from './profile-page';
import { isValidPassengerPhone, splitPassengerPhone } from './phone';

test('normalizePublicLocale maps variants to zh-Hant, zh-Hans or en', () => {
  assert.equal(normalizePublicLocale('en'), 'en');
  assert.equal(normalizePublicLocale('en-US'), 'en');
  assert.equal(normalizePublicLocale('zh-Hans'), 'zh-Hans');
  assert.equal(normalizePublicLocale('zh-CN'), 'zh-Hans');
  assert.equal(normalizePublicLocale('zh-SG'), 'zh-Hans');
  assert.equal(normalizePublicLocale('zh-Hant'), 'zh-Hant');
  assert.equal(normalizePublicLocale('zh-HK'), 'zh-Hant');
  assert.equal(normalizePublicLocale('zh'), 'zh-Hant');
  assert.equal(normalizePublicLocale('ja-JP'), null);
});

test('driver display name respects enName and never guesses pinyin', () => {
  assert.equal(formatDriverDisplayName('陳師傅', 'Mr. Chan', 'en'), 'Mr. Chan (陳師傅)');
  assert.equal(formatDriverDisplayName('陳師傅', 'Mr. Chan', 'en', { compact: true }), 'Mr. Chan');
  assert.equal(formatDriverDisplayName('陳師傅', '', 'en'), '陳師傅');
  assert.equal(formatDriverDisplayName('陳師傅', 'Mr. Chan', 'zh-Hans'), '陈师傅');
  assert.equal(formatDriverDisplayName('陳師傅', 'Mr. Chan', 'zh-Hant'), '陳師傅');
});

test('structured vehicle, plate, color and language helpers translate accurately', () => {
  assert.equal(formatVehicleTermForLocale('7座商務車', 'en'), '7-Seater MPV');
  assert.equal(formatVehicleTermForLocale('埃爾法', 'en'), 'Alphard');
  assert.equal(formatVehicleTermForLocale('埃爾法', 'zh-Hans'), '埃尔法');
  assert.equal(formatColorForLocale('珍珠白', 'en'), 'Pearl White');
  assert.equal(formatColorForLocale('黑', 'en'), 'Black');
  assert.equal(formatSeatsForLocale(7, 'en'), '7-Seater');
  assert.equal(formatPlateKindForLocale('DUAL', 'en'), 'Cross-Border Dual-Plate');
  assert.equal(formatPlateRegionForLocale('香港', 'en'), 'HK');
  assert.equal(formatPlateRegionForLocale('粵Z', 'en'), 'GD-Z');
  assert.equal(formatSpokenLanguagesLine(['粵語', '普通話', 'English'], 'en'), 'Speaks Cantonese, Mandarin, English');
  assert.equal(formatSpokenLanguagesLine(['粵語', '普通話'], 'zh-Hans'), '会说粤语、普通话');
});

test('passenger international phone parsing supports custom country codes', () => {
  assert.equal(isValidPassengerPhone('+44', '7700900123'), true);
  assert.equal(isValidPassengerPhone('+999', '123456'), true);
  assert.equal(isValidPassengerPhone('+852', '1234567'), false);
  assert.deepEqual(splitPassengerPhone('+44 7700-900123'), { countryCode: '+44', phone: '7700900123' });
  assert.deepEqual(splitPassengerPhone('+1 415 555 0172'), { countryCode: '+1', phone: '4155550172' });
  assert.deepEqual(splitPassengerPhone('13800138000'), { countryCode: '+86', phone: '13800138000' });
});

test('booking schemas accept locale and deduplicate quote tags', () => {
  const booking = bookingCreateSchema.parse({
    pickupAt: '2026-10-20T10:00:00+08:00',
    origin: 'HKIA',
    destination: 'Shenzhen Bay',
    passengers: 2,
    passengerName: 'Alice',
    passengerContact: '+44 7700 900123',
    locale: 'en',
  });
  assert.equal(booking.locale, 'en');
  assert.equal(booking.passengerContact, '+44 7700900123');

  const quote = bookingQuoteSchema.parse({
    amount: 950,
    currency: 'HKD',
    tags: ['TOLLS_INCLUDED', 'TOLLS_INCLUDED', 'AIRPORT_WAIT_60'],
  });
  assert.deepEqual(quote.tags, ['TOLLS_INCLUDED', 'AIRPORT_WAIT_60']);
});
