// The «Plans» link must land on the plans in every language (live site by default). Usage: node scripts/test-pricing-link.mjs [base] [runs]
import { chromium } from 'playwright';
const base = process.argv[2] || 'https://vaxogroup.com', runs = +(process.argv[3] || 3);
const b = await chromium.launch({ channel: 'chromium' }); let bad = 0;
for (const [locale, p] of [['en-US', '/'], ['ru-RU', '/ru/'], ['uk-UA', '/ua/'], ['ru-RU', '/']])
  for (const [w, h] of [[1440, 900], [390, 844]])
    for (const how of ['hash', 'path', 'click'])
      for (let i = 0; i < runs; i++) {
        if (how === 'path' && p !== '/') continue;
        const c = await b.newContext({ locale, viewport: { width: w, height: h } }); const g = await c.newPage();
        try {
          await g.goto(base + (how === 'hash' ? p + '#pricing' : how === 'path' ? '/pricing' : p), { waitUntil: 'load' });
          if (how === 'click') { await g.waitForTimeout(800); await g.evaluate(() => { const a = [...document.querySelectorAll('a[href*="#pricing"]')]; if (!a.length) throw Error('no link'); a[0].click(); }); }
          await g.waitForTimeout(3600);
          // What a person needs: the «Plans» title is on screen, not hidden under the header, in the upper half.
          const r = await g.evaluate(() => { const t = document.querySelector('#pricing h2').getBoundingClientRect(); const x = document.elementFromPoint(t.left + 12, t.top + t.height / 2);
            return { h2: Math.round(t.top), seen: !!x?.closest('#pricing'), sec: Math.round(document.querySelector('#pricing').getBoundingClientRect().top), url: location.pathname + location.hash }; });
          const ok = r.seen && r.h2 > 0 && r.h2 < h / 2; if (!ok) bad++;
          if (!ok || i === 0) console.log(ok ? 'ok  ' : 'FAIL', locale, p, w, how, JSON.stringify(r));
        } catch (e) { bad++; console.log('FAIL', locale, p, w, how, String(e).slice(0, 140)); }
        await c.close();
      }
await b.close(); console.log(bad ? `FAILED: ${bad}` : 'all ok'); process.exit(bad ? 1 : 0);
