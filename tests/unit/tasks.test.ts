import { describe, expect, it } from 'vitest';
import { STEPS } from '../../worker/tasks';
import { WANTS_APP } from '../../worker/workspace';

describe('VAX Core-1 task card', () => {
  it('every kind ends with a check or a handoff', () => {
    for (const [k, s] of Object.entries(STEPS)) expect(['check', 'handoff']).toContain(s[s.length - 1]), expect(s[0]).toBe('understand'), void k;
  });
});
describe('apps the benchmark saw cut', () => {
  it('PWA, mobile app, cabinet, tracker are app tasks', () => {
    for (const q of ['Сделай PWA-приложение списка покупок', 'Сделай мобильное приложение для записи к мастеру', 'Сделай личный кабинет клиента для фитнес-клуба', 'Сделай интерактивный трекер привычек']) expect(WANTS_APP.test(q)).toBe(true);
    expect(WANTS_APP.test('Какое приложение лучше для заметок?')).toBe(false);
  });
});

import { scriptError } from '../../worker/jscheck';
describe('server syntax check of made apps', () => {
  it('passes valid pages, catches a broken script, skips JSON and external scripts', () => {
    expect(scriptError('<html><script>let a = 1; function f(){ return a }</script></html>')).toBeNull();
    expect(scriptError('<script type="module">import x from "./x.js"; export const y = 1;</script>')).toBeNull();
    expect(scriptError('<script>let a = ;</script>')).toMatch(/Unexpected token/);
    expect(scriptError('<script type="application/ld+json">{"a":1}</script><script src="x.js"></script>')).toBeNull();
  });
});
