import { describe, it, expect } from 'vitest';
import { guardReason } from '../../worker/partnerguard';
import { affiliateDecision, type GateInput } from '../../worker/affgate';

const s = { late: 0, chargebacks: 0, sales: 0, reversed: 0, attempts: 0 };
describe('partner guard pauses patterns on its own (Решение 79)', () => {
  it('clean partner → no pause', () => expect(guardReason(s)).toBeNull());
  it('one late refund is a cost, two is a pattern', () => {
    expect(guardReason({ ...s, late: 1 })).toBeNull();
    expect(guardReason({ ...s, late: 2 })).toMatch(/refunds after Creem/);
  });
  it('chargebacks, refund share, repeated blocked attempts', () => {
    expect(guardReason({ ...s, chargebacks: 2 })).toMatch(/chargebacks/);
    expect(guardReason({ ...s, sales: 5, reversed: 2 })).toMatch(/refund share 40%/);
    expect(guardReason({ ...s, sales: 2, reversed: 2 })).toBeNull();
    expect(guardReason({ ...s, attempts: 3 })).toMatch(/blocked attempts/);
  });
  it('low-quality traffic: many sign-ups from few addresses', () => {
    expect(guardReason({ ...s, signups: 30, ips: 5 })).toMatch(/low-quality traffic/);
    expect(guardReason({ ...s, signups: 30, ips: 25 })).toBeNull();
    expect(guardReason({ ...s, signups: 10, ips: 1 })).toBeNull();
  });
  it('a paused partner gets no code at checkout', () => {
    const base: GateInput = { referral: { kind: 'partner', status: 'attributed' }, partner: { id: 1, strikes: 0 }, sameOwner: null, disposable: false, ipLeads: 1, sales: 0, reversed: 0, chargebacks: 0, code: 'AFF1' };
    expect(affiliateDecision({ ...base, guard: 'x' }).code).toBeNull();
    expect(affiliateDecision({ ...base, guard: null }).code).toBe('AFF1');
  });
});
