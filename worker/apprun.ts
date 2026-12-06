// 27.11 (Dmitry: «целостность кода недостаточна»): a game or app made in the background really runs in a browser on the
// server (Cloudflare Browser Run) before its card says «done»: no JavaScript errors, a start button is pressed if there is
// one, keys and taps are sent, and the screen must actually change. The included Browser Run time (10 h a month on Workers
// Paid) is counted, and checks stop at 8 h a month, so this never becomes a new bill. Without the binding or past the
// budget the card says the run was not checked — never «checked».
import puppeteer from '@cloudflare/puppeteer';
import type { DB } from './partner.js';
import { closeTask } from './tasks.js';
import { logTask } from './tasklog.js';

type Env = { LEADS: DB; BROWSER?: unknown };
export const BROWSER_BUDGET_MS = 8 * 3600e3; // of the 10 h included each month
const key = () => 'browser_ms_' + new Date().toISOString().slice(0, 7);

export async function browserUsed(db: DB): Promise<number> {
  return Number((await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key()).first<{ value: string }>().catch(() => null))?.value || 0);
}

/** Runs one page: errors, whether it reacts, how long the browser was open. */
export async function runApp(env: Env, html: string): Promise<{ ok: boolean; errors: string[]; changes: boolean; ms: number }> {
  const t0 = Date.now(), errors: string[] = [];
  const browser = await puppeteer.launch(env.BROWSER as never);
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 420, height: 760 });
    page.on('pageerror', (e: unknown) => errors.push(String((e as Error)?.message || e).slice(0, 160)));
    page.on('console', (m: { type(): string; text(): string }) => { if (m.type() === 'error') errors.push(m.text().slice(0, 160)); });
    // the same storage the workspace gives the page (a sandboxed frame has none of its own)
    await page.setContent((await import('./appstore.js')).withStorage(html), { waitUntil: 'load', timeout: 15000 });
    await new Promise((r) => setTimeout(r, 600));
    const snap = () => page.evaluate(() => { const c = document.querySelector('canvas'); let px = ''; try { px = c ? c.toDataURL().slice(-400) : ''; } catch { px = 't'; } return px + '|' + document.body.innerText.slice(0, 400); });
    const before = await snap();
    const started = await page.evaluate(() => {
      const b = [...document.querySelectorAll('button,[role=button]')].find((x) => /старт|начать|играть|start|play|go|почати|грати|далее|next/i.test((x as HTMLElement).innerText || ''));
      if (b) { (b as HTMLElement).click(); return true; } return false;
    });
    if (!started) await page.mouse.click(210, 380);
    for (const k of ['ArrowLeft', 'ArrowRight', 'Space', 'ArrowLeft']) { await page.keyboard.press(k as never).catch(() => {}); await new Promise((r) => setTimeout(r, 250)); }
    await page.mouse.move(100, 600); await page.mouse.move(320, 600);
    await new Promise((r) => setTimeout(r, 1200));
    const changes = (await snap()) !== before;
    return { ok: !errors.length && changes, errors, changes, ms: Date.now() - t0 };
  } finally { await browser.close().catch(() => {}); }
}

/** The background check of a task's app: the card and the quality log get the real result. */
export async function checkTaskApp(env: Env, taskId: number): Promise<{ checked: boolean; ok?: boolean; note?: string }> {
  const db = env.LEADS;
  const t = await db.prepare('SELECT client_id, chat_id, kind, status, result FROM tasks WHERE id = ?').bind(taskId).first<{ client_id: number; chat_id: number; kind: string; status: string; result: string | null }>();
  const msg = t?.result ? Number(JSON.parse(t.result).msg) : 0;
  if (!t || t.kind !== 'app' || !msg || t.status === 'failed') return { checked: false };
  const row = await db.prepare('SELECT doc FROM ws_msgs WHERE id = ?').bind(msg).first<{ doc: string | null }>();
  const body = row?.doc ? String(JSON.parse(row.doc).body || '') : '';
  if (!body) return { checked: false };
  const { canUse, addUsage } = await import('./usage.js');
  if (!env.BROWSER || !(await canUse(db, 'browser_ms', 20000))) {
    await db.prepare("UPDATE tasks SET note = TRIM(COALESCE(note, '') || ' run not checked') WHERE id = ?").bind(taskId).run();
    return { checked: false, note: 'no browser budget' };
  }
  const r = await runApp(env, body);
  await addUsage(db, 'browser_ms', r.ms);
  if (!r.ok) {
    const why = r.errors[0] || 'screen does not react';
    await closeTask(db, taskId, { ok: false, msg, note: 'run: ' + why.slice(0, 120) });
    await db.prepare("UPDATE ws_msgs SET text = text || ? WHERE id = ?").bind('\n\n⚠️ Проверка запуска на сервере нашла проблему: ' + why.slice(0, 140) + '. Откройте результат — я исправлю, или напишите «исправь ошибку».', msg).run();
  }
  await logTask(db, t.client_id, t.chat_id, 'app_run', 'server-browser', 0, r.ok, r.ok ? '' : (r.errors[0] || 'no change').slice(0, 150));
  return { checked: true, ok: r.ok };
}
