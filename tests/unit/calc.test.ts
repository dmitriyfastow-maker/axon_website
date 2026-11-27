import { describe, expect, it } from 'vitest';
import { evalExpr, exactMath, mathNote } from '../../worker/calc';

describe('calc (audit R4)', () => {
  it('evaluates with precedence and parentheses', () => {
    expect(evalExpr('2+3*4')).toBe(14);
    expect(evalExpr('(2+3)*4')).toBe(20);
    expect(evalExpr('2^10')).toBe(1024);
    expect(evalExpr('7,5*2')).toBe(15);
    expect(evalExpr('1/0')).toBeNull();
    expect(evalExpr('2+')).toBeNull();
  });
  it('finds arithmetic and percents in a message', () => {
    expect(exactMath('сколько будет 1250*12 за год?')).toEqual(['1250*12 = 15000']);
    expect(exactMath('посчитай 15% от 2400')).toEqual(['15% of 2400 = 360']);
    expect(exactMath('Сделай сайт для кофейни')).toEqual([]);
  });
  it('skips dates and phones', () => {
    expect(exactMath('встреча 12/05/2026')).toEqual([]);
    expect(exactMath('звоните 093-625-3419')).toEqual([]);
  });
  it('builds a prompt note only when needed', () => {
    expect(mathNote('привет')).toBe('');
    expect(mathNote('3 * 333')).toContain('3 * 333 = 999');
  });
});

describe('calc ranges', () => {
  it('does not treat «2-3 дня» as subtraction', () => {
    expect(exactMath('сделай за 2-3 дня')).toEqual([]);
    expect(exactMath('5000 - 1200')).toEqual(['5000 - 1200 = 3800']);
  });
});
