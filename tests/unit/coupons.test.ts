import { describe, expect, it } from 'vitest';
import { FRIEND, LOYAL } from '../../worker/coupons';
import { MONTH_CAPS } from '../../worker/allowance';
import { PLAN_PRICES } from '../../worker/referrals';

// v2 07.12: clips are part of every paid plan (they spend volume), coupons are paid for by money that already came in.
const CLIP_UNITS = 56; // 8 s × $0.07 in AI cents
const net = (usd: number) => usd * (1 - 0.039 - 0.05) - 0.4; // Creem 3.9% + $0.40, tax 5%

describe('coupons v2 economics', () => {
  it('a paid plan fits whole clips at real cost', () => {
    for (const p of ['lite', 'personal', 'care', 'growth', 'pro']) expect(Math.floor(MONTH_CAPS[p] / CLIP_UNITS)).toBeGreaterThanOrEqual(4);
  });
  it('a friend coupon never costs more than 25% of the friend payment, and the friend payment stays in the plus', () => {
    for (const fp of ['lite', 'personal', 'care', 'growth', 'pro']) for (const mine of ['lite', 'personal', 'care', 'growth', 'pro']) {
      const units = Math.min(MONTH_CAPS[mine] * FRIEND.pct / 100, PLAN_PRICES[fp] * FRIEND.maxShareOfFriend * 100);
      const cost = units / 100;
      expect(cost).toBeLessThanOrEqual(PLAN_PRICES[fp] * 0.25 + 1e-9);
      expect(net(PLAN_PRICES[fp]) - PLAN_PRICES[fp] * 0.4 - cost).toBeGreaterThan(0);
    }
  });
  it('a free clip from a friend (Free plan) is covered by the cheapest friend payment', () => {
    expect(net(PLAN_PRICES.lite) - PLAN_PRICES.lite * 0.4 - CLIP_UNITS / 100).toBeGreaterThan(0);
  });
  it('a renewal with a partner (30%) and the +20% coupon stays positive', () => {
    for (const p of ['lite', 'personal', 'care', 'growth', 'pro']) {
      const price = PLAN_PRICES[p];
      const ai = Math.min(MONTH_CAPS[p] / 100, price * 0.4) * (1 + LOYAL.pct / 100);
      expect(net(price) - price * 0.3 - ai).toBeGreaterThan(0);
    }
  });
});
