// Vax for Chrome: the task history in the panel (unpacked extension, test-ultra, one-time login written to D1 and removed after).
// Usage: node scripts/test-ext-history.mjs <outdir>
import { chromium } from 'playwright';
import { execSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'fs'; import os from 'os'; import path from 'path';
const OUT = process.argv[2] || '.', EXT = path.resolve('extension');
const d1 = (sql) => execSync(`npx wrangler d1 execute vaxo-leads --remote --command ${JSON.stringify(sql)}`, { stdio: 'pipe' });
const key = randomBytes(16).toString('hex');
let bad = 0; const ok = (n, v, i = '') => { if (!v) bad++; console.log(`${v ? '✅' : '❌'} ${n}${i ? ' — ' + i : ''}`); };
d1(`INSERT INTO settings (key, value) VALUES ('test_login_${key}', '{"kind":"client","id":10,"exp":${Date.now() + 600000},"lang":"ru"}')`);
const ctx = await chromium.launchPersistentContext(mkdtempSync(path.join(os.tmpdir(), 'vaxhist-')), { channel: 'chromium', headless: true, locale: 'ru-RU', args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--lang=ru'] });
try {
  let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const url = `chrome-extension://${new URL(sw.url()).host}/panel.html`;
  const p = await ctx.newPage(); await p.setViewportSize({ width: 400, height: 800 });
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(url); await p.waitForTimeout(2500);
  ok('signed out: no history button', !(await p.isVisible('#histBtn')));
  const l = await ctx.newPage(); await l.goto('https://vaxogroup.com/api/me/as?k=' + key); await l.waitForTimeout(2000); await l.close();
  await p.waitForSelector('#histBtn', { state: 'visible', timeout: 10000 });
  await p.click('#histBtn'); await p.waitForSelector('#hist .hi', { timeout: 15000 });
  const titles = await p.$$eval('#hist .hi', (b) => b.map((x) => x.textContent));
  ok('list of tasks', titles.length > 0 && !titles.some((t) => t.includes('🌐')), String(titles.length));
  await p.screenshot({ path: path.join(OUT, 'hist-1-list.png') });
  await p.click('#hist .hi'); await p.waitForSelector('#hist .m.me', { timeout: 15000 });
  const goal = await p.textContent('#hist .m.me');
  ok('task opens with an answer', (await p.$$('#hist .m:not(.me)')).length > 0);
  ok('no sideways scroll', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await p.screenshot({ path: path.join(OUT, 'hist-2-task.png') });
  const [w] = await Promise.all([ctx.waitForEvent('page'), p.click('#hist .row .sec')]);
  await w.waitForTimeout(6000);
  ok('«Open in Vaxo» shows this chat', (await w.evaluate(() => document.body.innerText)).includes(goal.slice(0, 40)) && !w.url().includes('#chat'), w.url());
  await w.screenshot({ path: path.join(OUT, 'hist-3-app.png') });
  await p.bringToFront(); await p.click('#hist .row .pri');
  ok('«Run again» fills the field, starts nothing', (await p.inputValue('#goal')) === goal && await p.isVisible('#log') && !(await p.isVisible('#hist')) && !(await p.textContent('#log')));
  ok('no page errors', !errs.length, errs.join(' | '));
} finally { await ctx.close(); d1(`DELETE FROM settings WHERE key = 'test_login_${key}'`); }
process.exit(bad ? 1 : 0);
