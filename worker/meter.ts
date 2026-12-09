// 10.12.2026: every Workers AI call (free-tier chat models, speech recognition, site pictures) goes through one meter.
// Before the call: Workers AI's own day limit (waiRoom) — over it, the call is refused and the caller's own fallback runs.
// After the call: an estimated cost at Cloudflare list price goes to the ledger (provider workers_ai, payer platform).
// The estimate ignores the free daily allocation on purpose (conservative), so ledger ≥ the real Cloudflare bill.
// Paths that already reserve a Workers AI cost themselves (workspace pictures) are counted twice — a few tenths of a cent,
// on the safe side. Wrapped once per isolate (symbol guard).
import type { AiBinding } from './chat.js';
import type { DB } from './partner.js';
import { fluxUsd, record } from './gate.js';

/** Workers AI is the fallback when paid models hit the platform day cap, so it has its own small day limit
 *  (`ai_day_cap_wai_usd`, default $1 ≈ thousands of free-model answers) instead of stopping together with Claude.
 *  Its spending is still part of the platform day total that the paid models are checked against. */
export const WAI_DAY_DEFAULT = 1;
export async function waiRoom(db: DB): Promise<boolean> {
  const cap = Number((await db.prepare(`SELECT value FROM settings WHERE key = 'ai_day_cap_wai_usd'`).first<{ value: string }>().catch(() => null))?.value);
  const lim = cap > 0 ? cap : WAI_DAY_DEFAULT;
  const u = (await db.prepare(`SELECT COALESCE(SUM(usd), 0) AS u FROM ledger WHERE provider = 'workers_ai' AND at >= date('now') AND status = 'charged'`).first<{ u: number }>().catch(() => null))?.u ?? 0;
  return u <= lim;
}

const WRAPPED = Symbol.for('vaxo.meteredAI');
/** USD per 1M tokens (in, out). Cloudflare Workers AI price page, 18.11.2026; unknown text models use the dearest row. */
const TEXT: Record<string, [number, number]> = {
  '@cf/google/gemma-4-26b-a4b-it': [0.1, 0.3],
};
const TEXT_DEFAULT: [number, number] = [0.3, 2.25];
const WHISPER_PER_MIN = 0.0005;

const chars = (v: unknown): number => (typeof v === 'string' ? v.length : Array.isArray(v) ? v.reduce((s: number, x) => s + chars(x), 0) : v && typeof v === 'object' ? Object.values(v).reduce((s: number, x) => s + chars(x), 0) : 0);

/** Estimated list price of one call, from the input and the answer. */
export function estimateUsd(model: string, input: Record<string, unknown>, out: unknown): number {
  if (/whisper/.test(model)) {
    const a = input.audio;
    const bytes = typeof a === 'string' ? (a.length * 3) / 4 : Array.isArray(a) ? a.length : 0;
    return Math.max(1, bytes / 4000) / 60 * WHISPER_PER_MIN; // ≈32 kbit/s speech
  }
  if (/flux|stable-diffusion|image/i.test(model)) return fluxUsd(Number(input.width) || 1024, Number(input.height) || 1024, Number(input.steps) || 4);
  const [i, o] = TEXT[model] ?? TEXT_DEFAULT;
  const inTok = Math.ceil(chars(input.messages ?? input.prompt ?? input) / 3);
  const outTok = Math.ceil(chars(out) / 3) || Number(input.max_tokens) || 256;
  return (inTok * i + outTok * o) / 1e6;
}

export function meteredAI(ai: AiBinding | undefined, db: DB | undefined): AiBinding | undefined {
  if (!ai || !db || (ai as unknown as Record<symbol, boolean>)[WRAPPED]) return ai;
  const m: AiBinding = {
    async run(model, input) {
      if (!(await waiRoom(db).catch(() => true))) {
        const { raise } = await import('./monitor.js');
        await raise(db, 'ai_day_cap_wai', 'critical', 'Дневной лимит бесплатных моделей Workers AI исчерпан: чат и диктовка на запасных моделях остановлены до 00:00 UTC.', 'Проверить, нет ли наплыва ботов; лимит ai_day_cap_wai_usd меняет только владелец.', 'workers_ai').catch(() => {});
        throw Object.assign(new Error('day_cap'), { code: 'day_cap' });
      }
      const out = await ai.run(model, input);
      const usd = estimateUsd(model, input, out);
      if (usd > 0) await record(db, { provider: 'workers_ai', op: model.replace('@cf/', '').slice(0, 50), usd, payer: 'platform' }).catch(() => {});
      return out;
    },
  };
  if (ai.toMarkdown) m.toMarkdown = ai.toMarkdown.bind(ai);
  (m as unknown as Record<symbol, boolean>)[WRAPPED] = true;
  return m;
}
