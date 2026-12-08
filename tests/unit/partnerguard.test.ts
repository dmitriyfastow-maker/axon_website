import { describe, it, expect } from 'vitest';
import { guardReason, debtLeft } from '../../worker/partnerguard';
import { affiliateDecision, type GateInput } from '../../worker/affgate';

const s = { late: 0, chargebacks: 0, sales: 0, reversed: 0, attempts: 0 };
describe('partner guard pauses patterns on its own (Решение 79)', () => {
  it('clean partner → no pause', () => expect(guardReason(s)).toBeNull());
  it('late refunds are a debt the partner closes; only 3 in 90 days go to the owner', () => {
    expect(guardReason({ ...s, late: 2 })).toBeNull();
    expect(guardReason({ ...s, late: 3 })?.owner).toBe(true);
    expect(debtLeft(-30, 10)).toBe(20);
    expect(debtLeft(-30, 45)).toBe(0);
    expect(debtLeft(-30, 10, 20)).toBe(0);
  });
  it('chargebacks, refund share, repeated blocked attempts', () => {
    expect(guardReason({ ...s, chargebacks: 2 })).toMatchObject({ kind: 'chargebacks', owner: true });
    expect(guardReason({ ...s, sales: 5, reversed: 2 })).toMatchObject({ kind: 'refund_share', owner: false });
    expect(guardReason({ ...s, sales: 2, reversed: 2 })).toBeNull();
    expect(guardReason({ ...s, attempts: 3 })).toMatchObject({ kind: 'attempts', owner: false });
  });
  it('low-quality traffic: many sign-ups from few addresses', () => {
    expect(guardReason({ ...s, signups: 30, ips: 5 })).toMatchObject({ kind: 'traffic', owner: false });
    expect(guardReason({ ...s, signups: 30, ips: 25 })).toBeNull();
    expect(guardReason({ ...s, signups: 10, ips: 1 })).toBeNull();
  });
  it('a paused partner gets no code at checkout', () => {
    const base: GateInput = { referral: { kind: 'partner', status: 'attributed' }, partner: { id: 1, strikes: 0 }, sameOwner: null, disposable: false, ipLeads: 1, sales: 0, reversed: 0, chargebacks: 0, code: 'AFF1' };
    expect(affiliateDecision({ ...base, guard: 'x' }).code).toBeNull();
    expect(affiliateDecision({ ...base, guard: null }).code).toBe('AFF1');
  });
});
