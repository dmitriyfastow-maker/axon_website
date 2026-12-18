import { describe, expect, it } from 'vitest';
import { evalFormula, sanitizeTool } from '../../worker/toolcore';

const fields = [['price', 6], ['cost', 2], ['rent', 1800], ['sales', 40], ['days', 26]].map(([id, value]) => ({ id, label: id, value }));
const REV = { label: 'Revenue', unit: '$', f: 'price * sales * days' }, NET = { label: 'Net profit', unit: '$', f: '(price - cost) * sales * days - rent' };
const WRONG = '((price - cost) * sales * days - rent) / ((price - cost) * sales * days) * 100';
const last = (outputs: object[], fs: object[] = fields) => {
  const t = sanitizeTool({ kind: 'calc', title: 'Bakery', fields: fs, outputs });
  if (t?.kind !== 'calc') throw new Error('no tool');
  return Math.round(evalFormula(t.outputs.at(-1)!.f, Object.fromEntries(t.fields.map((f) => [f.id, f.value]))) * 10) / 10;
};

describe('a margin percent is profit / revenue (live check 18.12)', () => {
  it('repairs a margin divided by the gross profit, in three languages', () => {
    expect(last([REV, NET, { label: 'Net margin', unit: '%', f: WRONG }])).toBe(37.8);
    expect(last([{ ...REV, label: 'Выручка в месяц' }, { ...NET, label: 'Чистая прибыль' }, { label: 'Маржа', unit: '%', f: WRONG }])).toBe(37.8);
    expect(last([{ ...REV, label: 'Виручка' }, { ...NET, label: 'Чистий прибуток' }, { label: 'Маржа, %', f: WRONG }])).toBe(37.8);
  });
  it('repairs a fraction shown as a percent', () => expect(last([REV, NET, { label: 'Profit margin', unit: '%', f: '((price - cost) * sales * days - rent) / (price * sales * days)' }])).toBe(37.8));
  it('leaves a right, a gross and a per-unit margin alone', () => {
    expect(last([REV, NET, { label: 'Margin', unit: '%', f: 'round(((price - cost) * sales * days - rent) / (price * sales * days) * 100)' }])).toBe(38);
    expect(last([REV, NET, { label: 'Gross margin', unit: '%', f: '(price - cost) / price * 100' }])).toBe(66.7);
    expect(last([REV, NET, { label: 'Маржа', unit: '%', f: '(price - cost) / price * 100' }])).toBe(66.7);
  });
  it('never mixes a daily revenue with a monthly profit', () => expect(last([{ label: 'Revenue per day', unit: '$', f: 'price * sales' }, NET, { label: 'Net margin', unit: '%', f: WRONG }])).toBe(56.7));
  it('takes the revenue from a field', () => {
    const fs = [{ id: 'rev', label: 'Выручка', value: 10000 }, { id: 'c', label: 'Расходы', value: 7000 }];
    expect(last([{ label: 'Прибыль', f: 'rev - c' }, { label: 'Маржа', unit: '%', f: '(rev - c) / c * 100' }], fs)).toBe(30);
  });
});
