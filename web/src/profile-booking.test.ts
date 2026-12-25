import assert from 'node:assert/strict';
import test from 'node:test';
import {
  QUICK_NEEDS,
  QUICK_PORTS,
  SAVED_CONTACT_KEY,
  clearSavedContact,
  dealSavings,
  defaultPickupInput,
  exceedsVehicleSeats,
  hasNoteTag,
  hkDayChipFor,
  isAirportRoute,
  mergeFlightIntoNotes,
  plusHoursInput,
  quickDayPickupInput,
  readSavedContact,
  toggleNoteTag,
  writeSavedContact,
} from './profile-booking';

test('defaultPickupInput and quickDayPickupInput calculate Hong Kong UTC+8 times deterministically', () => {
  // 2026-12-19 02:20 UTC == 2026-12-19 10:20 HKT
  const now = new Date('2026-12-19T02:20:00Z');
  assert.equal(defaultPickupInput(now), '2026-12-20T09:00');
  assert.equal(quickDayPickupInput(1, '2026-12-20T14:30', now), '2026-12-20T14:30');
  assert.equal(quickDayPickupInput(2, '2026-12-20T14:30', now), '2026-12-21T14:30');
  // Today keeps HH:MM if more than 30 min ahead, otherwise bumps to now + 2h rounded down to the hour
  assert.equal(quickDayPickupInput(0, '2026-12-20T14:30', now), '2026-12-19T14:30');
  assert.equal(quickDayPickupInput(0, '2026-12-20T09:00', now), '2026-12-19T12:00');
  assert.equal(plusHoursInput('2026-12-19T22:30', 4), '2026-12-20T02:30');
  assert.equal(hkDayChipFor('2026-12-19T18:00', now), 0);
  assert.equal(hkDayChipFor('2026-12-20T09:00', now), 1);
  assert.equal(hkDayChipFor('2026-12-21T09:00', now), 2);
  assert.equal(hkDayChipFor('2026-12-25T09:00', now), null);
});

test('isAirportRoute detects Traditional, Simplified, and English airport terms', () => {
  assert.equal(isAirportRoute(['香港國際機場', '深圳灣口岸']), true);
  assert.equal(isAirportRoute(['深圳湾口岸', '澳门机场']), true);
  assert.equal(isAirportRoute(['West Kowloon', 'HK Intl Airport']), true);
  assert.equal(isAirportRoute(['深圳灣口岸', '西九龍高鐵站']), false);
});

test('mergeFlightIntoNotes normalizes flight number, avoids duplicates, and respects 500-char cap', () => {
  assert.equal(mergeFlightIntoNotes(' cx 888 ', '', 'zh-Hant'), '航班號：CX888');
  assert.equal(mergeFlightIntoNotes('cx888', '需要兒童座椅', 'zh-Hans'), '航班號：CX888、需要兒童座椅');
  assert.equal(mergeFlightIntoNotes('cx888', 'Child seat', 'en'), 'Flight: CX888, Child seat');
  assert.equal(mergeFlightIntoNotes('cx888', 'Flight CX888 arrives 14:00', 'en'), 'Flight CX888 arrives 14:00');
  assert.equal(mergeFlightIntoNotes('   ', '普通備註', 'zh-Hant'), '普通備註');
  assert.equal(mergeFlightIntoNotes('CX888', 'a'.repeat(500), 'en').length, 500);
});

test('hasNoteTag and toggleNoteTag add/remove quick needs while preserving custom notes', () => {
  assert.equal(hasNoteTag('需要兒童座椅、大件行李', '需要兒童座椅'), true);
  assert.equal(hasNoteTag('需要兒童座椅、大件行李', '帶寵物'), false);
  assert.equal(toggleNoteTag('', '需要兒童座椅', 'zh-Hant'), '需要兒童座椅');
  assert.equal(toggleNoteTag('自訂備註', '舉牌接機', 'zh-Hant'), '自訂備註、舉牌接機');
  assert.equal(toggleNoteTag('自訂備註、舉牌接機', '舉牌接機', 'zh-Hant'), '自訂備註');
  assert.equal(toggleNoteTag('Meet & greet sign, Note', 'Child seat needed', 'en'), 'Meet & greet sign, Note, Child seat needed');
  assert.equal(toggleNoteTag('Meet & greet sign, Note', 'Meet & greet sign', 'en'), 'Note');
  assert.equal(QUICK_PORTS['zh-Hant'].length, 6);
  assert.equal(QUICK_PORTS.en.length, 6);
  assert.equal(QUICK_NEEDS['zh-Hans'].length, 4);
});

test('exceedsVehicleSeats flags only when passengers exceed seats minus driver', () => {
  assert.deepEqual(exceedsVehicleSeats(6, 7), { exceeded: false, recommendedMax: 6 });
  assert.deepEqual(exceedsVehicleSeats(7, 7), { exceeded: true, recommendedMax: 6 });
  assert.deepEqual(exceedsVehicleSeats(10, null), { exceeded: false, recommendedMax: 0 });
  assert.deepEqual(exceedsVehicleSeats(10, 1), { exceeded: false, recommendedMax: 0 });
});

test('saved contact storage helpers read, validate, write, and clear safely', () => {
  const map = new Map<string, string>();
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
  assert.equal(readSavedContact(storage), null);
  writeSavedContact(
    { passengerName: ' 王小姐 ', passengerCountry: '+852', passengerPhone: ' 9876 5432 ', passengerWechat: ' ms_lee ' },
    storage,
  );
  assert.deepEqual(readSavedContact(storage), {
    passengerName: '王小姐',
    passengerCountry: '+852',
    passengerPhone: '9876 5432',
    passengerWechat: 'ms_lee',
  });
  map.set(SAVED_CONTACT_KEY, '{broken json');
  assert.equal(readSavedContact(storage), null);
  clearSavedContact(storage);
  assert.equal(map.has(SAVED_CONTACT_KEY), false);
});

test('dealSavings returns positive same-currency savings only', () => {
  assert.deepEqual(dealSavings({ amount: 450, currency: 'HKD' }, { amount: 600, currency: 'HKD' }), {
    amount: 150,
    currency: 'HKD',
  });
  assert.deepEqual(dealSavings({ amount: 349.5, currency: 'CNY' }, { amount: 500.25, currency: 'CNY' }), {
    amount: 150.75,
    currency: 'CNY',
  });
  assert.equal(dealSavings({ amount: 600, currency: 'HKD' }, { amount: 600, currency: 'HKD' }), null);
  assert.equal(dealSavings({ amount: 650, currency: 'HKD' }, { amount: 600, currency: 'HKD' }), null);
  assert.equal(dealSavings({ amount: 450, currency: 'HKD' }, { amount: 600, currency: 'CNY' }), null);
  assert.equal(dealSavings({ amount: 450, currency: 'HKD' }, null), null);
});
