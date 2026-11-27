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
