// The money gate (Dmitry 28.11): no paid call runs without an atomic reservation, and no person can ever cost more than the
// absolute limit of their subscription — not with parallel tasks, continuations, retries, the voice, the CRM, the Eye or a
// background agent. Every paid operation (Claude, web search, Gemini, music, video, pictures, Workers AI, browser runs)
// goes through reserve → run → settle (exact cost) or release. Money is kept as REAL dollars, sub-cent amounts included.
//
// VAXO AI Reserve Management (owner, 30.11.2026) — every person has their OWN limit and nothing moves between people:
//   G    — the person's AI limit for the paid period = the plan volume with its bonuses, never above 40% of the money really
//          paid for that period (allowance.ts ceilingCap). It lives exactly as long as the paid period (30 days from the
//          payment, slot by slot on a prepaid plan) and what is left at its end burns (allowance.ts paidWindow).
//   E    — what this subscription can pay for in AI after taxes, fees, the partner and the margin. For the owner's
//          reports only; it never changes anyone's limit.
//   abs  — the absolute personal limit = G. No pool, no boost, no limits borrowed from other accounts.
//   platform — all spending this calendar month ≤ the owner's setting `ai_month_budget_usd` if set.
// Burnt limits are not «free money» handed to anyone: they simply mean VAXO spent less and buys less AI credit later
// (reserve.ts plans the top-ups from the real provider balances).
import type { DB } from './partner.js';
import { PLAN_PRICES } from './referrals.js';
import { periodPrice } from './billing.js';

export const POOL_SHARE = 0.4;
/** Single tax 5% + military levy 1% (ФОП 3 group, 2026) + card fee 1.5% (assumption until the bank tariff is confirmed). */
export const TAX_FEE = 0.075;
export const INFRA_USD = 0.3;
/** The target margin is the owner's decision (Ф8, pending); 15% of the money received is the safe default. Setting `fin_target_margin`. */
export const TARGET_MARGIN = 0.15;
/** Holds older than this are treated as spent by the platform (the worker died mid-call; we cannot know). */
export const HOLD_MIN = 15;

export const month = (d = new Date()) => d.toISOString().slice(0, 7);
const ready = new WeakSet<object>();
export async function ensure(db: DB) {
  if (ready.has(db as object)) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL DEFAULT (datetime('now')), month TEXT NOT NULL,
    client_id INTEGER NOT NULL, provider TEXT NOT NULL, op TEXT NOT NULL, grp TEXT, est REAL NOT NULL, usd REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'held', payer TEXT NOT NULL DEFAULT 'user', note TEXT)`).run();
  await db.prepare('CREATE INDEX IF NOT EXISTS ledger_cm ON ledger (client_id, month)').run();
  await db.prepare('CREATE INDEX IF NOT EXISTS ledger_ms ON ledger (month, status)').run();
  await db.prepare('CREATE INDEX IF NOT EXISTS ledger_grp ON ledger (grp)').run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS allot (client_id INTEGER NOT NULL, month TEXT NOT NULL, g REAL NOT NULL, e REAL NOT NULL,
    upd TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (client_id, month))`).run();
  // per = the paid period the operation belongs to (allot.month holds the same key); start/end = that period's window.
  await db.prepare('ALTER TABLE ledger ADD COLUMN per TEXT').run().catch(() => {});
  await db.prepare('ALTER TABLE allot ADD COLUMN start TEXT').run().catch(() => {});
  await db.prepare('ALTER TABLE allot ADD COLUMN end TEXT').run().catch(() => {});
  await db.prepare('CREATE INDEX IF NOT EXISTS ledger_cp ON ledger (client_id, per)').run().catch(() => {});
  ready.add(db as object);
}

export const num = async (db: DB, key: string, d: number) => {
  const v = (await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>().catch(() => null))?.value;
  return v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? d : Number(v);
};

/** What this subscription can pay for in AI this month (E). Pure, so the rule is testable. */
export function econMax(o: { price: number; months: number; commission: number; margin?: number; taxFee?: number; infra?: number }): number {
  if (!(o.price > 0)) return 0;
  const months = Math.max(1, o.months);
  const recv = periodPrice(o.price, months) / months; // the money really received for one month of this subscription
  const comm = o.commission / months; // a commission paid at once for a prepaid period belongs to all its months
  const left = recv * (1 - (o.taxFee ?? TAX_FEE)) - comm - (o.infra ?? INFRA_USD) - recv * (o.margin ?? TARGET_MARGIN);
  return Math.max(0, Math.min(recv * POOL_SHARE, left));
}

export type Allot = { g: number; e: number; abs: number; spent: number; month: string; per: string };
export type Win = { start: string; end: string };
/** The key of a limit period: the paid window if there is one, else the calendar month (free plans, trials). */
export const perKey = (w?: Win | null, d = new Date()) => (w ? 'P' + w.start.slice(0, 19) : month(d));

/** Refreshes G and E of this person for the month and returns them with what is already spent or held. */
export async function allotFor(db: DB, clientId: number, plan: string, gCents: number, eShare = 1, win?: Win | null): Promise<Allot> {
  await ensure(db);
  const m = perKey(win);
  const price = PLAN_PRICES[plan] ?? 0;
  let e = 0;
  if (price > 0) {
    const lead = await db.prepare(`SELECT l.id FROM leads l WHERE l.client_id = ? AND l.plan = ? ORDER BY l.id DESC LIMIT 1`).bind(clientId, plan).first<{ id: number }>().catch(() => null);
    const months = lead ? Math.max(1, Math.min(12, await num(db, 'period_' + lead.id, 1))) : 1;
    // the commission of the payment that funds this month: payouts of this person's leads within the paid period
    const comm = (await db.prepare(`SELECT COALESCE(SUM(p.amount_usd), 0) AS s FROM payouts p JOIN leads l ON l.id = p.lead_id
      WHERE l.client_id = ? AND p.status != 'cancelled' AND p.amount_usd > 0 AND p.created_at > datetime('now', ?)`).bind(clientId, `-${months * 31} days`).first<{ s: number }>().catch(() => null))?.s ?? 0;
    // eShare < 1 during the first 14 days after the first payment (allowance.ts RAMP_SHARE): the money ceiling follows it.
    e = econMax({ price, months, commission: comm, margin: await num(db, 'fin_target_margin', TARGET_MARGIN) }) * Math.max(0, Math.min(1, eShare));
  }
  const g = Math.max(0, gCents / 100);
  const st = win?.start ?? new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString();
  const en = win?.end ?? new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1)).toISOString();
  await db.prepare(`INSERT INTO allot (client_id, month, g, e, start, end) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (client_id, month) DO UPDATE SET g = excluded.g, e = excluded.e, start = excluded.start, end = excluded.end, upd = datetime('now')`).bind(clientId, m, g, e, st, en).run();
  const spent = (await db.prepare(`SELECT COALESCE(SUM(CASE WHEN status = 'held' THEN est ELSE usd END), 0) AS u FROM ledger WHERE client_id = ? AND COALESCE(per, month) = ? AND payer = 'user' AND status IN ('held', 'charged')`).bind(clientId, m).first<{ u: number }>())?.u ?? 0;
  return { g, e, abs: g, spent, month: month(), per: m };
}

export type Hold = { id: number; est: number };
export type Ask = { client: number; provider: string; op: string; est: number; grp?: string; payer?: 'user' | 'platform'; abs: number; g: number; per?: string };

/**
 * One atomic statement: the reservation is written only if, together with everything already spent and held,
 *  (1) the person stays within their OWN limit for their paid period (nothing borrowed from anyone else),
 *  (2) the whole platform stays within the owner's monthly budget.
 * Platform-paid operations (VAXO's own retries, failures, free features) skip (1) and are bounded by the sum of the limits
 * of the periods running now plus a small reserve. D1 runs one statement at a time, so two parallel requests can never
 * both pass on the same money.
 */
export async function reserve(db: DB, a: Ask): Promise<Hold | null> {
  await ensure(db);
  if (!(a.est >= 0) || !Number.isFinite(a.est)) return null; // unknown cost: never run
  const m = month(), payer = a.payer || 'user', per = a.per || m;
  const pb = await num(db, 'ai_month_budget_usd', 1e9);
  const r = await db.prepare(`WITH me AS (SELECT COALESCE(SUM(CASE WHEN status = 'held' THEN est ELSE usd END), 0) AS u FROM ledger WHERE client_id = ?1 AND COALESCE(per, month) = ?8 AND payer = 'user' AND status IN ('held', 'charged')),
      plat AS (SELECT COALESCE(SUM(CASE WHEN status = 'held' THEN est ELSE usd END), 0) AS u FROM ledger WHERE month = ?2 AND status IN ('held', 'charged')),
      cap AS (SELECT COALESCE(SUM(g), 0) AS c FROM allot WHERE COALESCE(end, '9999') > strftime('%Y-%m-%dT%H:%M:%fZ', 'now') AND (month = ?2 OR month LIKE 'P%')),
      day AS (SELECT COALESCE(SUM(CASE WHEN status = 'held' THEN est ELSE usd END), 0) AS u FROM ledger WHERE at >= date('now') AND status IN ('held', 'charged') AND COALESCE(note, '') != 'free_quota')
    INSERT INTO ledger (month, client_id, provider, op, grp, est, status, payer, per)
    SELECT ?2, ?1, ?3, ?4, ?5, ?6, 'held', ?7, ?8 FROM me, plat, cap, day
    WHERE plat.u + ?6 <= ?10
      AND day.u + ?6 <= ?12
      AND ((?7 = 'platform' AND plat.u + ?6 <= cap.c + ?11)
        OR (?7 != 'platform' AND me.u + ?6 <= ?9))
    RETURNING id`).bind(a.client, m, a.provider, a.op.slice(0, 60), a.grp ?? null, a.est, payer, per, Math.min(a.abs, a.g), pb, await num(db, 'ai_platform_reserve_usd', 5), await dayCap(db)).first<{ id: number }>();
  if (!r) await capCheck(db, a.est).catch(() => false);
  return r ? { id: r.id, est: a.est } : null;
}

// -- Platform day cap (10.12.2026, owner directive) --
/** All paid AI of the whole platform in one UTC day (every provider, every payer, holds included) stays within
 *  ONE cap — Workers AI included (10.12 evening: it is no longer a separate $1 on top). Only Workers AI calls inside
 *  Cloudflare's free daily allocation (ledger note 'free_quota', see meter.ts) are outside it, because they cost nothing.
 *  `ai_day_cap_usd`. Pre-launch default $5. It is checked inside the same atomic INSERT as the personal limits, so parallel
 *  requests and background jobs cannot pass it together. Nothing raises it automatically: only the owner, in HQ. */
export const DAY_CAP_DEFAULT = 5;
export const dayCap = (db: DB) => num(db, 'ai_day_cap_usd', DAY_CAP_DEFAULT);
export async function daySpent(db: DB) {
  await ensure(db);
  return (await db.prepare(`SELECT COALESCE(SUM(CASE WHEN status = 'held' THEN est ELSE usd END), 0) AS u FROM ledger WHERE at >= date('now') AND status IN ('held', 'charged') AND COALESCE(note, '') != 'free_quota'`).first<{ u: number }>())?.u ?? 0;
}
/** True while one more call of `est` USD still fits under today's cap (for paths that are charged after the fact). */
export async function dayRoom(db: DB, est = 0) { return (await daySpent(db)) + est <= (await dayCap(db)); }
/** A platform call outside any client's limits (HQ assistant and checks, monitor probe, voice, live voice, video test):
 *  one atomic reservation under the SAME day cap as everything else. Refused → the call must not run. */
export async function dayHold(db: DB, provider: string, op: string, est: number): Promise<Hold | null> {
  await ensure(db);
  if (!(est >= 0) || !Number.isFinite(est)) return null;
  const r = await db.prepare(`WITH day AS (SELECT COALESCE(SUM(CASE WHEN status = 'held' THEN est ELSE usd END), 0) AS u FROM ledger WHERE at >= date('now') AND status IN ('held', 'charged') AND COALESCE(note, '') != 'free_quota')
    INSERT INTO ledger (month, client_id, provider, op, est, status, payer, per)
    SELECT ?1, 0, ?2, ?3, ?4, 'held', 'platform', ?1 FROM day WHERE day.u + ?4 <= ?5
    RETURNING id`).bind(month(), provider, op.slice(0, 60), est, await dayCap(db)).first<{ id: number }>();
  if (!r) await capCheck(db, est).catch(() => false);
  return r ? { id: r.id, est } : null;
}
/** A refused reservation: if the day cap is the reason, open one HQ problem (the hourly monitor sends it to Telegram). */
export async function capCheck(db: DB, est = 0) {
  const u = await daySpent(db), c = await dayCap(db);
  if (u + est <= c) return false;
  const { raise } = await import('./monitor.js');
  await raise(db, 'ai_day_cap', 'critical', `Дневной потолок ИИ $${c} достигнут ($${u.toFixed(2)} за сегодня, UTC). Платные модели остановлены до 00:00 UTC, клиенты получают ответы бесплатных моделей.`, 'Если это реальные клиенты, а не ошибка: поднять ai_day_cap_usd в Штабе, только по финрасчёту.', 'platform').catch(() => {});
  return true;
}

/** A cost that is already known and was not gated in advance (e.g. a platform voice phrase): written as charged. */
export async function record(db: DB, o: { client?: number; provider: string; op: string; usd: number; payer?: 'user' | 'platform'; per?: string }) {
  await ensure(db);
  if (!(o.usd >= 0) || !Number.isFinite(o.usd)) return;
  const m = month();
  await db.prepare(`INSERT INTO ledger (month, client_id, provider, op, est, usd, status, payer, per) VALUES (?, ?, ?, ?, ?, ?, 'charged', ?, ?)`).bind(m, o.client ?? 0, o.provider, o.op.slice(0, 60), o.usd, o.usd, o.payer ?? 'platform', o.per ?? m).run();
}

/** The exact cost after the call. A cost above the reservation is still written (the truth), and flagged. */
export async function settle(db: DB, h: Hold, usd: number, payer?: 'user' | 'platform') {
  await ensure(db);
  const v = Math.max(0, Number.isFinite(usd) ? usd : h.est);
  await db.prepare(`UPDATE ledger SET usd = ?, status = 'charged', payer = COALESCE(?, payer), note = CASE WHEN ? > est THEN 'over_estimate' ELSE note END WHERE id = ? AND status = 'held'`).bind(v, payer ?? null, v, h.id).run();
}
export async function release(db: DB, h: Hold, note = 'not_run') {
  await ensure(db);
  await db.prepare(`UPDATE ledger SET status = 'released', usd = 0, note = ? WHERE id = ? AND status = 'held'`).bind(note, h.id).run();
}
/** A whole request turned out to be VAXO's failure: its cost moves to the platform, not the person's consumption. */
export async function toPlatform(db: DB, grp: string, note = 'vaxo_error') {
  await ensure(db);
  await db.prepare(`UPDATE ledger SET payer = 'platform', note = ? WHERE grp = ? AND payer = 'user'`).bind(note, grp).run();
}
/** Hourly: holds left by a dead worker count as spent by the platform at their full reservation (we cannot know less). */
export async function sweepHolds(db: DB) {
  await ensure(db);
  await db.prepare(`UPDATE ledger SET status = 'charged', usd = est, payer = 'platform', note = 'lost_hold' WHERE status = 'held' AND at < datetime('now', ?)`).bind(`-${HOLD_MIN} minutes`).run();
  await db.prepare(`DELETE FROM settings WHERE key LIKE 'wsop_%' AND value < datetime('now', '-2 days')`).run().catch(() => {});
}

/** Open personal limits and this month's spending (owner's panel; reserve.ts builds the full report on top). */
export async function poolState(db: DB) {
  await ensure(db);
  const m = month();
  const r = await db.prepare(`WITH spentc AS (SELECT client_id, COALESCE(per, month) AS per, SUM(CASE WHEN status = 'held' THEN est ELSE usd END) AS u FROM ledger WHERE payer = 'user' AND status IN ('held', 'charged') GROUP BY client_id, COALESCE(per, month))
    SELECT COALESCE(SUM(MAX(0, a.g - COALESCE(s.u, 0))), 0) AS open, COALESCE(SUM(a.g), 0) AS g, COALESCE(SUM(a.e), 0) AS e, COUNT(*) AS n FROM allot a LEFT JOIN spentc s ON s.client_id = a.client_id AND s.per = a.month
    WHERE COALESCE(a.end, '9999') > strftime('%Y-%m-%dT%H:%M:%fZ', 'now') AND (a.month = ?1 OR a.month LIKE 'P%')`).bind(m).first<{ open: number; g: number; e: number; n: number }>();
  const t = await db.prepare(`SELECT COALESCE(SUM(CASE WHEN payer = 'user' THEN usd END), 0) AS user, COALESCE(SUM(CASE WHEN payer = 'platform' THEN usd END), 0) AS platform, COALESCE(SUM(CASE WHEN status = 'held' THEN est END), 0) AS held FROM ledger WHERE month = ?`).bind(m).first<{ user: number; platform: number; held: number }>();
  return { month: m, openLimits: r?.open ?? 0, limits: r?.g ?? 0, econ: r?.e ?? 0, subs: r?.n ?? 0, spentUser: t?.user ?? 0, spentPlatform: t?.platform ?? 0, held: t?.held ?? 0 };
}

// ── Cost ceilings before a call ────────────────────────────────────────────────────────────────────────────────────────
/** USD per 1M tokens: input, output, cache read, cache write. Same table as router.ts (checked 26.11). */
export const CLAUDE_PRICE: Record<string, [number, number, number, number]> = {
  'claude-haiku-5-5': [0.1, 0.5, 0.01, 0.125],
  'claude-sonnet-5-5': [2, 10, 0.1, 2.5],
  'claude-opus-5-5': [4, 20, 0.2, 5],
  'claude-sonnet-5': [2, 10, 0.2, 2.5],
  'claude-opus-5': [5, 25, 0.5, 6.25],
};
export const SEARCH_USD = 0.01; // $10 per 1,000 web searches (Anthropic pricing)
/** The most one Claude call can cost: every input token at the cache-write price, every output token used, every search
 *  and every fetched page at its token ceiling. Real cost is always lower; the difference is released. */
export function claudeCeiling(model: string, inputChars: number, maxTokens: number, searches = 0, fetches = 0, fetchTokens = 30000): number {
  const [i, o, , w] = CLAUDE_PRICE[model] ?? CLAUDE_PRICE['claude-opus-5'];
  const inTok = Math.ceil(inputChars / 2) + searches * 12000 + fetches * fetchTokens; // ≥ 1 token per 2 characters, any language
  const k = model === 'claude-haiku-5-5' && inTok > 100_000 ? 5 : 1;
  return (k * (inTok * Math.max(i, w) + maxTokens * o)) / 1e6 + searches * SEARCH_USD;
}
/** Workers AI (Cloudflare price page 18.11): Gemma 4 26B $0.10/$0.30 per 1M; Flux Schnell $0.0000528 per 512² tile + $0.0001056 per step. */
export const fluxUsd = (w = 1024, h = 1024, steps = 4) => Math.ceil(w / 512) * Math.ceil(h / 512) * 0.0000528 + steps * 0.0001056;
