// The money gate (Dmitry 28.11): no paid call runs without an atomic reservation, and no person can ever cost more than the
// absolute limit of their subscription — not with parallel tasks, continuations, retries, the voice, the CRM, the Eye or a
// background agent. Every paid operation (Claude, web search, Gemini, music, video, pictures, Workers AI, browser runs)
// goes through reserve → run → settle (exact cost) or release. Money is kept as REAL dollars, sub-cent amounts included.
//
// Four separate things:
//   G   — the guaranteed volume of the plan (what the person sees: MONTH_CAPS × bonuses), always kept for them;
//   E   — what this subscription can really pay for in AI this month: the money actually received for the month, minus taxes
//         and the card fee, minus the partner commission (a prepaid year spread over its months), minus infrastructure,
//         minus the target margin; never above POOL_SHARE of the money received (the approved 40%);
//   abs — the absolute personal limit = max(G, E). The guarantee is never cut; above it only E, and only from the pool;
//   pool — real free money of all subscriptions this month: Σ (E − max(G, spent)). Unused guaranteed volume of a quiet
//         person stays reserved for them until the month ends, so a late heavy user always finds their guarantee intact.
//         A deficit subscription (E < G, e.g. a first month through a partner) lowers the pool. Extra volume is given only
//         while the pool stays ≥ 0; it is never promised in advance.
//   platform — all spending this month ≤ Σ max(G, E) and ≤ the owner's setting `ai_month_budget_usd` if set.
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
async function ensure(db: DB) {
  if (ready.has(db as object)) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL DEFAULT (datetime('now')), month TEXT NOT NULL,
    client_id INTEGER NOT NULL, provider TEXT NOT NULL, op TEXT NOT NULL, grp TEXT, est REAL NOT NULL, usd REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'held', payer TEXT NOT NULL DEFAULT 'user', note TEXT)`).run();
  await db.prepare('CREATE INDEX IF NOT EXISTS ledger_cm ON ledger (client_id, month)').run();
  await db.prepare('CREATE INDEX IF NOT EXISTS ledger_ms ON ledger (month, status)').run();
  await db.prepare('CREATE INDEX IF NOT EXISTS ledger_grp ON ledger (grp)').run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS allot (client_id INTEGER NOT NULL, month TEXT NOT NULL, g REAL NOT NULL, e REAL NOT NULL,
    upd TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (client_id, month))`).run();
  // f = forecast obligation of this subscription for the month (≥ what it already spent, ≤ its guarantee). Used only to
  // find truly free capacity for the pool boost; the guarantee itself is never reduced.
  await db.prepare('ALTER TABLE allot ADD COLUMN f REAL').run().catch(() => {});
  ready.add(db as object);
}

const num = async (db: DB, key: string, d: number) => {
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

export type Allot = { g: number; e: number; abs: number; spent: number; month: string };

/** Refreshes G and E of this person for the month and returns them with what is already spent or held. */
export async function allotFor(db: DB, clientId: number, plan: string, gCents: number, eShare = 1): Promise<Allot> {
  await ensure(db);
  const m = month();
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
  await db.prepare(`INSERT INTO allot (client_id, month, g, e) VALUES (?, ?, ?, ?) ON CONFLICT (client_id, month) DO UPDATE SET g = excluded.g, e = excluded.e, upd = datetime('now')`).bind(clientId, m, g, e).run();
  const spent = (await db.prepare(`SELECT COALESCE(SUM(CASE WHEN status = 'held' THEN est ELSE usd END), 0) AS u FROM ledger WHERE client_id = ? AND month = ? AND payer = 'user' AND status IN ('held', 'charged')`).bind(clientId, m).first<{ u: number }>())?.u ?? 0;
  return { g, e, abs: Math.max(g, e), spent, month: m };
}

export type Hold = { id: number; est: number };
export type Ask = { client: number; provider: string; op: string; est: number; grp?: string; payer?: 'user' | 'platform'; abs: number; g: number };

/**
 * One atomic statement: the reservation is written only if, together with everything already spent and held,
 *  (1) the person stays within their absolute limit,
 *  (2) anything above their guarantee fits in the real free pool (which stays ≥ 0),
 *  (3) the whole platform stays within its budget.
 * Platform-paid operations (VAXO's own retries and failures) skip (1) and (2) but never the platform budget.
 * D1 runs one statement at a time, so two parallel requests can never both pass on the same money.
 */
/** Pool boost (Mode B, owner brief 30.11.2026): an active person who used up their own limit may get extra volume from
 *  capacity that is really free across all subscriptions this month: Σ (E − max(forecast obligation, spent)). Off until the
 *  owner turns it on (`pool_boost` = '1'), because it lets one person go above 40% of their own payment while the platform
 *  stays within 40% of all payments. Per person at most `pool_boost_share` (default 0.5) of their guarantee. */
export const BOOST_SHARE = 0.5;
export async function reserve(db: DB, a: Ask): Promise<Hold | null> {
  await ensure(db);
  if (!(a.est >= 0) || !Number.isFinite(a.est)) return null; // unknown cost: never run
  const m = month(), payer = a.payer || 'user';
  const pb = await num(db, 'ai_month_budget_usd', 1e9);
  const boostOn = (await num(db, 'pool_boost', 0)) === 1 ? 1 : 0;
  const boostAbs = a.abs + (boostOn ? a.g * (await num(db, 'pool_boost_share', BOOST_SHARE)) : 0);
  // One atomic statement. A person's own guarantee always runs (it may pass the platform cap, never the owner's budget);
  // above it — only from the free pool; above their own limit — only from the forecast-free pool (boost).
  const r = await db.prepare(`WITH me AS (SELECT COALESCE(SUM(CASE WHEN status = 'held' THEN est ELSE usd END), 0) AS u FROM ledger WHERE client_id = ?1 AND month = ?2 AND payer = 'user' AND status IN ('held', 'charged')),
      spentc AS (SELECT client_id, SUM(CASE WHEN status = 'held' THEN est ELSE usd END) AS u FROM ledger WHERE month = ?2 AND status IN ('held', 'charged') GROUP BY client_id),
      pool AS (SELECT COALESCE(SUM(a.e - MAX(a.g, COALESCE(s.u, 0))), 0) AS f FROM allot a LEFT JOIN spentc s ON s.client_id = a.client_id WHERE a.month = ?2),
      bpool AS (SELECT COALESCE(SUM(a.e - MAX(COALESCE(a.f, a.g), COALESCE(s.u, 0))), 0) AS f FROM allot a LEFT JOIN spentc s ON s.client_id = a.client_id WHERE a.month = ?2),
      plat AS (SELECT COALESCE(SUM(CASE WHEN status = 'held' THEN est ELSE usd END), 0) AS u FROM ledger WHERE month = ?2 AND status IN ('held', 'charged')),
      cap AS (SELECT COALESCE(SUM(MAX(g, e)), 0) AS c FROM allot WHERE month = ?2)
    INSERT INTO ledger (month, client_id, provider, op, grp, est, status, payer)
    SELECT ?2, ?1, ?3, ?4, ?5, ?6, 'held', ?7 FROM me, pool, bpool, plat, cap
    WHERE plat.u + ?6 <= ?10
      AND ((?7 = 'platform' AND plat.u + ?6 <= cap.c + ?11)
        OR (?7 != 'platform' AND (
              me.u + ?6 <= ?9
           OR (me.u + ?6 <= ?8 AND pool.f - MAX(0, me.u + ?6 - MAX(?9, me.u)) >= 0 AND plat.u + ?6 <= cap.c)
           OR (?12 = 1 AND me.u + ?6 <= ?13 AND bpool.f - ?6 >= 0 AND plat.u + ?6 <= cap.c))))
    RETURNING id`).bind(a.client, m, a.provider, a.op.slice(0, 60), a.grp ?? null, a.est, payer, a.abs, a.g, pb, await num(db, 'ai_platform_reserve_usd', 5), boostOn, boostAbs).first<{ id: number }>();
  return r ? { id: r.id, est: a.est } : null;
}

/** Daily (cron): forecast obligation of every subscription this month. In the first half of the month nothing is freed
 *  (f = guarantee). From mid-month f = max(spent, min(guarantee, spent ÷ share of month passed × 1.5)). */
export async function refreshForecasts(db: DB, now = new Date()) {
  await ensure(db);
  const m = month(now);
  const days = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const frac = (now.getUTCDate() - 1 + now.getUTCHours() / 24) / days;
  const rows = (await db.prepare(`SELECT a.client_id, a.g, COALESCE((SELECT SUM(CASE WHEN l.status = 'held' THEN l.est ELSE l.usd END) FROM ledger l WHERE l.client_id = a.client_id AND l.month = a.month AND l.status IN ('held', 'charged')), 0) AS u FROM allot a WHERE a.month = ?`).bind(m).all<{ client_id: number; g: number; u: number }>()).results || [];
  for (const r of rows) {
    const f = frac < 0.5 ? r.g : Math.max(r.u, Math.min(r.g, (r.u / Math.max(frac, 0.01)) * 1.5));
    await db.prepare('UPDATE allot SET f = ? WHERE client_id = ? AND month = ?').bind(Math.round(f * 1e4) / 1e4, r.client_id, m).run();
  }
  return { month: m, frac: Math.round(frac * 100) / 100, rows: rows.length };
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

/** Real free pool now (for the person's «extra volume available» line and the owner's panel). */
export async function poolState(db: DB) {
  await ensure(db);
  const m = month();
  const r = await db.prepare(`WITH spentc AS (SELECT client_id, SUM(CASE WHEN status = 'held' THEN est ELSE usd END) AS u FROM ledger WHERE month = ?1 AND status IN ('held', 'charged') GROUP BY client_id)
    SELECT COALESCE(SUM(a.e - MAX(a.g, COALESCE(s.u, 0))), 0) AS free, COALESCE(SUM(a.g), 0) AS g, COALESCE(SUM(a.e), 0) AS e, COUNT(*) AS n FROM allot a LEFT JOIN spentc s ON s.client_id = a.client_id WHERE a.month = ?1`).bind(m).first<{ free: number; g: number; e: number; n: number }>();
  const t = await db.prepare(`SELECT COALESCE(SUM(CASE WHEN payer = 'user' THEN usd END), 0) AS user, COALESCE(SUM(CASE WHEN payer = 'platform' THEN usd END), 0) AS platform, COALESCE(SUM(CASE WHEN status = 'held' THEN est END), 0) AS held FROM ledger WHERE month = ?`).bind(m).first<{ user: number; platform: number; held: number }>();
  return { month: m, free: Math.max(0, r?.free ?? 0), rawFree: r?.free ?? 0, guaranteed: r?.g ?? 0, econ: r?.e ?? 0, subs: r?.n ?? 0, spentUser: t?.user ?? 0, spentPlatform: t?.platform ?? 0, held: t?.held ?? 0 };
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

/** Pool forecast for the owner (brief 30.11, 2.3) — advisory, it never changes a limit. Per subscription this month:
 *  spent so far, a linear forecast to the month end (never above its own ceiling abs = max(G, E) ≤ 40%), and what stays
 *  safely free across the platform: Σ E − Σ max(guarantee still owed, forecast × safety). A quiet person's unused
 *  guarantee stays counted as owed until the month ends, so nothing is promised twice. */
export function forecastPool(rows: { g: number; e: number; spent: number }[], dayFrac: number, safety = 1.2) {
  const f = Math.min(1, Math.max(0.03, dayFrac));
  let money = 0, owed = 0, forecast = 0, spent = 0;
  for (const r of rows) {
    const abs = Math.max(r.g, r.e);
    const fc = Math.min(abs, (r.spent / f) * safety);
    money += r.e; spent += r.spent; forecast += fc;
    owed += Math.max(r.g, fc, r.spent);
  }
  const r2 = (x: number) => Math.round(x * 100) / 100;
  return { subscriptions: rows.length, aiMoney: r2(money), spent: r2(spent), forecast: r2(forecast), owed: r2(owed), safeFree: r2(Math.max(0, money - owed)) };
}
export async function poolForecast(db: DB) {
  await ensure(db);
  const m = month(), now = new Date();
  const days = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const frac = (now.getUTCDate() - 1 + now.getUTCHours() / 24) / days;
  const rows = (await db.prepare(`SELECT a.g, a.e, COALESCE((SELECT SUM(CASE WHEN l.status = 'held' THEN l.est ELSE l.usd END) FROM ledger l WHERE l.client_id = a.client_id AND l.month = a.month AND l.payer = 'user' AND l.status IN ('held', 'charged')), 0) AS spent FROM allot a WHERE a.month = ?`).bind(m).all<{ g: number; e: number; spent: number }>()).results || [];
  return { month: m, dayFrac: Math.round(frac * 100) / 100, ...forecastPool(rows, frac) };
}
