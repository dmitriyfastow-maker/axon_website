import { describe, expect, it } from 'vitest';
import { splitReply, voicePrompt } from '../../worker/voice';
import { takePhrases } from '../../src/scripts/voiceplay';

describe('voice brain (03.12)', () => {
  it('reads the emotion tag and the work mark, and never speaks them', () => {
    const r = splitReply('[[E:excited]] Отлично, начинаю прямо сейчас! [[WORK]]');
    expect(r.emo).toBe('excited'); expect(r.work).toBe(true); expect(r.text).toBe('Отлично, начинаю прямо сейчас! ');
  });
  it('an unknown emotion is ignored; a half-streamed tag is hidden', () => {
    expect(splitReply('[[E:angry]] Привет').emo).toBe('');
    expect(splitReply('Привет! [[E:ha').text).toBe('Привет! ');
  });
  it('a tag with one closing bracket (seen live 04.12) is read and never shown', () => {
    expect(splitReply('[[E:thinking]').text).toBe('');
    const r = splitReply('[[E:thinking] Начните с повторных визитов.');
    expect(r.emo).toBe('thinking'); expect(r.text).toBe('Начните с повторных визитов.');
    expect(splitReply('[[E:calm]] Да').text).toBe('Да');
  });
  it('the voice prompt is short and asks for a male raccoon who speaks briefly', () => {
    const p = voicePrompt('ru', 'Thursday', '');
    expect(p.length).toBeLessThan(2000);
    expect(p).toMatch(/masculine/); expect(p).toMatch(/\[\[WORK\]\]/);
  });
});

describe('phrases for the voice', () => {
  it('a long first sentence still streaming starts at its first pause; finished sentences go one by one', () => {
    const a = takePhrases('Конечно, я помогу вам с этим прямо сейчас, без', 0, true, false);
    expect(a.phrases).toEqual(['Конечно, я помогу вам с этим прямо сейчас,']);
    const b = takePhrases('Конечно, помогу. Вот что я предлагаю сделать дальше.', 0, true, false);
    expect(b.phrases).toEqual(['Конечно, помогу.', 'Вот что я предлагаю сделать дальше.']);
  });
  it('an unfinished sentence waits; at the end everything is said', () => {
    const a = takePhrases('Привет! Я Vax и сейчас', 0, false, false);
    expect(a.phrases).toEqual([]);
    const b = takePhrases('Привет! Я Vax и сейчас', 0, false, true);
    expect(b.phrases.join(' ')).toBe('Привет! Я Vax и сейчас');
  });
  it('nothing is lost or repeated across many small pieces of the stream', () => {
    const full = 'Это будет шестьсот. Легкотня, я даже не задумывался! А ещё могу посчитать проценты, налоги и скидки.';
    let next = 0, first = true; const said: string[] = [];
    for (let i = 1; i <= full.length; i += 3) { const r = takePhrases(full.slice(0, i), next, first, false); said.push(...r.phrases); if (r.phrases.length) first = false; next = r.next; }
    said.push(...takePhrases(full, next, first, true).phrases);
    expect(said.join(' ').replace(/\s+/g, ' ')).toBe(full);
  });
  it('sends a short opening sentence alone, then cuts the next one at its first pause', () => {
    const a = takePhrases('Конечно! Я соберу для вас сайт с записью, меню и', 0, true, false);
    expect(a.phrases).toEqual(['Конечно!', 'Я соберу для вас сайт с записью,']);
  });
});
