import { describe, expect, it } from 'vitest';
import { visemeFrom } from '../../src/scripts/vaxhead';

// 1024-point FFT at 48 kHz: one bin ≈ 47 Hz
const SR = 48000, N = 1024;
const spectrum = (bands: [number, number, number][]) => {
  const f = new Uint8Array(N / 2);
  for (const [a, b, v] of bands) for (let i = Math.floor(a / (SR / N)); i <= Math.ceil(b / (SR / N)) && i < f.length; i++) f[i] = v;
  return f;
};

describe('Vax head lip-sync (visemeFrom)', () => {
  it('keeps the mouth closed in silence', () => {
    const v = visemeFrom(new Uint8Array(N / 2), SR, N);
    expect(v.open).toBe(0);
  });
  it('opens wide on a loud open vowel «а»', () => {
    const v = visemeFrom(spectrum([[120, 900, 200], [900, 2300, 170], [2300, 4500, 110]]), SR, N);
    expect(v.open).toBeGreaterThan(0.7);
  });
  it('rounds the lips on «о/у» (strong low band, weak middle)', () => {
    const v = visemeFrom(spectrum([[120, 900, 190], [900, 2300, 50]]), SR, N);
    expect(v.round).toBeGreaterThan(0.5);
    expect(v.wide).toBeLessThan(0.4);
  });
  it('spreads the lips on «и/е» (bright middle and highs)', () => {
    const v = visemeFrom(spectrum([[120, 900, 120], [900, 2300, 170], [2300, 4500, 150]]), SR, N);
    expect(v.wide).toBeGreaterThan(0.6);
    expect(v.round).toBe(0);
  });
  it('almost closes the jaw on a hiss «с/ш»', () => {
    const v = visemeFrom(spectrum([[120, 900, 20], [2300, 4500, 150], [4500, 8000, 190]]), SR, N);
    expect(v.open).toBeLessThanOrEqual(0.18);
    expect(v.wide).toBeGreaterThan(0.6);
  });
  it('a quiet voice opens the mouth less than a loud one', () => {
    const q = visemeFrom(spectrum([[120, 900, 120], [900, 2300, 90]]), SR, N);
    const l = visemeFrom(spectrum([[120, 900, 200], [900, 2300, 150]]), SR, N);
    expect(q.open).toBeLessThan(l.open);
  });
});
