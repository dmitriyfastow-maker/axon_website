import { describe, expect, it } from 'vitest';
import { FRIEND, LOYAL, stackPct, stepPct, pigTake, PIG_MAX } from '../../worker/coupons';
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
  it('piggy bank: 1 saved month 5%, 2 → 10%, 3 → 20%, 6 → 25%, 12 and more → 30%', () => {
    expect([0, 1, 2, 3, 5, 6, 11, 12, 24].map(stackPct)).toEqual([0, 5, 10, 20, 20, 25, 25, 30, 30]);
  });
  it('worst case of a renewal (partner 30% + team 10%, whole 40% volume + a full 30% piggy bank) never goes below zero', () => {
    for (const p of ['lite', 'personal', 'care', 'growth', 'pro']) {
      const price = PLAN_PRICES[p], n = net(price);
      const ai = Math.min(MONTH_CAPS[p] / 100, price * 0.4) * (1 + stackPct(99) / 100);
      expect(n - price * 0.3 - n * 0.1 - ai).toBeGreaterThan(0);
    }
  });
  it('even a full piggy bank costs at most ~12% of one payment, and only if all the volume is used', () => {
    for (const p of ['lite', 'personal', 'care', 'growth', 'pro']) expect((MONTH_CAPS[p] / 100) * stackPct(99) / 100 / PLAN_PRICES[p]).toBeLessThan(0.12);
  });
});

describe('piggy bank v5 (08.12)', () => {
  it('steps of one run add up to the ladder', () => {
    for (const n of [1, 2, 3, 6, 12, 20]) expect(Array.from({ length: n }, (_, i) => stepPct(i + 1)).reduce((a, b) => a + b, 0)).toBe(stackPct(n));
  });
  it('a break keeps what was saved, growth restarts, one use ≤ 30%', () => {
    // run of 3 (5+5+10) then a break and a new run of 3 (5+5+10) = 40 saved
    const steps = [1, 2, 3, 1, 2, 3].map(stepPct);
    const first = pigTake(steps);
    expect(first.pct).toBeLessThanOrEqual(PIG_MAX);
    expect(first.pct).toBe(30);
    expect(pigTake(steps.slice(first.take)).pct).toBe(10);
  });
});

