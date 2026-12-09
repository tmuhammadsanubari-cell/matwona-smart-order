import { ErrorCode } from 'shared';
import { AppException } from '../../common/app.exception.js';
import {
  allowedNextStatuses,
  assertCanMarkPaid,
  assertTransition,
  canMarkPaid,
  OrderStateSnapshot,
} from './order-status.machine.js';

const order = (overrides: Partial<OrderStateSnapshot> = {}): OrderStateSnapshot => ({
  status: 'NEW',
  paymentMethod: 'CASHIER',
  paymentStatus: 'UNPAID',
  ...overrides,
});

const codeOf = (fn: () => void) => {
  try {
    fn();
  } catch (e) {
    return (e as AppException).code;
  }
  return undefined;
};

describe('order status machine [FR-008]', () => {
  it('mengizinkan pesanan bayar di kasir dikonfirmasi walau belum lunas (default / TABLE_SERVICE)', () => {
    expect(() => assertTransition(order(), 'CONFIRMED')).not.toThrow();
    expect(() => assertTransition(order({ serviceMode: 'TABLE_SERVICE' }), 'CONFIRMED')).not.toThrow();
  });

  it('SELF_PICKUP_PAGER: menolak konfirmasi pesanan kasir yang belum lunas (FR-026, S3-18)', () => {
    const unpaid = order({ serviceMode: 'SELF_PICKUP_PAGER', paymentMethod: 'CASHIER', paymentStatus: 'UNPAID' });
    expect(codeOf(() => assertTransition(unpaid, 'CONFIRMED'))).toBe(ErrorCode.PAYMENT_NOT_COMPLETED);
    expect(allowedNextStatuses(unpaid)).toEqual(['CANCELLED']);

    const paid = order({ serviceMode: 'SELF_PICKUP_PAGER', paymentMethod: 'CASHIER', paymentStatus: 'PAID' });
    expect(() => assertTransition(paid, 'CONFIRMED')).not.toThrow();
    expect(allowedNextStatuses(paid)).toEqual(['CONFIRMED', 'CANCELLED']);
  });

  it('menolak konfirmasi pesanan QRIS yang belum lunas', () => {
    expect(codeOf(() => assertTransition(order({ paymentMethod: 'QRIS', paymentStatus: 'PENDING' }), 'CONFIRMED'))).toBe(
      ErrorCode.PAYMENT_NOT_COMPLETED,
    );
  });

  it('mengizinkan konfirmasi pesanan QRIS yang sudah lunas', () => {
    expect(() => assertTransition(order({ paymentMethod: 'QRIS', paymentStatus: 'PAID' }), 'CONFIRMED')).not.toThrow();
  });

  it('menolak lompatan status NEW → SERVED', () => {
    expect(codeOf(() => assertTransition(order(), 'SERVED'))).toBe(ErrorCode.INVALID_STATUS_TRANSITION);
  });

  it('menolak menyelesaikan pesanan yang belum lunas', () => {
    expect(codeOf(() => assertTransition(order({ status: 'SERVED' }), 'COMPLETED'))).toBe(
      ErrorCode.PAYMENT_NOT_COMPLETED,
    );
  });

  it('tidak bisa membatalkan pesanan yang sedang disiapkan', () => {
    expect(codeOf(() => assertTransition(order({ status: 'PREPARING' }), 'CANCELLED'))).toBe(
      ErrorCode.INVALID_STATUS_TRANSITION,
    );
  });

  it('status akhir tidak punya transisi', () => {
    expect(allowedNextStatuses(order({ status: 'COMPLETED', paymentStatus: 'PAID' }))).toEqual([]);
    expect(allowedNextStatuses(order({ status: 'CANCELLED' }))).toEqual([]);
  });
});

describe('tandai lunas oleh kasir [FR-006]', () => {
  it('hanya pesanan bayar di kasir yang belum lunas', () => {
    expect(canMarkPaid(order())).toBe(true);
    expect(canMarkPaid(order({ status: 'SERVED' }))).toBe(true);
  });

  it('menolak pesanan QRIS, yang sudah lunas, atau yang dibatalkan', () => {
    for (const o of [
      order({ paymentMethod: 'QRIS', paymentStatus: 'PENDING' }),
      order({ paymentStatus: 'PAID' }),
      order({ status: 'CANCELLED' }),
    ]) {
      expect(codeOf(() => assertCanMarkPaid(o))).toBe(ErrorCode.INVALID_STATUS_TRANSITION);
    }
  });
});
