import { describe, expect, it } from 'vitest';
import { shapeReply, tidyChat } from '../../worker/workspace';
import { md } from '../../src/scripts/md';

// 17.12: live check on the free plan — buttons read «<создать систему>», and a bare «---» stood in the chat.
describe('tidy chat reply', () => {
  it('buttons have no angle brackets, divider lines are gone', () => {
    const r = shapeReply('Пост готов.\n\n---\n\nСовет.\n[[CHOICE:<создать систему>|<только это>]]', 'chat', 'напиши пост', 'ru');
    expect(r.reply).toContain('[[CHOICE:создать систему|только это]]');
    expect(r.reply).not.toMatch(/^---$/m);
  });
  it('code and tables stay as they are', () => {
    expect(tidyChat('```\n---\n```')).toBe('```\n---\n```');
    expect(tidyChat('| a |\n|---|\n| 1 |')).toBe('| a |\n|---|\n| 1 |');
  });
  it('a divider in a document is a line', () => expect(md('a\n\n---\n\nb')).toContain('<hr>'));
});

import { dropSorry, hasText } from '../../worker/honesty';
describe('the asked text is the result', () => {
  const ad = 'Ищем продавца на полдня!\n\nПекарня ждёт человека с улыбкой.\nГрафик: 8:00–13:00, пять дней в неделю.\nОплата каждую неделю, выпечка со скидкой.\nНапишите нам, я отправлю адрес и отвечу на вопросы в тот же день.\nЖдём вас в нашей дружной команде пекарни на углу.';
  it('a written ad is not an empty promise', () => {
    expect(hasText('Напиши объявление для пекарни: ищем продавца', ad)).toBe(true);
    expect(hasText('Напиши объявление', 'Понял, сделаю объявление и пришлю.')).toBe(false);
    expect(hasText('Собери CRM', ad)).toBe(false);
  });
  it('apologies of the repair turn do not reach the client', () => {
    expect(dropSorry('Принял, исправляюсь. Я не должен был предлагать выбор, не предоставив сразу готовый инструмент.\n\nВот объявление.')).toBe('Вот объявление.');
    expect(dropSorry('Вот объявление. Понял вас верно?')).toBe('Вот объявление. Понял вас верно?');
    expect(dropSorry('Понял. Вот объявление.')).toBe('Понял. Вот объявление.');
  });
  it('italics in documents', () => { expect(md('*Цель: люди.*')).toContain('<i>Цель: люди.</i>'); expect(md('2 * 3 * 4')).not.toContain('<i>'); });
});

it('a choice without its keyword still becomes buttons, stars do not show', () => {
  const r = tidyChat('*Цель: уют.*\n\n*   Касса\n*   Витрина\n\n[[ВЫСТРОИТЬ СИСТЕМУ|Только объявление]]');
  expect(r).toContain('[[CHOICE:ВЫСТРОИТЬ СИСТЕМУ|Только объявление]]');
  expect(r).toContain('• Касса\n• Витрина');
  expect(r).not.toContain('*');
  expect(tidyChat('[[Выбрать:Создать план|Только пост]]')).toBe('[[CHOICE:Создать план|Только пост]]');
  expect(tidyChat('[[LIST: a|b;c]] 2 * 3')).toBe('[[LIST: a|b;c]] 2 * 3');
});
