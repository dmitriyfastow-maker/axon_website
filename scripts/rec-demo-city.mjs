// Records a short screencast of /demo/city/: request → city → owner notice. Usage: node scripts/rec-demo-city.mjs <outdir> [vertical]
// vertical → 9:16 (phone viewport 405×720, scaled to 720×1280) as city-demo-<lang>-9x16.mp4 for Stories/Reels.
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
const out = process.argv[2] || 'public/demo';
const vert = process.argv[3] === 'vertical';
const [VW, VH, OW, OH] = vert ? [405, 720, 720, 1280] : [1280, 720, 1280, 720];
const sfx = vert ? '-9x16' : '';
const base = process.env.BASE || 'https://vaxogroup.com';
const T = { ru: ['Анна', 'Стрижка в пятницу в 18:00'], ua: ['Олена', 'Стрижка в пʼятницю о 18:00'], en: ['Anna', 'A haircut on Friday at 18:00'] };
const browser = await chromium.launch({ channel: 'chrome', args: vert ? ['--window-size=405,720'] : [] }) // headless screencast follows window size, not viewport;
for (const [lang, [n, w]] of Object.entries(T)) {
  const tmp = fs.mkdtempSync(`${out}/.rec-`);
  const ctx = await browser.newContext({ viewport: { width: VW, height: VH }, deviceScaleFactor: vert ? 2 : 1, isMobile: vert, hasTouch: vert });
  const p = await ctx.newPage();
  // CDP screencast → JPEG frames with timestamps (Playwright's own video needs its bundled ffmpeg).
  const cdp = await ctx.newCDPSession(p); const frames = [];
  cdp.on('Page.screencastFrame', (f) => { const i = frames.length; fs.writeFileSync(`${tmp}/${i}.jpg`, Buffer.from(f.data, 'base64')); frames.push(f.metadata.timestamp); cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, maxWidth: OW, maxHeight: OH, everyNthFrame: 1 });
  await p.goto(`${base}/demo/city/?lang=${lang}`, { waitUntil: 'networkidle' });
  await p.waitForTimeout(800);
  await p.locator('[data-try]').scrollIntoViewIfNeeded();
  await p.waitForTimeout(600);
  await p.locator('[data-bsel]').selectOption('salon');
  await p.locator('input[name=n]').pressSequentially(n, { delay: 90 });
  await p.locator('input[name=w]').pressSequentially(w, { delay: 55 });
  await p.waitForTimeout(500);
  await p.locator('[data-try] button[type=submit]').click();
  await p.waitForSelector('dialog.vxc[open]', { timeout: 15000 });
  await p.waitForSelector('.dc-tg', { timeout: 15000 });
  await p.waitForTimeout(5500);
  await cdp.send('Page.stopScreencast'); await ctx.close();
  frames.push(frames.at(-1) + 0.5);
  const list = frames.slice(0, -1).map((t, i) => `file '${i}.jpg'\nduration ${Math.max(0.001, frames[i + 1] - t).toFixed(3)}`).join('\n') + `\nfile '${frames.length - 2}.jpg'\n`;
  fs.writeFileSync(`${tmp}/list.txt`, list);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', `${tmp}/list.txt`, '-vf', `fps=25,scale=${OW}:${OH}:force_original_aspect_ratio=decrease,pad=${OW}:${OH}:(ow-iw)/2:(oh-ih)/2,setsar=1`, '-ss', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '28', '-preset', 'slow', '-movflags', '+faststart', '-an', `${out}/city-demo-${lang}${sfx}.mp4`]);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-sseof', '-3', '-i', `${out}/city-demo-${lang}${sfx}.mp4`, '-frames:v', '1', '-q:v', '4', `${out}/city-demo-${lang}${sfx}.jpg`]);
  fs.rmSync(tmp, { recursive: true });
  console.log(lang, fs.statSync(`${out}/city-demo-${lang}${sfx}.mp4`).size);
}
await browser.close();
