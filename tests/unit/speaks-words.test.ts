import { describe, it, expect } from 'vitest';
import { speaks } from '../../worker/workspace';
describe('speaks without unique letters', () => {
  it('ru by words', () => { expect(speaks('Напиши 3 идеи поста для пекарни')).toBe('ru'); expect(speaks('Сделай мне сайт')).toBe('ru'); });
  it('ua by words', () => { expect(speaks('Зроби мені сайт')).toBe('ua'); expect(speaks('Напиши що робити')).toBe('ua'); });
  it('letters still win', () => { expect(speaks('Привіт')).toBe('ua'); expect(speaks('Объясни')).toBe('ru'); expect(speaks('hello there')).toBe('en'); });
});
