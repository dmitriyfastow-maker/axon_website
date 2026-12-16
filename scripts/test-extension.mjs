// Real test of Vax for Chrome (unpacked site/extension) in Playwright's Chromium:
// 1) signed out: panel shows only the sign-in buttons; «Войти через Google» opens Google sign-in.
// 2) signed in (one-time test login link, arg 1): panel shows the task field and does a real task on vaxogroup.com.
// Usage: node scripts/test-extension.mjs <test-login-key> <outdir>
import { chromium } from 'playwright';
import { mkdtempSync } from 'fs';
import os from 'os';
import path from 'path';

const KEY = process.argv[2]; const OUT = process.argv[3] || '.';
const EXT = path.resolve('extension');
const GOAL = process.argv[4] || 'Открой раздел «Примеры» и скажи, какие фильтры там есть';
const shot = (p, n) => p.screenshot({ path: path.join(OUT, n) });

async function open(signed) {
  const ctx = await chromium.launchPersistentContext(mkdtempSync(path.join(os.tmpdir(), 'vaxext-')), {
    channel: process.env.CH || 'chromium', headless: process.env.HL !== '0', locale: 'ru-RU', viewport: { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--lang=ru', '--disable-features=DisableLoadExtensionCommandLineSwitch'],
  });
  let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = new URL(sw.url()).host;
  if (signed) { const p = await ctx.newPage(); await p.goto('https://vaxogroup.com/api/me/as?k=' + KEY); await p.waitForTimeout(2000); console.log('after login:', p.url()); await p.close(); }
  return { ctx, id };
}
async function panel(ctx, id, targetMatch) {
  const p = await ctx.newPage(); await p.setViewportSize({ width: 400, height: 800 });
  // The side panel cannot be opened by automation, so panel.html runs in a tab: «active tab» is pointed at the target page.
  await p.addInitScript((m) => { const q = chrome.tabs.query.bind(chrome.tabs); chrome.tabs.query = (o) => (o && o.active ? q({ url: m }) : q(o)); }, targetMatch);
  await p.goto(`chrome-extension://${id}/panel.html`);
  await p.waitForTimeout(2500);
  return p;
}

// 1) signed out
{
  const { ctx, id } = await open(false);
  const p = await panel(ctx, id, 'https://vaxogroup.com/*');
  console.log('SIGNED OUT → sign box visible:', !(await p.$eval('#sign', (e) => e.hidden)), '| form visible:', await p.$eval('#form', (e) => getComputedStyle(e).display !== 'none'));
  await shot(p, 'ext-1-signed-out.png');
  const [g] = await Promise.all([ctx.waitForEvent('page'), p.click('#signBtn')]);
  await g.waitForLoadState('domcontentloaded').catch(() => {}); await g.waitForTimeout(3000);
  console.log('Google button opens:', new URL(g.url()).host + new URL(g.url()).pathname);
  await ctx.close();
}
// 2) signed in + real task
if (KEY) {
  const { ctx, id } = await open(true);
  const t = await ctx.newPage(); await t.goto(process.env.START || 'https://vaxogroup.com/ru/'); await t.waitForTimeout(2000);
  const p = await panel(ctx, id, 'https://vaxogroup.com/*');
  const signedIn = await p.$eval('#sign', (e) => e.hidden);
  console.log('SIGNED IN → panel sees sign-in:', signedIn, '| form visible:', await p.$eval('#form', (e) => getComputedStyle(e).display !== 'none'));
  await shot(p, 'ext-2-signed-in.png');
  if (signedIn) {
    await p.fill('#goal', GOAL); await p.click('#go');
    for (let i = 0; i < 30; i++) {
      await p.waitForTimeout(3000);
      const yes = await p.$('button.pri:not(#go):not(#signBtn)');
      const txt = await p.$eval('#log', (e) => e.innerText);
      if (/Готово|Done|не получилось|went wrong|Лимит|Stopped|Остановлено|Напишите ответ/i.test(txt) || (await p.$eval('#go', (e) => !e.hidden && !e.disabled).catch(() => false) && i > 2)) break;
      const no = await p.$('#log button.sec');
      if (no && /Нет|No|Ні/.test(await no.innerText())) { console.log('CONFIRM ASKED: ' + (await p.$eval('#log', (e) => e.innerText)).split('\n').slice(-3).join(' | ')); await shot(p, 'ext-5-confirm.png'); await no.click(); await p.waitForTimeout(1000); break; }
      if (yes && i > 25) break;
    }
    console.log('TASK LOG:\n' + (await p.$eval('#log', (e) => e.innerText)));
    console.log('TARGET PAGE NOW:', t.url());
    await shot(p, 'ext-3-task.png'); await t.screenshot({ path: path.join(OUT, 'ext-4-target.png') });
  }
  await ctx.close();
}
