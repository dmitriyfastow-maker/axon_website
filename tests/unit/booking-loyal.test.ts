import { describe, expect, it } from 'vitest';
import { cleanBook, cleanLoyal, guestKey, loyalState } from '../../worker/booking';

describe('regular guest card', () => {
  it('keeps only a sane card', () => {
    expect(cleanLoyal({ n: 5, gift: ' free coffee ' })).toEqual({ n: 5, gift: 'free coffee' });
    expect(cleanLoyal({ n: 1, gift: 'x' })).toBeUndefined();
    expect(cleanLoyal({ n: 5, gift: '' })).toBeUndefined();
    expect(cleanBook({ loyal: { n: 4, gift: '-50%' } })?.loyal).toEqual({ n: 4, gift: '-50%' });
  });
  it('knows the same phone typed differently', () => {
    expect(guestKey('+380 67 123 45 67')).toBe(guestKey('067-123-45-67'));
    expect(guestKey('Ann@Mail.com ')).toBe('ann@mail.com');
  });
  it('counts stamps and the gift visit', () => {
    expect(loyalState({ n: 5, gift: 'g' }, 3)).toMatchObject({ stamp: 3, now: false, left: 2 });
    expect(loyalState({ n: 5, gift: 'g' }, 5)).toMatchObject({ stamp: 5, now: true, left: 0 });
    expect(loyalState({ n: 5, gift: 'g' }, 6)).toMatchObject({ stamp: 1, now: false, left: 4 });
  });
});
