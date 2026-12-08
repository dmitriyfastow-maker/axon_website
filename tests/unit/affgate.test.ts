import { describe, it, expect } from 'vitest';
import { affiliateDecision, GATE, type GateInput } from '../../worker/affgate';

const base: GateInput = { referral: { kind: 'partner', status: 'attributed' }, partner: { id: 1, strikes: 0 }, sameOwner: null, disposable: false,
  ipLeads: 1, sales: 0, reversed: 0, chargebacks: 0, code: 'AFF1' };

describe('partner code goes to Creem only for a clean sale (Решение 74, вариант А)', () => {
  it('clean partner sale → code', () => expect(affiliateDecision(base)).toEqual({ code: 'AFF1', reason: 'ok' }));
  it('client invite or no link → no code', () => {
    expect(affiliateDecision({ ...base, referral: null }).code).toBeNull();
    expect(affiliateDecision({ ...base, referral: { kind: 'client', status: 'attributed' } }).code).toBeNull();
  });
  it('attribution under review → no code', () => expect(affiliateDecision({ ...base, referral: { kind: 'partner', status: 'review' } }).code).toBeNull());
  it('self-referral → no code', () => expect(affiliateDecision({ ...base, sameOwner: 'same email' }).reason).toMatch(/self-referral/));
  it('disposable e-mail → no code', () => expect(affiliateDecision({ ...base, disposable: true }).code).toBeNull());
  it('many leads from one IP → no code', () => expect(affiliateDecision({ ...base, ipLeads: GATE.ipBurst }).code).toBeNull());
  it('blocked partner (strikes / chargebacks) → no code', () => {
    expect(affiliateDecision({ ...base, partner: { id: 1, strikes: GATE.strikes } }).code).toBeNull();
    expect(affiliateDecision({ ...base, chargebacks: GATE.maxChargebacks }).code).toBeNull();
  });
  it('high refund rate only after enough sales', () => {
    expect(affiliateDecision({ ...base, sales: 2, reversed: 2 }).code).toBe('AFF1');
    expect(affiliateDecision({ ...base, sales: 5, reversed: 2 }).code).toBeNull();
  });
  it('partner without a Creem affiliate account → no code', () => expect(affiliateDecision({ ...base, code: null }).code).toBeNull());
  it('partner with a debt from a late refund → no code until new sales cover it', () => {
    expect(affiliateDecision({ ...base, debt: 12.5 }).reason).toMatch(/^debt/);
    expect(affiliateDecision({ ...base, debt: 0 }).code).toBe('AFF1');
  });
});
