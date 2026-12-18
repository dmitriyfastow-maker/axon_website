import { describe, expect, it } from 'vitest';
import { figureLines, figuresOf, mathOff, numbersIn, type ToolSpec } from '../../worker/toolcore';

const SAID = 'My bakery sells 40 loaves a day at $6, ingredients cost $2 per loaf and rent is $1,800 a month. Am I profitable over 26 working days?';
const TOOL: ToolSpec = {
  kind: 'calc', title: 'Bakery', fields: [['price', 6], ['cost', 2], ['rent', 1800], ['sales', 40], ['days', 26]].map(([id, value]) => ({ id: id as string, label: id as string, value: value as number })),
  outputs: [{ label: 'Net profit', unit: '$', f: '(price - cost) * sales * days - rent' }, { label: 'Break-even', unit: 'loaves', f: 'ceil(rent / (price - cost) / days)' }],
};

describe('the text must agree with the calculator (live check 18.12)', () => {
  const figs = figuresOf(TOOL, SAID);
  it('computes the results by code from the numbers of the message', () => expect(figs.map((f) => f.value)).toEqual([2360, 18]));
  it('catches the wrong profit and the self-correction', () => {
    expect(mathOff('Yes. Net profit of $1,200 per month. You need 18 loaves per day.', figs)).toBe(true);
    expect(mathOff('Profit $2,360, break-even 18. Wait, I recalculated.', figs)).toBe(true);
  });
  it('leaves a right answer alone in every notation', () => {
    for (const t of ['$2,360 and 18 loaves', '2 360 $ и 18 буханок', '2360,00 $ і 18 буханок', '$2360.']) expect(mathOff(t + ' 18.', figs)).toBe(false);
  });
  it('stays out when the calculator runs on invented values', () => expect(figuresOf(TOOL, 'Make me a bakery profit calculator')).toEqual([]));
  it('reads numbers and prints results', () => {
    expect(numbersIn('1 250 000 грн, 17.3, 1,234.50')).toEqual([1250000, 17.3, 1234.5]);
    expect(figureLines([{ label: 'A', unit: '$', value: -12360.5 }, { label: 'B', unit: 'шт', value: 18 }])).toBe('• A: −$12\u00a0360.5\n• B: 18 шт');
  });
});
