import { describe, expect, it } from 'vitest';
import { guard, cleanEls, bareGoal } from '../../worker/agent';

const els = cleanEls([
  { i: 1, tag: 'input', type: 'text', label: 'Search' },
  { i: 2, tag: 'input', type: 'password', label: 'Password', secret: true },
  { i: 3, tag: 'button', type: 'submit', label: 'Найти', form: 'data' },
  { i: 4, tag: 'button', label: 'Оплатить заказ' },
  { i: 5, tag: 'input', type: 'text', label: 'Номер карты' },
  { i: 6, tag: 'a', label: 'Подробнее' },
]);

describe('Vax for Chrome guard', () => {
  it('types into an ordinary field', () => {
    const s = guard({ say: 'ищу', act: { t: 'type', i: 1, v: 'Рим' } }, els, 'page', 'ru');
    expect(s.act).toEqual({ t: 'type', i: 1, v: 'Рим' });
    expect(s.confirm).toBe(false);
  });
  it('never types passwords, cards or long numbers', () => {
    expect(guard({ act: { t: 'type', i: 2, v: 'x' } }, els, '', 'ru').act.t).toBe('ask');
    expect(guard({ act: { t: 'type', i: 5, v: '1' } }, els, '', 'ru').act.t).toBe('ask');
    expect(guard({ act: { t: 'type', i: 1, v: '4111 1111 1111 1111'.replace(/ /g, '') } }, els, '', 'en').act.t).toBe('ask');
  });
  it('asks Yes before paying or submitting', () => {
    expect(guard({ act: { t: 'click', i: 4 } }, els, '', 'ru').confirm).toBe(true);
    expect(guard({ act: { t: 'click', i: 3 } }, els, '', 'ru', null, { mode: 'confirm' }).confirm).toBe(true);
    expect(guard({ act: { t: 'click', i: 6 } }, els, '', 'ru').confirm).toBe(false);
  });
  it('search forms need no Yes, data forms do (14.12)', () => {
    const e2 = cleanEls([{ i: 1, tag: 'input', type: 'search', label: 'Поиск', form: 'search' }, { i: 2, tag: 'button', type: 'submit', label: 'Go', form: 'search' }, { i: 3, tag: 'input', type: 'text', label: 'Имя', form: 'data' }, { i: 4, tag: 'button', type: 'submit', label: 'Go', form: 'data' }, { i: 5, tag: 'a', label: 'Перейти к загрузкам' }]);
    expect(guard({ act: { t: 'click', i: 2 } }, e2, '', 'ru').confirm).toBe(false);
    expect(guard({ act: { t: 'type', i: 1, v: 'python', enter: true } }, e2, '', 'ru').confirm).toBe(false);
    expect(guard({ act: { t: 'click', i: 4 } }, e2, '', 'ru', null, { mode: 'confirm' }).confirm).toBe(true);
    expect(guard({ act: { t: 'type', i: 3, v: 'Тест', enter: true } }, e2, '', 'ru', null, { mode: 'confirm' }).confirm).toBe(true);
    expect(guard({ act: { t: 'key', v: 'Enter', i: 3 } }, e2, '', 'ru', null, { mode: 'confirm' }).confirm).toBe(true);
    expect(guard({ act: { t: 'key', v: 'Enter', i: 1 } }, e2, '', 'ru').confirm).toBe(false);
    expect(guard({ act: { t: 'click', i: 5 } }, e2, '', 'ru').confirm).toBe(false);
    expect(guard({ act: { t: 'key', v: 'rm -rf' } }, e2, '', 'ru').act.t).toBe('ask');
  });
  it('modes: auto sends what was asked, never pays without Yes; step asks every action (14.12)', () => {
    const e3 = cleanEls([{ i: 1, tag: 'button', type: 'submit', label: 'Отправить', form: 'data' }, { i: 2, tag: 'button', label: 'Оплатить 500 грн' }, { i: 3, tag: 'a', label: 'Каталог' }, { i: 4, tag: 'button', label: 'Удалить аккаунт' }]);
    expect(guard({ act: { t: 'click', i: 1 } }, e3, '', 'ru', null, { mode: 'auto', goal: 'заполни форму и отправь' }).confirm).toBe(false);
    expect(guard({ act: { t: 'click', i: 1 }, confirm: true }, e3, '', 'ru', null, { mode: 'auto', goal: 'найди контакты' }).confirm).toBe(true);
    expect(guard({ act: { t: 'click', i: 1 } }, e3, '', 'ru', null, { mode: 'confirm', goal: 'заполни форму и отправь' }).confirm).toBe(true);
    expect(guard({ act: { t: 'click', i: 2 } }, e3, '', 'ru', null, { mode: 'auto', goal: 'оплати и отправь' }).confirm).toBe(true);
    expect(guard({ act: { t: 'click', i: 4 } }, e3, '', 'ru', null, { mode: 'auto', goal: 'удали и отправь' }).confirm).toBe(true);
    expect(guard({ act: { t: 'click', i: 3 } }, e3, '', 'ru', null, { mode: 'step', goal: 'x' }).confirm).toBe(true);
    expect(guard({ act: { t: 'click', i: 3 } }, e3, '', 'ru', null, { mode: 'auto', goal: 'x' }).confirm).toBe(false);
    expect(guard({ act: { t: 'type', i: 3, v: '4111111111111111' } }, e3, '', 'ru', null, { mode: 'auto', goal: 'x' }).act.t).toBe('ask');
  });
  it('stops at captcha, unknown elements and bad urls', () => {
    expect(guard({ act: { t: 'click', i: 6 } }, els, 'Please complete the reCAPTCHA', 'en').act.t).toBe('ask');
    expect(guard({ act: { t: 'click', i: 99 } }, els, '', 'en').act.t).toBe('ask');
    expect(guard({ act: { t: 'go', url: 'javascript:alert(1)' } }, els, '', 'en').act.t).toBe('ask');
    expect(guard({ act: { t: 'go', url: 'https://example.com' } }, els, '', 'en').act.t).toBe('go');
    expect(guard(null, els, '', 'en').act.t).toBe('ask');
  });
});

describe('a very short goal is about the open page (17.12, a real person: «explain» ×4 → «too vague»)', () => {
  it('adds the note for 1–3 words, also as an answer to a question', () => {
    expect(bareGoal('explain', false)).toContain('CURRENT PAGE');
    expect(bareGoal('что это такое', false)).toContain('CURRENT PAGE');
    expect(bareGoal('explain\nThe person answered: this page', false)).toContain('CURRENT PAGE');
  });
  it('stays out of the way of full tasks and tasks already running', () => {
    expect(bareGoal('find the cheapest flight to Rome', false)).toBe('');
    expect(bareGoal('explain', true)).toBe('');
  });
});
