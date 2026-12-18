import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampLocalDateTime,
  formatLocalDateTime,
  formatTriggerDisplay,
  parseLocalDateTime,
  quickDateOptions,
  snapToFiveMinutes,
} from './datetime-sheet';

test('parseLocalDateTime and formatLocalDateTime round-trip valid values', () => {
  assert.deepEqual(parseLocalDateTime('2026-12-20T09:30'), {
    date: '2026-12-20',
    hour: '09',
    minute: '30',
  });
  assert.equal(parseLocalDateTime('bad-value'), null);
  assert.equal(parseLocalDateTime('2026-12-20T25:00'), null);
  assert.equal(formatLocalDateTime('2026-12-20', '9', '5'), '2026-12-20T09:05');
});

test('clampLocalDateTime enforces min and max bounds', () => {
  assert.equal(clampLocalDateTime('2026-12-19T08:00', '2026-12-19T10:00', '2026-12-21T20:00'), '2026-12-19T10:00');
  assert.equal(clampLocalDateTime('2026-12-22T08:00', '2026-12-19T10:00', '2026-12-21T20:00'), '2026-12-21T20:00');
  assert.equal(clampLocalDateTime('2026-12-20T12:30', '2026-12-19T10:00', '2026-12-21T20:00'), '2026-12-20T12:30');
});

test('quickDateOptions produces 4 HK UTC+8 days and disables out-of-range dates', () => {
  const nowMs = Date.parse('2026-12-19T02:00:00Z'); // 2026-12-19 10:00 HKT
  const opts = quickDateOptions(nowMs, '2026-12-20T00:00', '2026-12-21T23:59');
  assert.equal(opts.length, 4);
  assert.equal(opts[0].date, '2026-12-19');
  assert.equal(opts[0].disabled, true);
  assert.equal(opts[1].date, '2026-12-20');
  assert.equal(opts[1].disabled, false);
  assert.equal(opts[2].date, '2026-12-21');
  assert.equal(opts[2].disabled, false);
  assert.equal(opts[3].date, '2026-12-22');
  assert.equal(opts[3].disabled, true);
});

test('formatTriggerDisplay formats dates cleanly in zh-Hant, zh-Hans, and en', () => {
  const nowMs = Date.parse('2026-12-19T02:00:00Z'); // 2026-12-19 10:00 HKT
  assert.equal(formatTriggerDisplay('2026-12-20T09:30', 'zh-Hant', nowMs), '明天 12/20 09:30');
  assert.equal(formatTriggerDisplay('2026-12-21T14:05', 'zh-Hans', nowMs), '后天 12/21 14:05');
  assert.equal(formatTriggerDisplay('2026-12-20T09:30', 'en', nowMs), 'Sun, Dec 20 · 09:30');
  assert.equal(formatTriggerDisplay('2026-12-28T18:00', 'zh-Hant', nowMs), '12/28 18:00');
});

test('snapToFiveMinutes rounds up to 5-minute marks, handles midnight rollover, and respects bounds', () => {
  assert.equal(snapToFiveMinutes('2026-12-20T07:28'), '2026-12-20T07:30');
  assert.equal(snapToFiveMinutes('2026-12-20T09:15'), '2026-12-20T09:15');
  assert.equal(snapToFiveMinutes('2026-12-20T23:58'), '2026-12-21T00:00');
  assert.equal(snapToFiveMinutes('2026-12-20T07:28', '2026-12-20T08:00'), '2026-12-20T08:00');
  assert.equal(snapToFiveMinutes('2026-12-20T20:59', '2026-12-20T08:00', '2026-12-20T20:58'), '2026-12-20T20:55');
});
