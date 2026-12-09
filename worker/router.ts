// Smart router (Decisions 39, 40): who gets which model, and where the money for it comes from.
// Guests stay on free Workers AI; signed-in free accounts get Claude Haiku under hard caps; paying clients get the strong
// model for hard messages from a shared pool (POOL_SHARE of every plan price). Details in Decision 50.
// Without ANTHROPIC_API_KEY nothing here runs, so turning it on is one secret, and turning it off is deleting that secret.
import { toMarkers, toolResult, TOOLS_NOTE, vaxTools, type ToolUse } from './vaxtools.js';
import Anthropic from '@anthropic-ai/sdk';
import type { DB } from './partner.js';
import { allotFor, claudeCeiling, release, reserve, settle, SEARCH_USD, type Hold } from './gate.js';

type Tier = { model: string; effort: 'medium' | 'high'; price: number };

// Decision 50 (10.11.2026): everyone signed in gets Claude, guests get the free Workers AI models. The router picks the
// model per message: an easy message goes to Claude Haiku 5.5 (about $0.001 a message), a hard one to the plan's strong
// model. Free accounts get Haiku only, under a monthly cap per account AND per network (so many accounts from one place
// share one cap) and a cap for all free users together; past any cap the reply comes from the free models.
const HAIKU = 'claude-haiku-5-5';
export const TIERS: Record<string, Tier> = {
  lite: { model: 'claude-sonnet-5-5', effort: 'medium', price: 8 },
  personal: { model: 'claude-sonnet-5-5', effort: 'medium', price: 19 },
  care: { model: 'claude-sonnet-5-5', effort: 'medium', price: 39 },
  growth: { model: 'claude-sonnet-5-5', effort: 'high', price: 129 },
  pro: { model: 'claude-opus-5-5', effort: 'high', price: 299 },
};
export const EASY: Tier = { model: HAIKU, effort: 'medium', price: 0 };
// The worst month of a plan is the first paid one through a partner: 50% partner, about 2% acquiring, 5% tax, 43% left.
// 40% goes to the pool, 3% stays for servers, so that month closes at about zero.
export const POOL_SHARE = 0.4;
/** Free plan: what one account, one network and all free users together may cost a month, in USD. */
// 16.11 (Dmitry): no spending before revenue — free accounts stay on the free models; Claude only for paying clients.
export const FREE_CAP = { user: 0, ip: 0, all: 0 };

// USD per 1M tokens: input, output, cache read, cache write (5 minutes). Checked against the Anthropic price list 26.11.2026:
// Sonnet 5.5 cache reads are $0.10 (0.05x), Opus 5.5 $0.20; Haiku 5.5 costs 5x more when the prompt is over 100K tokens.
const PRICE: Record<string, [number, number, number, number]> = {
  'claude-haiku-5-5': [0.1, 0.5, 0.01, 0.125],
  'claude-sonnet-5-5': [2, 10, 0.1, 2.5],
  'claude-opus-5-5': [4, 20, 0.2, 5],
  'claude-sonnet-5': [2, 10, 0.2, 2.5],
  'claude-opus-5': [5, 25, 0.5, 6.25],
};
const HAIKU_LONG = 100_000; // prompt tokens; above this Haiku 5.5 is $0.50 / $2.50
const UNKNOWN = PRICE['claude-opus-5']; // an unlisted model is never counted as free

export type Usage = { input_tokens?: number | null; output_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };

export function costUsd(model: string, u: Usage): number {
  const inp = u.input_tokens ?? 0, out = u.output_tokens ?? 0, rd = u.cache_read_input_tokens ?? 0, wr = u.cache_creation_input_tokens ?? 0;
  const [i, o, r, w] = PRICE[model] ?? UNKNOWN;
  const k = model === HAIKU && inp + rd + wr > HAIKU_LONG ? 5 : 1;
  return (k * (inp * i + out * o + rd * r + wr * w)) / 1e6;
}

/** What the paying clients of this month put into the pool, in USD. */
export const monthPool = (plans: string[]) => plans.reduce((sum, p) => sum + (TIERS[p]?.price ?? 0) * POOL_SHARE, 0);

const HARD = /сайт|лендинг|сторінк|страниц|стратег|финмодел|фінмодел|бизнес-?план|бізнес-?план|договор|контракт|юрид|анализ|аналіз|разбер|розбер|код|програм|приложени|застосун|маркетинг|реклам|ролик|сценари|сценарі|воронк|презентац|исследован|дослідж|website|landing|strategy|financial|business plan|contract|legal|analy[sz]|code|app\b|marketing|campaign|script|funnel|research|presentation/i;
/** A hard message gets the strong model: a deep answer, a long or file-backed message, or real work words. */
export function isHard(text: string, deep = false, files = false): boolean {
  return deep || files || text.length > 400 || HARD.test(text);
}

export type Spend = { lead: number; all: number; pool: number; user?: number; ip?: number; free?: number; cap?: number };
/** The models a paid client may pick by hand. New versions go on top; older ones move to "Other models" in the cabinet. */
export const CATALOG: Record<string, Tier> = {
  'opus-5-5': { model: 'claude-opus-5-5', effort: 'high', price: 0 },
  'sonnet-5-5': { model: 'claude-sonnet-5-5', effort: 'high', price: 0 },
  'haiku-5-5': EASY,
  'opus-5': { model: 'claude-opus-5', effort: 'high', price: 0 },
  'sonnet-5': { model: 'claude-sonnet-5', effort: 'high', price: 0 },
};
const LEGACY: Record<string, string> = { fast: 'haiku-5-5', strong: 'sonnet-5-5', max: 'opus-5-5' };
const MID = /напиш|текст|пост|письм|лист|план|перевед|переклад|резюме|объясн|поясн|сравн|порівн|посчитай|порахуй|идеи|ідеї|write|draft|post|letter|email|plan|translate|explain|compare|calculate|ideas|summar/i;
/** 0 = easy (a short question), 1 = ordinary work (a text, a plan), 2 = hard (a site, a strategy, a contract, ads, files). */
export function taskLevel(text: string, deep = false, files = false): 0 | 1 | 2 {
  if (isHard(text, deep, files)) return 2;
  return text.length > 140 || MID.test(text) ? 1 : 0;
}
/** Auto on every paid plan: easy → Haiku 5.5, ordinary work → Sonnet 5.5, hard → Opus 5.5 (the plans differ by volume,
 *  not by quality). A paid client may pick a model by hand; a pricier one simply uses the monthly budget faster. */
export function pickModel(plan: string, trial: boolean, level: number, choice: string, s: Spend, hasKey: boolean): Tier | null {
  const base = pickTier(plan, trial, level > 0, s, hasKey);
  if (!base || !TIERS[plan] || trial) return base; // free: Haiku or the free models, no choice
  if (base === EASY && level > 0) return EASY; // the month's pool is used up: keep answering on the fast model
  const picked = CATALOG[LEGACY[choice] || choice];
  if (picked) return picked;
  return level >= 2 ? CATALOG['opus-5-5'] : level === 1 ? CATALOG['sonnet-5-5'] : EASY;
}
/** The whole decision, with no I/O: null means free Workers AI. */
export function pickTier(plan: string, trial: boolean, hard: boolean, s: Spend, hasKey: boolean): Tier | null {
  if (!hasKey) return null;
  const t = TIERS[plan];
  if (!t || trial) {
    // Free (or trial): Haiku while the account, its network and all free users are under their monthly caps.
    if ((s.user ?? 0) >= FREE_CAP.user || (s.ip ?? 0) >= FREE_CAP.ip || (s.free ?? 0) >= FREE_CAP.all) return null;
    return EASY;
  }
  // 28.11 (Dmitry): money is no longer decided here. The old safety net «max(50% of the price, cap)» allowed spending past
  // the person's budget and is gone; so is the pool's quiet switch to Haiku. Every paid call now passes the money gate
  // (gate.ts): an atomic reservation inside the person's absolute limit, the real free pool and the platform budget.
  // The router only picks the model for the task — quality is never lowered to save money.
  return hard ? t : EASY;
}

let apiKey = '';
let testKey = '';
let testClients = new Set<number>();
/** key = production key; test = the «vaxo-test» workspace key, used only for the owner's internal test accounts. */
export function configureRouter(key?: string, test?: { key?: string | null; clients?: number[] }) {
  apiKey = key?.trim() || '';
  if (test) { testKey = test.key?.trim() || ''; testClients = new Set(test.clients || []); }
}
export const keyFor = (clientId?: number) => (testKey && clientId && testClients.has(clientId) ? testKey : apiKey);

const month = () => new Date().toISOString().slice(0, 7);
const ipLedger = (ipKey: string) => `freeip_${ipKey}_${month()}`;

/** The ledger row a reply is charged to: the lead for paying clients, minus the client id for free accounts. */
export type Route = { tier: Tier; ledger: number; ipKey?: string; gate?: Gate; gateFail?: boolean };
/** Who pays for this call and within which limits (gate.ts). Without it no paid call runs. */
export type Gate = { client: number; abs: number; g: number; grp: string; payer?: 'user' | 'platform'; per?: string };

export async function routeFor(db: DB, o: { leadId: number | null; clientId: number; plan: string; trial: boolean; hard?: boolean; level?: number; ipKey?: string; choice?: string }): Promise<Route | null> {
  if (!apiKey) return null;
  const m = month();
  const paid = !!TIERS[o.plan] && !o.trial && !!o.leadId;
  const ledger = paid ? (o.leadId as number) : -o.clientId;
  const one = async (id: number) => (await db.prepare('SELECT usd FROM api_usage WHERE lead_id = ? AND month = ?').bind(id, m).first<{ usd: number }>().catch(() => null))?.usd ?? 0;
  const all = await db.prepare('SELECT COALESCE(SUM(usd), 0) AS usd, COALESCE(SUM(CASE WHEN lead_id < 0 THEN usd ELSE 0 END), 0) AS free FROM api_usage WHERE month = ?').bind(m).first<{ usd: number; free: number }>().catch(() => null);
  if (!all) return null; // the table is missing: spend nothing we cannot count
  let s: Spend;
  let gate: Gate | undefined;
  if (paid) {
    const paying = (await db.prepare(`SELECT l.plan FROM leads l WHERE l.plan IN ('lite', 'personal', 'care', 'growth', 'pro') AND EXISTS (SELECT 1 FROM invoices i WHERE i.lead_id = l.id AND i.status = 'paid' AND i.at > datetime('now', '-35 days'))`).all<{ plan: string }>().catch(() => ({ results: [] as { plan: string }[] }))).results;
    const { wsLimits } = await import('./allowance.js');
    // the project room has no account id: its owner is the lead's client, or the lead itself
    const cid = o.clientId || (await db.prepare('SELECT client_id FROM leads WHERE id = ?').bind(o.leadId).first<{ client_id: number | null }>().catch(() => null))?.client_id || -(o.leadId as number);
    const lim = cid > 0 ? await wsLimits(db, cid, o.plan).catch(() => null) : null;
    const { MONTH_CAPS } = await import('./allowance.js');
    const al = await allotFor(db, cid, o.plan, lim?.cap ?? MONTH_CAPS[o.plan] ?? 0, lim?.ramp?.share ?? 1, lim?.window);
    gate = { client: cid, abs: al.abs, g: al.g, grp: crypto.randomUUID(), per: al.per };
    s = { lead: al.spent, all: all.usd - all.free, pool: monthPool(paying.map((r) => r.plan)), cap: al.abs };
  } else {
    const ip = o.ipKey ? Number((await db.prepare('SELECT value FROM settings WHERE key = ?').bind(ipLedger(o.ipKey)).first<{ value: string }>().catch(() => null))?.value || 0) : 0;
    s = { lead: 0, all: 0, pool: 0, user: await one(ledger), ip, free: all.free };
  }
  const tier = pickModel(o.plan, o.trial || !paid, o.level ?? (o.hard ? 2 : 0), o.choice || 'auto', s, true);
  return tier ? { tier, ledger, ipKey: paid ? undefined : o.ipKey, gate } : null;
}

/** One reply from Claude, or null, and then the caller uses the free models. */
export async function claudeReply(db: DB, route: Route, system: string, messages: { role: string; content: string }[], onCost?: (usd: number) => void): Promise<string | null> {
  const { tier } = route;
  try {
    // 10.12: no blind SDK retries. The SDK default (2 retries) also repeats after a timeout or a broken connection, when
    // the first request may already have been generated and billed — a second paid call the ledger never saw. We retry
    // ourselves only on an explicit refusal (429 / 529 overloaded), where nothing was generated.
    const client = new Anthropic({ apiKey: keyFor(route.gate?.client), maxRetries: 0 });
    const haiku = tier.model === HAIKU; // Haiku has no server-side fallback
    const app = !!(route as { app?: boolean }).app;
    const acts = (route as { acts?: 'biz' | 'me' }).acts;
    const params = {
      model: tier.model,
      // 27.11 (live test): an Opus game at effort «high» spent all 16 000 tokens on thinking (thinking counts toward
      // max_tokens), wrote no page, took 3 min and fell back to the free model. Apps get room and medium effort, streamed.
      // 27.11 (benchmark): Opus at «high» also spent a plain 4 000-token answer on thinking (PWA, mobile app, API → empty
      // text, paid, then the free model). Thinking models get room; only tokens really used are paid.
      max_tokens: app ? 48000 : (route as { deep?: boolean }).deep ? 16000 : tier.effort === 'high' && !haiku ? 16000 : 4000,
      ...(haiku ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }),
      output_config: { effort: app ? 'medium' : tier.effort },
      // Web search (17.11): only when the message needs fresh facts and the model is not Haiku (≈$0.10 a search).
      // Reading links (18.11): when the person gives an address (their site, a competitor's page, an article, a document),
      // Claude opens it itself instead of guessing. Tokens only, no per-use fee.
      ...(() => {
        const R = route as { search?: boolean; deep?: boolean; fetch?: boolean };
        const tools: Record<string, unknown>[] = [];
        if (R.search && !haiku) tools.push({ type: 'web_search_20260209', name: 'web_search', max_uses: R.deep ? 6 : 2 });
        if (R.fetch && !haiku) tools.push({ type: 'web_fetch_20260209', name: 'web_fetch', max_uses: R.deep ? 5 : 3, max_content_tokens: 30000 });
        // Core-3 (27.11): actions in the owner's project as real tools (reviews, partner reward/links/page, trust).
        if (acts && !app) tools.push(...vaxTools(acts === 'biz'));
        return tools.length ? { tools } : {};
      })(),
      system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }, ...(acts && !app ? [{ type: 'text', text: TOOLS_NOTE }] : [])],
      messages: messages.map((m) => ({ role: m.role === 'assistant' ? 'assistant' as const : 'user' as const, content: m.content })) as unknown[],
    };
    type Resp = { stop_reason: string; usage: Usage; content: { type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> }[] };
    // Long answers stream (no HTTP timeout on a big page); short ones stay a plain request.
    const raw = async () => (params.max_tokens > 8000 ? await client.beta.messages.stream(params as never).finalMessage() : await client.beta.messages.create(params as never)) as unknown as Resp;
    // 28.11 money gate: every single call (first, continuations, tool rounds) reserves its ceiling first, then writes its
    // exact cost (tokens + web searches) at once — a break later in the reply can no longer lose an already paid call.
    const G = route.gate;
    if (!G) return null; // no reservation possible → no paid call
    const R = route as { search?: boolean; deep?: boolean; fetch?: boolean };
    let usd = 0;
    const call = async (): Promise<Resp | null> => {
      const chars = JSON.stringify(params.system).length + JSON.stringify(params.messages).length + JSON.stringify((params as { tools?: unknown }).tools ?? '').length;
      const est = claudeCeiling(tier.model, chars, params.max_tokens, R.search && !haiku ? (R.deep ? 6 : 2) : 0, R.fetch && !haiku ? (R.deep ? 5 : 3) : 0);
      const h: Hold | null = await reserve(db, { client: G.client, provider: 'anthropic', op: tier.model, est, grp: G.grp, payer: G.payer, abs: G.abs, g: G.g, per: G.per });
      if (!h) { route.gateFail = true; return null; }
      let res: Resp;
      let tries = 0;
      const once = async (): Promise<Resp> => {
        for (;;) {
          try { return await raw(); } catch (e) {
            const st = (e as { status?: unknown })?.status;
            if ((st === 429 || st === 529) && tries++ < 2) { await new Promise((r) => setTimeout(r, 1500 * tries)); continue; }
            throw e;
          }
        }
      };
      try { res = await once(); } catch (e) {
        // a stream that broke may already have produced paid tokens: count the full reservation to the platform (unknown ≠ free)
        // an API answer with a status (no credit, bad request, overload) is refused before any generation: nothing was paid
        const refused = typeof (e as { status?: unknown })?.status === 'number';
        if (params.max_tokens > 8000 && !refused) await settle(db, h, h.est, 'platform').catch(() => {}); else await release(db, h, 'api_error').catch(() => {});
        throw e;
      }
      const searches = Number((res.usage as { server_tool_use?: { web_search_requests?: number } }).server_tool_use?.web_search_requests) || 0;
      const c = costUsd(tier.model, res.usage) + searches * SEARCH_USD;
      usd += c;
      await settle(db, h, c);
      await db.prepare(`INSERT INTO api_usage (lead_id, month, usd) VALUES (?, ?, ?) ON CONFLICT (lead_id, month) DO UPDATE SET usd = usd + excluded.usd`).bind(route.ledger, month(), c).run().catch(() => {});
      return res;
    };
    const first = await call();
    if (!first) return null;
    let r: Resp = first;
    // Server tools (search/fetch) can stop with pause_turn mid-work: send the turn back so Claude finishes,
    // otherwise the client gets half an answer. At most 2 continuations; cost of each is counted.
    const parts: { type: string; text?: string }[] = [...r.content];
    for (let i = 0; i < 2 && r.stop_reason === 'pause_turn'; i++) {
      params.messages = [...params.messages, { role: 'assistant', content: r.content }];
      const n = await call(); if (!n) break;
      r = n;
      parts.push(...r.content);
    }
    // Core-3: Claude called our tools → answer each call, let it finish the reply (at most 2 rounds). The calls become
    // the internal action lines, and workspace.ts does them through the permission table and the undo journal.
    const marks: string[] = [];
    for (let i = 0; i < 2 && r.stop_reason === 'tool_use'; i++) {
      const uses = r.content.filter((b) => b.type === 'tool_use') as unknown as ToolUse[];
      if (!uses.length) break;
      for (const u of uses) marks.push(...toMarkers(u));
      params.messages = [...params.messages, { role: 'assistant', content: r.content }, { role: 'user', content: uses.map((u) => { const t = toolResult(u); return { type: 'tool_result', tool_use_id: u.id, content: t.text, ...(t.ok ? {} : { is_error: true }) }; }) }];
      const n = await call(); if (!n) break;
      r = n;
      parts.push(...r.content);
    }
    // Audit R1 (26.11): a long game can hit max_tokens before [[/APP]] — the client got a cut page marked «done».
    // Ask Claude to continue from the exact spot (at most 2 times) and glue the pieces together.
    const said = () => parts.filter((b) => b.type === 'text').map((b) => b.text).join('');
    // 27.11 (benchmark): the model may start an app on its own (a shop, a cabinet) without app mode — continue it too.
    for (let i = 0; i < 3 && r.stop_reason === 'max_tokens' && /\[\[APP:/i.test(said()) && !/\[\[\/APP\]\]/i.test(said()); i++) {
      params.messages = [...params.messages, { role: 'assistant', content: said().trimEnd() }, { role: 'user', content: 'Your reply was cut off by the length limit. Continue EXACTLY from the last character you wrote — no repetition, no greeting, no code fence, no explanation — and finish the page, then write [[/APP]].' }];
      const n = await call(); if (!n) break;
      r = n;
      parts.push(...r.content);
    }
    onCost?.(usd);
    if (usd > 0) db.prepare("DELETE FROM settings WHERE key = 'claude_trouble_last'").run().catch(() => {});
    if (route.ipKey) {
      const k = ipLedger(route.ipKey);
      const prev = Number((await db.prepare('SELECT value FROM settings WHERE key = ?').bind(k).first<{ value: string }>().catch(() => null))?.value || 0);
      await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(k, String(prev + usd)).run();
    }
    if (r.stop_reason === 'refusal') return null;
    const text = parts.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
    return (text + (marks.length ? '\n' + [...new Set(marks)].join(' ') : '')).trim() || null;
  } catch (e) {
    console.error('[claude]', e);
    // Out of credit or key trouble: the client still gets an answer from the base model (the caller falls back), and the
    // hourly job tells Dmitry once a day (claudeHealth).
    const msg = String((e as { message?: string })?.message || e);
    if (/credit balance|insufficient|billing|authentication|invalid x-api-key|permission/i.test(msg))
      await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind('claude_trouble', JSON.stringify({ at: new Date().toISOString(), msg: msg.slice(0, 200) })).run().catch(() => {});
    return null;
  }
}

/** Hourly: if Claude failed for money or key reasons, tell the owner (at most once a day). */
export async function claudeHealth(db: DB, notify: (t: string) => Promise<unknown>) {
  const t = (await db.prepare("SELECT value FROM settings WHERE key = 'claude_trouble'").first<{ value: string }>().catch(() => null))?.value;
  if (!t) return;
  const last = (await db.prepare("SELECT value FROM settings WHERE key = 'claude_trouble_told'").first<{ value: string }>().catch(() => null))?.value;
  if (last && Date.now() - Date.parse(last) < 864e5) return;
  let m = ''; try { m = JSON.parse(t).msg || ''; } catch {}
  // 01.12.2026: the hourly monitor (monitor.ts) now tells the owner — one message per problem — so this text is kept
  // only for the HQ state below and never sent (two messages about one outage were noise).
  const _text = (`⚠️ Claude не ответил платящему клиенту (${/credit|billing|insufficient/i.test(m) ? 'закончился баланс' : 'проблема с ключом'}). Клиенты сейчас получают ответы базовой модели. Пополните: platform.claude.com/settings/billing → «Купить кредиты».`); void _text; void notify;
  await db.prepare("INSERT INTO settings (key, value) VALUES ('claude_trouble_told', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(new Date().toISOString()).run();
  // The HQ home keeps showing «Claude balance is empty» until a Claude answer succeeds again (claude_trouble_last).
  await db.prepare("INSERT INTO settings (key, value) VALUES ('claude_trouble_last', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(t).run();
  await db.prepare("DELETE FROM settings WHERE key = 'claude_trouble'").run();
}
