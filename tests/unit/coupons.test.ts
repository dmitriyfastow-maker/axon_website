import { describe, expect, it } from 'vitest';
import { clipDeal } from '../../worker/coupons';

describe('clip deal (coupons 07.12)', () => {
  it('no bonuses: list price', () => {
    expect(clipDeal(2.99, { months: 0, armed: null, bonusBalance: 0 })).toMatchObject({ price: 2.99, pct: 0, why: null, bonus: 0 });
  });
  it('regular customer: −10% without a coupon', () => {
    expect(clipDeal(2.99, { months: 3, armed: null, bonusBalance: 0 })).toMatchObject({ price: 2.69, pct: 10, why: 'loyal' });
  });
  it('discounts do not add up: the larger one counts', () => {
    const d = clipDeal(2.99, { months: 5, armed: 7, bonusBalance: 0 });
    expect(d).toMatchObject({ pct: 20, why: 'coupon', coupon: 7, price: 2.39 });
  });
  it('bonuses pay at most 20% of what is left', () => {
    expect(clipDeal(2.99, { months: 0, armed: null, bonusBalance: 50 })).toMatchObject({ bonus: 0.59, price: 2.4 });
    expect(clipDeal(2.99, { months: 0, armed: null, bonusBalance: 0.3 })).toMatchObject({ bonus: 0.3, price: 2.69 });
  });
  it('worst case still covers Google + fees', () => {
    const d = clipDeal(2.99, { months: 9, armed: 1, bonusBalance: 99 });
    expect(d.price).toBeGreaterThan(0.56 + 0.4 + d.price * 0.09);
  });
});
