// Opens the REAL Chrome side panel (chrome.sidePanel.open after a real click = user gesture) and runs a task in it.
import { chromium } from 'playwright';
import { mkdtempSync } from 'fs'; import os from 'os'; import path from 'path';
const [KEY, OUT] = process.argv.slice(2);
const EXT = path.resolve('extension');
const ctx = await chromium.launchPersistentContext(mkdtempSync(path.join(os.tmpdir(), 'vaxsp-')), { channel: 'chromium', headless: false, locale: 'ru-RU', viewport: { width: 1280, height: 800 }, args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--lang=ru', '--remote-debugging-port=9461'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const id = new URL(sw.url()).host;
{ const p = await ctx.newPage(); await p.goto('https://vaxogroup.com/api/me/as?k=' + KEY); await p.waitForTimeout(1500); await p.close(); }
const t = await ctx.newPage(); await t.goto('https://vaxogroup.com/ru/'); await t.waitForTimeout(1000);
// A helper extension page gives the user gesture that chrome.sidePanel.open needs.
const h = await ctx.newPage(); await h.goto(`chrome-extension://${id}/panel.html`);
const win = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'https://vaxogroup.com/ru/' }))[0]);
await h.evaluate((w) => { const b = document.createElement('button'); b.id = 'op'; b.textContent = 'open'; b.style.cssText = 'position:fixed;top:0;left:0;z-index:9999'; b.onclick = () => chrome.sidePanel.open({ windowId: w.windowId }); document.body.append(b); }, win);
await h.click('#op');
await sw.evaluate(async (tid) => chrome.tabs.update(tid, { active: true }), win.id);
await t.bringToFront(); await t.waitForTimeout(2000);
await h.close();
// The side panel is not a Playwright page: reach it through Chrome's own debugging list.
const list = await (await fetch('http://127.0.0.1:9461/json/list')).json();
const tg = list.find((x) => x.url.includes(id + '/panel.html'));
console.log('targets:', list.map((x) => x.type + ' ' + x.url.slice(0, 70)).join(' , '));
if (tg) {
  const ws = new WebSocket(tg.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
  let n = 0; const wait = {}; ws.onmessage = (m) => { const d = JSON.parse(m.data); if (wait[d.id]) wait[d.id](d.result); };
  const ev = (expr) => new Promise((r) => { const k = ++n; wait[k] = (res) => r(res?.result?.value); ws.send(JSON.stringify({ id: k, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true } })); });
  console.log('panel size:', await ev('innerWidth + "x" + innerHeight'), '| signed-in form visible:', await ev("!document.querySelector('#form').hidden"));
  await ev("document.querySelector('#goal').value = 'Открой раздел «Примеры» и скажи, какие там есть фильтры'; document.querySelector('#form').requestSubmit ? document.querySelector('#form').requestSubmit() : document.querySelector('#go').click(); 1");
  for (let i = 0; i < 25; i++) { await t.waitForTimeout(2000); if (!(await ev("document.querySelector('#go').disabled"))) break; }
  console.log('LOG:', String(await ev("document.querySelector('#log').innerText")).replace(/\n+/g, ' | '));
  console.log('page now:', t.url());
  await (await fetch('http://127.0.0.1:9461/json/list')).json();
  await t.screenshot({ path: path.join(OUT, 'sidepanel-page.png') });
  ws.close();
}
await ctx.close();
