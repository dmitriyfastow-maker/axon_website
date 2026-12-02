// Known issues from the 26–27.11 audit, re-checked 02.12.2026 against the current code (owner master prompt §11).
import { describe, expect, it } from 'vitest';
import { wantsSiteEdit } from '../../worker/siteedit';
import { isFalseClaim } from '../../worker/honesty';

describe('issue 6: Russian word boundaries in site edits', () => {
  it('«Верни цвет сайта зелёный» and close variants are understood as an edit', () => {
    expect(wantsSiteEdit('Верни цвет сайта зелёный')).toBe(true);
    expect(wantsSiteEdit('верни зелёный цвет сайта')).toBe(true);
    expect(wantsSiteEdit('Сделай шапку сайта тёмной')).toBe(true);
  });
});
describe('issue 4: no «done» without a real change', () => {
  it('a claim of a change with nothing changed is caught', () => {
    expect(isFalseClaim('Готово, основной цвет сайта снова зелёный #2e7d32.')).toBe(true);
  });
});
