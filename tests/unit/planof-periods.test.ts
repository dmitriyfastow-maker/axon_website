import { describe, it, expect } from 'vitest';
import { planOf } from '../../worker/referrals';
import { periodPrice } from '../../worker/billing';
import { unitTable } from '../../worker/economics';

describe('09.12 audit: plan from a prepaid amount', () => {
  it('recognises every period price of every plan', () => {
    for (const [plan, price] of Object.entries({ lite: 8, personal: 19, care: 39, growth: 129, pro: 299 }))
      for (const m of [1, 3, 6, 12]) expect(planOf({ value_usd: periodPrice(price, m) } as any)).toBe(plan);
  });
  it('economics fee includes the fixed $0.40 per payment', () => {
    const row = unitTable({ cost: {}, fee: 9.9 }).find((r) => r.plan === 'lite')!;
    expect(row.fee).toBeCloseTo(8 * 0.099 + 0.4, 2);
  });
});
