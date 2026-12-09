import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fontCss } from '../../worker/fontcss';

// 10.12: no page we generate asks Google Fonts for anything (visitor IP to a third party, L7 in the legal review).
describe('self-hosted fonts', () => {
  it('no Google Fonts host in templates, examples or the CSP', () => {
    const files = ['worker/sitekit.ts', 'worker/reviews.ts', 'worker/modules.ts', 'public/_headers',
      ...readdirSync('public/examples', { recursive: true }).map(String).filter((f) => f.endsWith('.html')).map((f) => 'public/examples/' + f)];
    for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
  });
  it('every template font set has a local stylesheet whose files exist', () => {
    const sets = [...readFileSync('worker/sitekit.ts', 'utf8').matchAll(/fonts: '([^']*)'/g)].map((m) => m[1]);
    expect(sets.length).toBeGreaterThanOrEqual(5);
    for (const q of sets) {
      const css = fontCss(q);
      expect(css, q).toBeTruthy();
      const body = readFileSync('public' + css, 'utf8');
      const urls = [...body.matchAll(/url\((\/fonts\/g\/f\/[0-9a-f]+\.woff2)\)/g)].map((m) => m[1]);
      expect(urls.length, q).toBeGreaterThan(0);
      for (const u of urls) expect(existsSync('public' + u), u).toBe(true);
    }
  });
  it('the licence travels with the fonts', () => {
    expect(readFileSync('public/fonts/g/OFL.txt', 'utf8')).toContain('SIL Open Font License');
  });
});
