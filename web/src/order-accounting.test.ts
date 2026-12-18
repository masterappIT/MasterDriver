import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isOwnWholeTrip,
  needsPayment,
  needsSettlement,
  orderStatusOf,
  showUnpaidTag,
  type AccountableOrder,
} from './order-accounting';

const baseLeg = {
  legIndex: 1,
  status: 'COMPLETED',
  pickupAt: '2026-12-20T09:00:00+08:00',
  origin: 'HKG',
  destination: 'SZX',
  code: 'L1',
  requiredPlates: [],
  driverPrice: null,
  mine: false,
  selfDrive: false,
  driverDeleted: false,
  settledAt: null,
};

test('single-leg dispatched, claimed, and selfDrive accounting boundaries', () => {
  const dispatched: AccountableOrder = { status: 'COMPLETED', selfDrive: false, paidAt: null, settledAt: null };
  assert.equal(needsPayment(dispatched, 'dispatched'), true);
  assert.equal(showUnpaidTag(dispatched, 'dispatched'), true);
  assert.equal(needsSettlement(dispatched, 'dispatched'), true);

  const claimed: AccountableOrder = { status: 'COMPLETED', selfDrive: false, paidAt: null, settledAt: null };
  assert.equal(needsPayment(claimed, 'claimed'), false);
  assert.equal(showUnpaidTag(claimed, 'claimed'), false);
  assert.equal(needsSettlement(claimed, 'claimed'), true);

  const own: AccountableOrder = { status: 'COMPLETED', selfDrive: true, paidAt: null, settledAt: null };
  assert.equal(isOwnWholeTrip(own), true);
  assert.equal(needsPayment(own, 'claimed'), true);
  assert.equal(showUnpaidTag(own, 'claimed'), true);
  assert.equal(needsSettlement(own, 'claimed'), false);
  assert.equal(needsPayment({ ...own, paidAt: '2026-12-20T10:00:00Z' }, 'claimed'), false);
});

test('hybrid 2-leg transfer detects unsettled leg 2 in dispatched view', () => {
  const hybrid: AccountableOrder = {
    status: 'COMPLETED',
    selfDrive: true,
    paidAt: null,
    settledAt: null,
    journey: {
      legIndex: 1,
      status: 'COMPLETED',
      legs: [
        { ...baseLeg, legIndex: 1, selfDrive: true, mine: true, settledAt: null },
        { ...baseLeg, legIndex: 2, selfDrive: false, mine: false, settledAt: null },
      ],
    },
  };
  assert.equal(isOwnWholeTrip(hybrid), false);
  assert.equal(orderStatusOf(hybrid, 'dispatched'), 'COMPLETED');
  assert.equal(needsSettlement(hybrid, 'dispatched'), true);
  assert.equal(needsPayment(hybrid, 'dispatched'), true);
  assert.equal(needsPayment(hybrid, 'claimed'), false);

  const settledHybrid: AccountableOrder = {
    ...hybrid,
    journey: {
      ...hybrid.journey!,
      legs: [
        hybrid.journey!.legs[0],
        { ...hybrid.journey!.legs[1], settledAt: '2026-12-20T12:00:00Z' },
      ],
    },
  };
  assert.equal(needsSettlement(settledHybrid, 'dispatched'), false);
});

test('pure 2-leg selfDrive only tracks payment on leg 1 in claimed view', () => {
  const legs = [
    { ...baseLeg, legIndex: 1, selfDrive: true, mine: true },
    { ...baseLeg, legIndex: 2, selfDrive: true, mine: true },
  ];
  const leg1: AccountableOrder = {
    status: 'ASSIGNED',
    selfDrive: true,
    paidAt: null,
    journey: { legIndex: 1, status: 'ASSIGNED', legs },
  };
  const leg2: AccountableOrder = {
    status: 'ASSIGNED',
    selfDrive: true,
    paidAt: null,
    journey: { legIndex: 2, status: 'ASSIGNED', legs },
  };
  assert.equal(needsPayment(leg1, 'claimed'), true);
  assert.equal(showUnpaidTag(leg1, 'claimed'), false, 'unpaid tag only shows once completed');
  assert.equal(needsPayment(leg2, 'claimed'), false);
});
