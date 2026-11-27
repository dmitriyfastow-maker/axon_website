// Audit (27.11): a game or app counts as working only if it really runs in a browser — not just «the HTML is closed».
// For each file: no JS errors, a start/play button (clicked if there is one), and the screen actually changes after
// input (canvas pixels or DOM). Usage: node scripts/app-check.mjs file1.html [file2.html …]  → JSON lines.
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';

const files = process.argv.slice(2);
// The installed Chrome when Playwright's own browser is missing.
const exe = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'; // a temporary profile, never the user's
const browser = await chromium.launch({ headless: true, ...((await import('node:fs')).existsSync(exe) ? { executablePath: exe } : {}) });
for (const f of files) {
  const page = await browser.newPage({ viewport: { width: 420, height: 760 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message || e).slice(0, 160)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });
  const html = readFileSync(f, 'utf8');
  const out = { file: f.split('/').pop(), closed: /<\/html>\s*$/i.test(html.trim()), errors, started: false, changes: false };
  try {
    await page.setContent(html, { waitUntil: 'load', timeout: 15000 });
    await page.waitForTimeout(600);
    const snap = () => page.evaluate(() => {
      const c = document.querySelector('canvas');
      let px = '';
      if (c) { try { px = c.toDataURL().slice(-400); } catch { px = 'tainted'; } }
      return px + '|' + document.body.innerText.slice(0, 400);
    });
    const before = await snap();
    const btn = page.locator('button:visible, [role=button]:visible').filter({ hasText: /старт|начать|играть|start|play|go|поехали|почати|грати|далее|next|пройти/i }).first();
    if (await btn.count()) { await btn.click({ timeout: 3000 }).catch(() => {}); out.started = true; }
    else { await page.mouse.click(210, 380); }
    for (const k of ['ArrowLeft', 'ArrowRight', 'Space', 'ArrowLeft']) { await page.keyboard.press(k).catch(() => {}); await page.waitForTimeout(250); }
    await page.mouse.move(100, 600); await page.mouse.move(320, 600);
    await page.waitForTimeout(1200);
    out.changes = (await snap()) !== before;
    out.ok = out.closed && !errors.length && out.changes;
  } catch (e) { errors.push('load: ' + String(e).slice(0, 120)); out.ok = false; }
  console.log(JSON.stringify(out));
  await page.close();
}
await browser.close();
