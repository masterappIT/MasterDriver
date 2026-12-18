import type { Journey } from './journey';

export type OrderViewRole = 'dispatched' | 'claimed' | 'pool';

export interface AccountableOrder {
  status: string;
  selfDrive?: boolean;
  paidAt?: string | null;
  settledAt?: string | null;
  driverDeleted?: boolean;
  journey?: Pick<Journey, 'legIndex' | 'status' | 'legs'> | null;
}

/** True when the viewer drives the entire order themselves (single-leg or every leg of a journey). */
export function isOwnWholeTrip(order: Pick<AccountableOrder, 'selfDrive' | 'journey'>): boolean {
  return Boolean(order.selfDrive) && (!order.journey || order.journey.legs.every((leg) => leg.selfDrive));
}

/** Multi-leg orders in "我出的" follow the whole order's status; driver-side rows follow their own leg. */
export function orderStatusOf(order: Pick<AccountableOrder, 'status' | 'journey'>, role: OrderViewRole): string {
  return role === 'dispatched' ? (order.journey?.status ?? order.status) : order.status;
}

/** Whether the order still has an external completed leg whose settlement with the driver is unmarked. */
export function needsSettlement(order: AccountableOrder, role: OrderViewRole): boolean {
  if (role === 'pool') return false;
  if (role === 'dispatched' && order.journey?.legs?.length) {
    return order.journey.legs.some((leg) => leg.status === 'COMPLETED' && !leg.selfDrive && !leg.driverDeleted && !leg.settledAt);
  }
  return order.status === 'COMPLETED' && !order.settledAt && !order.selfDrive && !order.driverDeleted;
}

/**
 * Whether the order should show in the "未收款" filter:
 * - "我出的": any ASSIGNED/COMPLETED order not yet marked paid.
 * - "我接的": only wholly self-driven orders (leg 1 for multi-leg journeys) so solo drivers can track collection.
 */
export function needsPayment(order: AccountableOrder, role: OrderViewRole): boolean {
  if (role === 'pool' || order.paidAt) return false;
  const status = orderStatusOf(order, role);
  if (status !== 'ASSIGNED' && status !== 'COMPLETED') return false;
  if (role === 'dispatched') return true;
  return isOwnWholeTrip(order) && (!order.journey || order.journey.legIndex === 1);
}

/** Card badge version of "未收款": shown only once the order is COMPLETED. */
export function showUnpaidTag(order: AccountableOrder, role: OrderViewRole): boolean {
  return orderStatusOf(order, role) === 'COMPLETED' && needsPayment(order, role);
}
