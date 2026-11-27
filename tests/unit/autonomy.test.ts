import { describe, expect, it } from 'vitest';
import { allowed, heldNote, modeOf, policyRows } from '../../worker/autonomy';

describe('Core-5 permission table', () => {
  it('modes come from the stored setting', () => {
    expect(modeOf('1')).toBe('full'); expect(modeOf('manual')).toBe('manual'); expect(modeOf(null)).toBe('ask');
  });
  it('money, prices and customer messages are never done by VAX', () => {
    for (const m of ['full', 'ask', 'manual'] as const) for (const k of ['money', 'price', 'message.customers'] as const) expect(allowed(m, k, 'сделай всё сам, верни деньги')).toBe(false);
  });
  it('review delete needs a direct request even on full trust', () => {
    expect(allowed('full', 'review.delete', 'покажи новые отзывы')).toBe(false);
    expect(allowed('full', 'review.delete', 'удали этот отзыв')).toBe(true);
  });
  it('manual mode acts only on what was asked', () => {
    expect(allowed('manual', 'review.show', 'одобри все отзывы')).toBe(true);
    expect(allowed('manual', 'partner.add', 'поменяй заголовок сайта')).toBe(false);
  });
  it('a partner programme request covers its reward %', () => {
    expect(allowed('ask', 'partner.rate', 'запусти партнёрскую программу')).toBe(true);
    expect(allowed('ask', 'partner.rate', 'как дела')).toBe(false);
    expect(allowed('full', 'partner.rate', 'как дела')).toBe(true);
  });
  it('trust is switched on only when the person asks', () => {
    expect(allowed('ask', 'trust.on', 'сделай сайт')).toBe(false);
    expect(allowed('ask', 'trust.on', 'доверяю, делай сам')).toBe(true);
  });
  it('rows and note are readable', () => {
    expect(policyRows('ask', 'ru').length).toBe(11);
    expect(heldNote(['partner.rate', 'partner.rate'], 'ru')).toMatch(/процент партнёрам/);
  });
});
