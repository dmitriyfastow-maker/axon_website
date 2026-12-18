import { describe, expect, it } from 'vitest';
import { freeOut, nextUtcDay } from '../../worker/meter';

describe("Cloudflare's free AI of the day is used up (18.12)", () => {
  it('knows this refusal from any other error', () => {
    expect(freeOut(new Error('4006: you have used up your daily free allocation of 10,000 neurons, please upgrade'))).toBe(true);
    expect(freeOut(new Error('3040: Capacity temporarily exceeded'))).toBe(false);
    expect(freeOut(null)).toBe(false);
  });
  it('names the next midnight in UTC', () => {
    expect(nextUtcDay(Date.parse('2026-12-18T21:20:00Z'))).toBe('2026-12-19T00:00:00.000Z');
    expect(nextUtcDay(Date.parse('2026-12-31T23:59:59Z'))).toBe('2027-01-01T00:00:00.000Z');
  });
});
