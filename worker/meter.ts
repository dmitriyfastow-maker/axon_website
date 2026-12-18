// 10.12.2026: every Workers AI call (free-tier chat models, speech recognition, site pictures) goes through one meter.
// Before the call: an atomic reservation inside the ONE platform day cap (waiReserve); refused → the caller's honest
// «unavailable» path runs. After the call: the reservation is settled at the estimated Cloudflare list price.
// Calls inside the free daily allocation are marked 'free_quota' and do not use the paid cap.
// Paths that already reserve a Workers AI cost themselves (workspace pictures) are counted twice — a few tenths of a cent,
// on the safe side. Wrapped once per isolate (symbol guard).
import type { AiBinding } from './chat.js';
import type { DB } from './partner.js';
import { dayCap, ensure, fluxUsd, month, num, settle, release, type Hold } from './gate.js';

/** 10.12 evening (owner rule): ONE platform day cap for all paid AI. Workers AI is not a separate budget on top of it.
 *  - Inside Cloudflare's free daily allocation (10,000 neurons ≈ $0.11 at list price) a call costs nothing: it is written
 *    with note 'free_quota' and does not use the paid cap, so the free fallback chat keeps answering after the paid cap.
 *  - Above the free allocation the call is billable: it must fit under the platform day cap `ai_day_cap_usd` together
 *    with Anthropic, Gemini and everything else, and under the Workers AI share `ai_day_cap_wai_usd` (default $1, a limit
 *    INSIDE the $5, not added to it).
 *  The reservation is one atomic INSERT (as gate.reserve), so parallel calls cannot pass on the same money. */
export const WAI_DAY_DEFAULT = 1;
/** Real Cloudflare reading (ai_recon, written by the Mac reconciliation and the server monitor): once today's neurons reach
 *  90% of the free 10,000, nothing more is treated as free today — every Workers AI call then goes under the paid cap.
 *  Our own estimate is the first guard (it runs out well before the real quota); this is the second, from Cloudflare. */
export const WAI_FREE_NEURONS_STOP = 9000;
async function freeLeft(db: DB): Promise<number> {
  const free = await num(db, 'ai_wai_free_usd', WAI_FREE_USD);
  const real = (await db.prepare(`SELECT MAX(value) AS n FROM ai_recon WHERE provider = 'workers_ai' AND metric = 'neurons' AND day = date('now')`).first<{ n: number | null }>().catch(() => null))?.n ?? 0;
  return real >= WAI_FREE_NEURONS_STOP ? 0 : free;
}
export const WAI_FREE_USD = 0.11;
export async function waiReserve(db: DB, est: number, op: string): Promise<Hold | null> {
  await ensure(db);
  if (!(est >= 0) || !Number.isFinite(est)) return null;
  const share = await num(db, 'ai_day_cap_wai_usd', WAI_DAY_DEFAULT), cap = await dayCap(db), free = await freeLeft(db);
  const r = await db.prepare(`WITH w AS (SELECT COALESCE(SUM(CASE WHEN status = 'held' THEN est ELSE usd END), 0) AS u FROM ledger WHERE provider = 'workers_ai' AND at >= date('now') AND status IN ('held', 'charged')),
      day AS (SELECT COALESCE(SUM(CASE WHEN status = 'held' THEN est ELSE usd END), 0) AS u FROM ledger WHERE at >= date('now') AND status IN ('held', 'charged') AND COALESCE(note, '') != 'free_quota')
    INSERT INTO ledger (month, client_id, provider, op, est, status, payer, per, note)
    SELECT ?1, 0, 'workers_ai', ?2, ?3, 'held', 'platform', ?1, CASE WHEN w.u + ?3 <= ?6 THEN 'free_quota' ELSE NULL END FROM w, day
    WHERE w.u + ?3 <= ?6 OR (day.u + ?3 <= ?5 AND w.u + ?3 <= ?4)
    RETURNING id`).bind(month(), op.slice(0, 50), est, share, cap, free).first<{ id: number }>();
  return r ? { id: r.id, est } : null;
}
/** True while a small Workers AI call would still be accepted (monitor uses it to close the alarm). */
export async function waiRoom(db: DB, est = 0.0005): Promise<boolean> {
  await ensure(db);
  const share = await num(db, 'ai_day_cap_wai_usd', WAI_DAY_DEFAULT), cap = await dayCap(db), free = await freeLeft(db);
  const r = await db.prepare(`SELECT
      (SELECT COALESCE(SUM(CASE WHEN status = 'held' THEN est ELSE usd END), 0) FROM ledger WHERE provider = 'workers_ai' AND at >= date('now') AND status IN ('held', 'charged')) AS w,
      (SELECT COALESCE(SUM(CASE WHEN status = 'held' THEN est ELSE usd END), 0) FROM ledger WHERE at >= date('now') AND status IN ('held', 'charged') AND COALESCE(note, '') != 'free_quota') AS d`).first<{ w: number; d: number }>();
  const w = r?.w ?? 0, d = r?.d ?? 0;
  return w + est <= free || (d + est <= cap && w + est <= share);
}

/** 18.12: Cloudflare itself refused: the account's free 10,000 neurons of the day are gone (error 4006). Our own estimate
 *  had not noticed, the chat went silent for every free visitor and nobody was told. Resets at 00:00 UTC. */
export const freeOut = (e: unknown) => /\b4006\b|daily free allocation/i.test(String((e as Error)?.message ?? e));
export const nextUtcDay = (now = Date.now()) => new Date((Math.floor(now / 864e5) + 1) * 864e5).toISOString();

const WRAPPED = Symbol.for('vaxo.meteredAI');
/** USD per 1M tokens (in, out). Cloudflare Workers AI price page, 18.11.2026; unknown text models use the dearest row. */
const TEXT: Record<string, [number, number]> = {
  '@cf/google/gemma-4-26b-a4b-it': [0.1, 0.3],
};
const TEXT_DEFAULT: [number, number] = [0.3, 2.25];
const WHISPER_PER_MIN = 0.0005;

const chars = (v: unknown): number => (typeof v === 'string' ? v.length : Array.isArray(v) ? v.reduce((s: number, x) => s + chars(x), 0) : v && typeof v === 'object' ? Object.values(v).reduce((s: number, x) => s + chars(x), 0) : 0);

/** Estimated list price of one call, from the input and the answer. */
export function estimateUsd(model: string, input: Record<string, unknown>, out: unknown, ceiling = false): number {
  if (/whisper/.test(model)) {
    const a = input.audio;
    const bytes = typeof a === 'string' ? (a.length * 3) / 4 : Array.isArray(a) ? a.length : 0;
    return Math.max(1, bytes / 4000) / 60 * WHISPER_PER_MIN; // ≈32 kbit/s speech
  }
  if (/flux|stable-diffusion|image/i.test(model)) return fluxUsd(Number(input.width) || 1024, Number(input.height) || 1024, Number(input.steps) || 4);
  const [i, o] = TEXT[model] ?? TEXT_DEFAULT;
  const inTok = Math.ceil(chars(input.messages ?? input.prompt ?? input) / 3);
  const outTok = ceiling ? Number(input.max_tokens) || 1024 : Math.ceil(chars(out) / 3) || Number(input.max_tokens) || 256;
  return (inTok * i + outTok * o) / 1e6;
}

export function meteredAI(ai: AiBinding | undefined, db: DB | undefined): AiBinding | undefined {
  if (!ai || !db || (ai as unknown as Record<symbol, boolean>)[WRAPPED]) return ai;
  const m: AiBinding = {
    async run(model, input) {
      // Reserve before the call, from the input and the requested answer size (max_tokens or 1,024 tokens).
      const pre = estimateUsd(model, input, null, true);
      const h = await waiReserve(db, pre, model.replace('@cf/', '')).catch(() => null);
      if (!h) {
        const { raise } = await import('./monitor.js');
        await raise(db, 'ai_day_cap_wai', 'critical', 'Дневной лимит ИИ исчерпан и для запасных моделей Workers AI (бесплатная квота Cloudflare прошла, общий потолок $5 занят): чат и диктовка отвечают «сервис временно недоступен» до 00:00 UTC.', 'Проверить, нет ли наплыва ботов; общий потолок ai_day_cap_usd меняет только владелец.', 'workers_ai').catch(() => {});
        throw Object.assign(new Error('day_cap'), { code: 'day_cap' });
      }
      let out: unknown;
      try { out = await ai.run(model, input); }
      catch (e) {
        await release(db, h, 'wai_error').catch(() => {});
        if (freeOut(e)) {
          const day = new Date().toISOString().slice(0, 10);
          await db.prepare(`INSERT INTO settings (key, value) VALUES ('wai_out_day', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`).bind(day).run().catch(() => {});
          const { raise } = await import('./monitor.js');
          await raise(db, 'wai_free_out', 'critical', 'Бесплатный дневной запас ИИ в Cloudflare (10 000 нейронов) закончился: бесплатный чат Vax не отвечает до 00:00 UTC. Людям показано время, когда он вернётся.', 'Cloudflare → Workers Paid ($5 в месяц) снимает остановку: сверх запаса $0,011 за 1 000 нейронов.', 'workers_ai').catch(() => {});
        }
        throw e;
      }
      await settle(db, h, estimateUsd(model, input, out)).catch(() => {});
      return out as never;
    },
  };
  if (ai.toMarkdown) m.toMarkdown = ai.toMarkdown.bind(ai);
  (m as unknown as Record<symbol, boolean>)[WRAPPED] = true;
  return m;
}
