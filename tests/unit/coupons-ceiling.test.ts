import { describe, it, expect } from 'vitest';
import { within40 } from '../../worker/allowance';

describe('09.12: coupons stay inside the 40% AI ceiling', () => {
  it('a coupon fills only the gap up to 40% of the paid price', () => {
    // Plus $19: 40% = 760 AI cents. Plan volume 600 + coupon 400 → 760, not 1000.
    expect(within40(600, 400, 760)).toBe(760);
    expect(within40(600, 100, 760)).toBe(700);
  });
  it('the plan volume itself is never cut, and no ceiling means no change', () => {
    expect(within40(800, 300, 760)).toBe(800);
    expect(within40(50, 0, Infinity)).toBe(50);
  });
});
