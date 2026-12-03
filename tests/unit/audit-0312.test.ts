import { describe, it, expect } from 'vitest';
import { wantsSite, WANTS_APP } from '../../worker/workspace';

describe('03.12 client audit', () => {
  it('a game FOR a site is a game, not a new site', () => {
    const q = 'Сделай простую игру для сайта кофейни: ловить падающие кофейные зёрна чашкой, счёт и рекорд.';
    expect(wantsSite(q)).toBe(false);
    expect(WANTS_APP.test(q)).toBe(true);
    expect(wantsSite('Зроби гру для мого сайту')).toBe(false);
    expect(wantsSite('Make a quiz for my website')).toBe(false);
  });
  it('a site is still a site', () => {
    expect(wantsSite('Сделай сайт для моей кофейни «Зерно» в Днепре')).toBe(true);
    expect(wantsSite('Сделай сайт для игрового клуба')).toBe(true);
  });
});

import { wantsCrm } from '../../worker/workspace';
describe('03.12 CRM wish builds the real CRM', () => {
  it('detects a CRM for a business', () => {
    expect(wantsCrm('Мне нужна CRM для студии маникюра: клиенты, записи, напоминания')).toBe(true);
    expect(wantsCrm('Make a CRM for my yoga studio')).toBe(true);
    expect(wantsCrm('Что такое CRM?')).toBe(false);
    expect(wantsCrm('Подключи CRM к заявкам с моего сайта')).toBe(false);
  });
});

import { facts } from '../../worker/modules';
describe('03.12 site facts from the wish', () => {
  it('reads daily hours and priced items', () => {
    const f = facts('THE WISH: кофейня, работаем ежедневно 8–20, адрес Яворницкого 45. Меню с ценами: эспрессо 45 грн, капучино 65 грн, круассан 55 грн.');
    expect(f.open).toEqual({ days: [1, 2, 3, 4, 5, 6, 7], from: '08:00', to: '20:00' });
    expect(f.hours).toBe('Ежедневно 08:00–20:00');
    expect(f.menu.map((m) => m.n)).toEqual(['Эспрессо', 'Капучино', 'Круассан']);
    expect(f.menu[1].p).toBe('65 грн');
  });
  it('weekday hours, no hours, a budget is not a menu item', () => {
    expect(facts('Барбершоп, Пн-Пт с 10:00 до 21:00').open).toEqual({ days: [1, 2, 3, 4, 5], from: '10:00', to: '21:00' });
    expect(facts('Сайт для барбершопа').open).toBeUndefined();
    expect(facts('бюджет 300 $ на рекламу').menu).toEqual([]);
  });
});

import { isTestLead } from '../../worker/biz';
describe('03.12 test requests stay out of the morning CRM email', () => {
  it('spots test requests, keeps real ones', () => {
    expect(isTestLead({ name: 'тест', contact: '+380501112233' })).toBe(true);
    expect(isTestLead({ name: 'Иван', contact: 'test@gmail.com' })).toBe(true);
    expect(isTestLead({ name: 'Test', contact: 'a@b.co' })).toBe(true);
    expect(isTestLead({ name: 'Анна', contact: '+380671234567', note: 'Мужская стрижка' })).toBe(false);
    expect(isTestLead({ name: 'Тестов Петр', contact: '+380671234567' })).toBe(false);
  });
});
