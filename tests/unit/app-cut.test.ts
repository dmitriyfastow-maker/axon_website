import { describe, expect, it } from 'vitest';
import { shapeReply } from '../../worker/workspace';

// Audit R1: a game cut by the length limit must not look finished.
describe('cut app page', () => {
  it('warns when the page has no closing marker', () => {
    const r = shapeReply('Игра готова.\n[[APP: Змейка]]<html><body><canvas></canvas><script>let a=', 'chat', 'сделай игру змейка', 'ru');
    expect(r.doc?.app).toBe(true);
    expect(r.reply).toMatch(/оборвалась/);
  });
  it('stays quiet for a complete page', () => {
    const r = shapeReply('Игра готова.\n[[APP: Змейка]]<html><body><canvas></canvas></body></html>[[/APP]]', 'chat', 'сделай игру змейка', 'ru');
    expect(r.doc?.app).toBe(true);
    expect(r.reply).not.toMatch(/оборвалась/);
  });
});
