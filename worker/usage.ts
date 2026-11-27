// Cloudflare resources under VAXO's own control (Dmitry 27.11). Cloudflare is the main provider; past the included amount we
// pay Cloudflare only within a budget Dmitry approved (setting `cf_overage_usd`, default 0 = no extra charges at all). Each
// resource is counted here per billing month; at 70% and 90% the owner is warned once; past the included amount and the
// budget, new work that needs the resource waits in a queue and starts by itself when the month renews. No other Cloudflare
// accounts, no key rotation: a fallback provider may be added only when it is as good and Dmitry approved it.
import type { DB } from './partner.js';

export type Res = 'wf_steps' | 'browser_ms';
/** Included in Workers Paid (checked 27.11 in Cloudflare docs) and the price past it. */
export const RES: Record<Res, { name: string; included: number; unit: string; usdPer: number; per: number }> = {
  wf_steps: { name: 'Workflows: шаги', included: 500_000, unit: 'шагов', usdPer: 0.8, per: 100_000 },
  browser_ms: { name: 'Browser Run: время браузера', included: 10 * 3600e3, unit: 'мс', usdPer: 0.09, per: 3600e3 },
};
const month = () => new Date().toISOString().slice(0, 7);
const k = (r: Res) => (r === 'browser_ms' ? 'browser_ms_' : 'use_' + r + '_') + month(); // browser_ms_* already counted since 27.11
const num = async (db: DB, key: string) => Number((await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>().catch(() => null))?.value || 0);

export async function addUsage(db: DB, r: Res, n: number) {
  await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS REAL) + ? AS TEXT)').bind(k(r), String(n), n).run();
}

export type ResState = { res: Res; name: string; used: number; included: number; pct: number; overUsd: number; level: 'ok' | 'warn70' | 'warn90' | 'over' };
export async function usageState(db: DB): Promise<{ month: string; budgetUsd: number; spentUsd: number; items: ResState[] }> {
  const budgetUsd = await num(db, 'cf_overage_usd');
  const items: ResState[] = [];
  for (const r of Object.keys(RES) as Res[]) {
    const c = RES[r], used = await num(db, k(r)), pct = Math.round((used / c.included) * 1000) / 10;
    const overUsd = Math.max(0, used - c.included) / c.per * c.usdPer;
    items.push({ res: r, name: c.name, used, included: c.included, pct, overUsd: Math.round(overUsd * 100) / 100, level: pct >= 100 ? 'over' : pct >= 90 ? 'warn90' : pct >= 70 ? 'warn70' : 'ok' });
  }
  return { month: month(), budgetUsd, spentUsd: Math.round(items.reduce((a, x) => a + x.overUsd, 0) * 100) / 100, items };
}

/** Dmitry 28.11: the overage budget is a ceiling, and Cloudflare reports charges with a delay — so ordinary work stops at
 *  80% of it (a safety margin) and only critical work may use the rest. Never past the budget. */
export const SAFE_SHARE = 0.8;
/** May new work use `need` more of this resource? Inside the included amount — yes; past it — only within the budget. */
export async function canUse(db: DB, r: Res, need: number, critical = false): Promise<boolean> {
  const s = await usageState(db), it = s.items.find((x) => x.res === r)!;
  if (it.used + need <= it.included) return true;
  const extra = Math.max(0, it.used + need - it.included) / RES[r].per * RES[r].usdPer;
  return s.spentUsd - it.overUsd + extra <= s.budgetUsd * (critical ? 1 : SAFE_SHARE);
}

/** Hourly: one warning per level per month to the owner. */
export async function usageAlerts(db: DB, notify: (t: string) => Promise<unknown>) {
  const s = await usageState(db);
  for (const lv of [50, 80, 100]) {
    if (!s.budgetUsd || s.spentUsd < (s.budgetUsd * lv) / 100) continue;
    const bk = `use_alert_budget_${s.month}_${lv}`;
    if (await num(db, bk)) continue;
    await notify(`💳 Cloudflare сверх включённого: $${s.spentUsd} из разрешённых $${s.budgetUsd} (${lv}%) за ${s.month}.${lv >= 80 ? ' Обычные фоновые задачи с платным ресурсом теперь ждут в очереди; идут только критичные, в пределах бюджета.' : ''}`).catch(() => {});
    await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(bk, '1').run();
  }
  for (const it of s.items) {
    if (it.level === 'ok') continue;
    const key = `use_alert_${it.res}_${s.month}_${it.level}`;
    if (await num(db, key)) continue;
    await notify(`⚙️ Cloudflare — ${it.name}: использовано ${it.pct}% включённого в тариф за ${s.month}.${it.level === 'over' ? ` Сверх лимита: $${it.overUsd} при разрешённом бюджете $${s.budgetUsd}. Новые задачи с этим ресурсом ${s.spentUsd >= s.budgetUsd ? 'ждут в очереди до нового месяца' : 'идут в пределах бюджета'}.` : ''}`).catch(() => {});
    await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, '1').run();
  }
}

/** Background jobs waiting for quota: kept with their request, started again when the resource is free. */
export async function queueJob(db: DB, taskId: number, job: Record<string, unknown>) {
  await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind('bgq_' + taskId, JSON.stringify(job)).run();
  await db.prepare("UPDATE tasks SET note = 'queued: quota', upd = datetime('now') WHERE id = ?").bind(taskId).run();
}
export async function queuedJobs(db: DB): Promise<{ task: number; job: Record<string, unknown> }[]> {
  const rows = (await db.prepare("SELECT key, value FROM settings WHERE key LIKE 'bgq_%' ORDER BY key LIMIT 20").all<{ key: string; value: string }>().catch(() => ({ results: [] as { key: string; value: string }[] }))).results || [];
  return rows.map((r) => ({ task: Number(r.key.slice(4)), job: JSON.parse(r.value) }));
}
export const dropJob = (db: DB, taskId: number) => db.prepare('DELETE FROM settings WHERE key = ?').bind('bgq_' + taskId).run();
