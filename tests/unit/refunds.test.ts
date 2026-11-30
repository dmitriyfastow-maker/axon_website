import { describe, expect, it } from 'vitest';
import { refundQuote, type RefundInput } from '../../worker/refunds';

const base: RefundInput = { country: 'DE', kind: 'subscription', paid: 129, vat: 0, paidAt: '2026-12-01T00:00:00Z', now: '2026-12-04T00:00:00Z', periodDays: 30,
  firstPlanPayment: false, guaranteeUsedBefore: false, immediateStart: false, contentAck: false, contentDelivered: false };

describe('refundQuote: the law and our terms decide, never the AI cost', () => {
  it('first plan payment within 14 days, any country: price minus the days provided when the start was requested', () => {
    const q = refundQuote({ ...base, firstPlanPayment: true, country: 'US', immediateStart: true });
    expect(q.reason).toBe('withdrawal_proportional'); expect(q.keep).toBeCloseTo(12.9, 2); expect(q.refund).toBeCloseTo(116.1, 2);
  });
  it('first plan payment without the start request: full refund', () => {
    expect(refundQuote({ ...base, firstPlanPayment: true, country: 'US' })).toMatchObject({ refund: 129, reason: 'withdrawal_no_start_request' });
  });
  it('EU withdrawal without an express early-start request: full refund (art. 14(4))', () => {
    expect(refundQuote(base)).toMatchObject({ refund: 129, keep: 0, reason: 'withdrawal' });
  });
  it('EU withdrawal after a requested early start: only the days provided are kept, from the price (art. 14(3))', () => {
    const q = refundQuote({ ...base, immediateStart: true, vat: 27.09 });
    expect(q.keep).toBeCloseTo(12.9, 2); // 3 of 30 days of $129
    expect(q.refund).toBeCloseTo(116.1, 2);
    expect(q.vatRefund).toBeCloseTo(24.38, 1);
    expect(q.commissionBase).toBeCloseTo(12.9, 2); // the partner's commission follows the money really kept
  });
  it('digital content: no withdrawal only with consent + acknowledgement + delivery (art. 16(m))', () => {
    expect(refundQuote({ ...base, kind: 'digital_content', paid: 67, immediateStart: true, contentAck: true, contentDelivered: true }).refund).toBe(0);
    expect(refundQuote({ ...base, kind: 'digital_content', paid: 67, immediateStart: true, contentAck: false, contentDelivered: true }).refund).toBe(67);
  });
  it('after 14 days a started period is not refunded (terms), unless we did not provide the service', () => {
    const late = { ...base, now: '2026-12-20T00:00:00Z' };
    expect(refundQuote(late).refund).toBe(0);
    expect(refundQuote({ ...late, notProvided: true }).refund).toBe(129);
  });
  it('Ukraine: full refund unless an early start was requested (safest reading until confirmed)', () => {
    expect(refundQuote({ ...base, country: 'UA' }).refund).toBe(129);
  });
});
