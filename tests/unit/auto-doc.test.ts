import { describe, expect, it } from 'vitest';
import { autoTitle, shapeReply } from '../../worker/workspace';

const WISH = 'Склади прайс для студії манікюру на 6 послуг з цінами в гривнях таблицею і коротко поясни, як подати підвищення цін.';
const LONG = `Ось професійний прайс.\n\n### Прайс на послуги манікюрної студії\n\n| Послуга | Ціна |\n| :--- | :--- |\n| Манікюр | 450 |\n\n***\n\n${'Поясніть цінність клієнтам. '.repeat(60)}\n\n[[CHOICE:Побудувати всю систему|Тільки те, що я попросив]]`;

describe('a long answer turned into a document (live check 18.12)', () => {
  it('keeps the choice buttons in the chat, not in the document', () => {
    const r = shapeReply(LONG, 'chat', WISH, 'ua');
    expect(r.doc?.body).toContain('| Манікюр | 450 |');
    expect(r.doc?.body).not.toContain('[[');
    expect(r.reply).toContain('[[CHOICE:Побудувати всю систему|Тільки те, що я попросив]]');
  });
  it('leaves no lone star from a *** line, in the document or the chat', () => {
    expect(shapeReply(LONG, 'chat', WISH, 'ua').doc?.body).not.toMatch(/^\s*\*\s*$/m);
    expect(shapeReply('Один.\n\n***\n\nДва.', 'chat', WISH, 'ua').reply).toBe('Один.\n\nДва.');
  });
  it('names the document by its heading, else by whole words of the request', () => {
    expect(shapeReply(LONG, 'chat', WISH, 'ua').doc?.title).toBe('Прайс на послуги манікюрної студії');
    const t = autoTitle('Просто текст', WISH);
    expect(t.length).toBeLessThanOrEqual(60);
    expect(WISH.startsWith(t + ' ')).toBe(true);
  });
  it('moves the buttons out of a marked document too and still says something in the chat', () => {
    const r = shapeReply('[[DOC: Прайс]]\n| a | b |\n|---|---|\n| 1 | 2 |\n\n[[CHOICE:Всё|Только это]]\n[[/DOC]]', 'chat', WISH, 'ru');
    expect(r.doc?.body).not.toContain('[[');
    expect(r.reply).toMatch(/\S+[\s\S]*\[\[CHOICE:Всё\|Только это\]\]$/);
    expect(r.reply.startsWith('[[')).toBe(false);
  });
  it('takes an explanation written before the page code out of the app', () => {
    const r = shapeReply('[[APP: Calc]]\nRaise prices step by step.\n\n[[CHOICE:All|Only this]]<!DOCTYPE html>\n<html><body><script>1</script></body></html>[[/APP]]', 'chat', 'calculator', 'en');
    expect(r.doc?.body.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(r.reply).toBe('Raise prices step by step.\n\n[[CHOICE:All|Only this]]');
  });
});
