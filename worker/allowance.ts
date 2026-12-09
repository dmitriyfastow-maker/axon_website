// Allowance (Decision 34): every plan has a daily and a weekly allowance of Vax replies in the client's private chat.
// Trial month (no paid invoice yet) = one third. Counted from the messages table (sender 'ai'), so no new table is needed.
// Caps are fair-use numbers, far below real cost; the client only ever sees bars and percentages, never units.
import { activeFriends, PIGGY, PLAN_PRICES, proReward } from './referrals.js';
import { PERIODS, addMonths } from './billing.js';
import type { DB } from './partner.js';

export const CAPS: Record<string, [number, number]> = { start: [50, 200], lite: [60, 240], personal: [80, 320], care: [150, 700], growth: [400, 2000], pro: [1000, 5000] };
const ORDER = ['start', 'lite', 'personal', 'care', 'growth', 'pro'];

export interface Allowance { plan: string; trial: boolean; day: { used: number; cap: number }; week: { used: number; cap: number }; blocked: 'day' | 'week' | null }

export async function allowance(db: DB, leadIds: number[]): Promise<Allowance> {
  const ids = leadIds.length ? leadIds : [0];
  const q = ids.map(() => '?').join(',');
  let plan = 'start', trial = false;
  try {
    const rows = (await db.prepare(`SELECT plan FROM leads WHERE id IN (${q}) AND plan IS NOT NULL`).bind(...ids).all<{ plan: string }>()).results;
    plan = rows.map((r) => r.plan).filter((p) => ORDER.includes(p)).sort((a, b) => ORDER.indexOf(b) - ORDER.indexOf(a))[0] || 'start';
    // 09.12 security audit (B2): only a paid SUBSCRIPTION invoice ends the trial. Before, any paid invoice did (a $9
    // template), and a plan typed into a form ([PLAN pro]) then opened the full Claude budget of that plan every month.
    if (plan !== 'start') trial = !(await db.prepare(`SELECT 1 FROM invoices WHERE lead_id IN (${q}) AND status = 'paid' AND description LIKE 'Vaxo %subscription%' LIMIT 1`).bind(...ids).first());
  } catch { /* before migration 0034 */ }
  // A free Pro month for paying friends (Decision 67): on the Free plan (or a trial) the person works on Pro for 30 days.
  try {
    if (plan === 'start' || trial) {
      const c = await db.prepare(`SELECT client_id FROM leads WHERE id IN (${q}) AND client_id IS NOT NULL LIMIT 1`).bind(...ids).first<{ client_id: number }>();
      const rw = c ? await proReward(db, c.client_id) : null;
      if (rw && rw.mode === 'plan' && Date.parse(rw.until) > Date.now()) { plan = 'care'; trial = false; }
    }
  } catch { /* settings missing */ }
  const [cd, cw] = CAPS[plan];
  const k = trial ? 3 : 1;
  const count = async (mod: string) => (await db.prepare(`SELECT COUNT(*) AS n FROM messages WHERE lead_id IN (${q}) AND sender = 'ai' AND at > datetime('now', ?)`).bind(...ids, mod).first<{ n: number }>())?.n ?? 0;
  const day = { used: await count('-1 day'), cap: Math.max(5, Math.round(cd / k)) };
  const week = { used: await count('-7 days'), cap: Math.max(15, Math.round(cw / k)) };
  return { plan, trial, day, week, blocked: day.used >= day.cap ? 'day' : week.used >= week.cap ? 'week' : null };
}

export function limitText(lang: string | null, a: Allowance): string {
  const w = a.blocked === 'week';
  if (lang === 'ru') return `${w ? 'Недельный' : 'Дневной'} запас закончился — он ${w ? 'обновится в течение недели' : 'обновится завтра'}. Всё, что мы обсудили, сохранено. Если нужно продолжить сейчас: можно перейти на тариф выше в кабинете или написать «докупить» — команда пришлёт счёт на дополнительный запас, тариф менять не нужно.`;
  if (lang === 'ua') return `${w ? 'Тижневий' : 'Денний'} запас закінчився — він ${w ? 'оновиться протягом тижня' : 'оновиться завтра'}. Усе, що ми обговорили, збережено. Якщо потрібно продовжити зараз: можна перейти на вищий тариф у кабінеті або написати «докупити» — команда надішле рахунок на додатковий запас, тариф міняти не треба.`;
  return `Your ${w ? 'weekly' : 'daily'} allowance is used up — it ${w ? 'renews within the week' : 'renews tomorrow'}. Everything we discussed is saved. To continue right now you can move up a plan in your cabinet, or write “top up” — the team will send an invoice for extra allowance, no plan change needed.`;
}

/* Workspace limits (Decision 43b): like Claude, a share of a daily and a weekly budget of WORK, not a count of messages.
   A short answer costs 1, a deep one 2, a tool +1, a site draft or a picture 3, a Claude answer what it really cost
   (1 unit per cent). Kept in its own ledger, so deleting a chat does not give the work back. Calendar windows: the day
   renews at 00:00 UTC, the week on Monday 00:00 UTC. The person sees percentages and the time it renews, never units. */
export type Work = { short?: boolean; deep?: boolean; tool?: boolean; site?: boolean; image?: boolean; usd?: number };
export function workOf(w: Work): number {
  if (w.image && !w.usd && !w.tool && !w.site) return 0.1;
  // 28.11: a picture costs what it really costs (Flux on Workers AI ≈ $0.0007 = 0.07 units), no longer a flat 3 units
  let n = w.site ? 3 : w.image ? 0.1 : w.deep ? 2 : 1;
  if (w.usd) n = Math.max(n, w.usd * 100);
  if (w.tool) n += 1;
  return Math.round(n * 10) / 10;
}

export function windows(now = new Date()) {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const week = new Date(day); week.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  const nextDay = new Date(day); nextDay.setUTCDate(day.getUTCDate() + 1);
  const nextWeek = new Date(week); nextWeek.setUTCDate(week.getUTCDate() + 7);
  const sql = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ');
  return { day: sql(day), week: sql(week), dayReset: nextDay.toISOString(), weekReset: nextWeek.toISOString() };
}

/** Decision 50: a monthly budget of work you may use at any pace (all of it in one day if you need to). It renews on the
 *  1st of each month, also on 3/6/12-month plans, so prepaid months never run ahead of the money. Units are cents of AI
 *  spend for Claude answers (a free-model answer costs 1–3), so the budget is about 40% of the plan price: never a loss. */
// 15.11 (Decision 52 v2): bigger plans give more work per dollar (Plus ×1, Pro ×2.5, Max ×8.5, Ultra ×20), and no plan
// spends more than ~38% of its price on AI. Worst case of a FIRST payment via a partner (50% + team 10% of the net, tax,
// card fee, the whole volume used) ends at about zero; renewals stay positive even with the loyalty or level bonus.
// Lite $8 (Decision 69, 20.11): every model incl. Opus, 30% of the price as AI volume like the other plans.
export const MONTH_CAPS: Record<string, number> = { start: 300, lite: 240, personal: 570, care: 1425, growth: 4845, pro: 11400 };
/** Extra allowance (top-up): a one-off pack on top of this month's budget, at the same rate as the plans (40% of the
 *  price goes to AI, so a pack is never a loss). Bought as an invoice whose description names the month, so it counts
 *  only for that month even when it is paid a few days later. EMPTY = switched off until Dmitry's "yes" on the price
 *  (hq ask 12.11, proposal [5, 10, 25]). The description must NOT start with "Vaxo ": monthly billing treats those as
 *  subscription invoices. */
export const TOPUP_PACKS: number[] = [];
export const LOYAL_PCT = 20;
export const TOPUP_RATE = 40; // allowance units (AI cents) per $1
export const TOPUP_DESC = 'Extra allowance for Vaxo Workspace';
export const topupDesc = (usd: number, month: string) => `${TOPUP_DESC}, +$${usd} for ${month}`;
/** Level rewards (Decision 51): extra work volume. Not added to the loyalty bonus — the larger of the two counts — so the
 *  worst case stays near zero even on Ultra. The level is saved by the workspace when it counts the progress. */
// Decision 67 (18.11): results give a small bonus (max +10%, Dmitry 18.11); the big rewards are for friends who pay (referrals.ts).
export const GAME_BONUS = [0, 0, 0, 3, 3, 5, 5, 7, 7, 8, 10];
export const WELCOME = { pct: 50, paid: 20 };
/** First commercial version (owner, 30.11.2026): no +20% welcome volume and no invite rewards in work volume (half of a
 *  friend's plan, piggy bank, free Pro month) — nobody had earned any before launch. They come back only after the owner
 *  approves a design funded inside the friend's own 40% (audit/VAXO_BONUS_ECONOMICS.md). */
export const WELCOME_GIFT_ON = false;
export const INVITE_REWARDS_ON = false;
/** Share of the month's volume open during the first 14 days after the first plan payment (refund protection). */
export const RAMP_SHARE = 0.5;
/** 40% ceiling (units = AI cents): plan + bonuses never above 40% of the month's payment; paid top-ups stay on top. */
export const ceilingCap = (cap: number, price: number, share: number, paidTopup: number) =>
  price > 0 ? Math.min(cap, Math.round(price * share * 40) + paidTopup) : cap;
/** 09.12: plan volume + coupons/bonuses, never above the 40% ceiling (the plan's own volume is already inside it). */
export const within40 = (own: number, bonus: number, ceil40: number) => Math.min(own + Math.max(0, bonus), Math.max(own, ceil40));
/** Share of the monthly plan volume a prepaid month gets: what was really paid per month ÷ the monthly price. */
export const prepaidShare = (months: number) => 1 - (PERIODS[months] ?? 0);
export type Limits = { day: { pct: number; reset: string }; week: { pct: number; reset: string }; month: { pct: number; reset: string }; blocked: 'month' | null; packs: number[]; gift?: { pct: number; until: string }; ramp?: { share: number; until: string }; invited?: boolean; friends?: number; cap?: number; base?: number; bonus?: number; window?: { start: string; end: string; expired: boolean }; coupon?: number; used?: number };
/** What the person may see (point 9 of the owner brief 30.11): percentages, renewal time, bonuses in %. Never the
 *  volume in AI cents, the paid-period internals or any money. */
export function publicLimits(l: Limits) {
  const { cap: _c, base: _b, window: _w, used: _u, ...rest } = l;
  return rest;
}
/** The paid period that funds AI right now (owner brief 01.12.2026): the last paid subscription invoice, from the moment
 *  of payment; a prepaid 3/6/12-month plan is split into monthly periods on the payment's anniversaries (billing.ts
 *  addMonths — the same boundaries as the next invoice). expired = the whole paid period is over and nothing new was paid.
 *  usd = what was really paid for the whole period (for the 40% ceiling), when known. */
export async function paidWindow(db: DB, clientId: number, months: number, now = new Date()): Promise<{ start: string; end: string; expired: boolean; usd?: number } | null> {
  const q = (col: string) => db.prepare(`SELECT ${col} AS at, i.amount AS amount, i.currency AS cur FROM invoices i JOIN leads l ON l.id = i.lead_id WHERE l.client_id = ? AND i.status = 'paid' AND i.description LIKE 'Vaxo %subscription%' ORDER BY ${col} DESC, i.id DESC LIMIT 1`).bind(clientId).first<{ at: string | null; amount?: number; cur?: string }>();
  const r = await q('COALESCE(i.paid_at, i.at)').catch(() => q('i.at').catch(() => null));
  if (!r?.at) return null;
  const paid = new Date(r.at.replace(' ', 'T') + (r.at.includes('Z') ? '' : 'Z'));
  if (!Number.isFinite(paid.getTime())) return null;
  let usd: number | undefined;
  if (r.amount === 0) usd = 0;
  else if (r.amount && r.amount > 0) {
    if (!r.cur || r.cur === 'USD') usd = r.amount;
    else {
      const rate = (await db.prepare(`SELECT rate FROM payments WHERE currency = 'USD' ORDER BY id DESC LIMIT 1`).first<{ rate: number }>().catch(() => null))?.rate;
      const cr = r.cur === 'UAH' ? 1 : (await db.prepare(`SELECT rate FROM payments WHERE currency = ? ORDER BY id DESC LIMIT 1`).bind(r.cur).first<{ rate: number }>().catch(() => null))?.rate;
      if (rate && cr) usd = (r.amount * cr) / rate;
    }
  }
  const total = addMonths(paid, months);
  if (now.getTime() >= total.getTime()) return { start: total.toISOString(), end: new Date(now.getTime() + 864e5).toISOString(), expired: true, usd };
  let k = 0;
  while (k < months - 1 && addMonths(paid, k + 1).getTime() <= now.getTime()) k++;
  return { start: addMonths(paid, k).toISOString(), end: addMonths(paid, k + 1).toISOString(), expired: false, usd };
}

export async function wsLimits(db: DB, clientId: number, plan: string): Promise<Limits> {
  const now = new Date();
  let start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)), next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  // Loyalty bonus (Decision 50): from the 4th paid month the monthly budget is 20% larger. Renewals earn Vaxo more (a
  // partner gets 30% instead of 50%), and part of that goes back to the people who stay.
  const paidMonths = plan === 'start' ? 0 : (await db.prepare(`SELECT COUNT(*) AS n FROM invoices i JOIN leads l ON l.id = i.lead_id WHERE l.client_id = ? AND i.status = 'paid' AND i.description LIKE 'Vaxo %subscription%'`).bind(clientId).first<{ n: number }>().catch(() => null))?.n ?? 0;
  const subLead = plan === 'start' ? null : await db.prepare(`SELECT l.id FROM leads l WHERE l.client_id = ? AND l.plan = ? ORDER BY l.id DESC LIMIT 1`).bind(clientId, plan).first<{ id: number }>().catch(() => null);
  const months = subLead ? Math.max(1, Math.min(12, Number((await db.prepare('SELECT value FROM settings WHERE key = ?').bind('period_' + subLead.id).first<{ value: string }>().catch(() => null))?.value) || 1)) : 1;
  // VAXO AI Reserve Management (owner, 30.11.2026): the AI limit lives exactly as long as the PAID period — 30 days from
  // the payment (as monthly billing counts it), one 30-day slot after another on a prepaid 3/6/12-month plan — and what is
  // left at its end burns. Before this, the limit renewed on the 1st of each calendar month, so a payment on the 30th
  // opened two monthly limits for one payment (up to 80% of it). A period that ended without a new payment opens nothing.
  const win = paidMonths > 0 ? await paidWindow(db, clientId, months, now) : null;
  if (win) { start = new Date(win.start); next = new Date(win.end); }
  const extra = (await db.prepare(`SELECT COALESCE(SUM(i.amount), 0) AS n FROM invoices i JOIN leads l ON l.id = i.lead_id WHERE l.client_id = ? AND i.status = 'paid' AND i.currency = 'USD' AND i.description LIKE ? AND (? = 0 OR i.at >= ?)`).bind(clientId, win ? `${TOPUP_DESC}, %` : `${TOPUP_DESC}, % for ${start.toISOString().slice(0, 7)}`, win ? 1 : 0, start.toISOString().slice(0, 19).replace('T', ' ')).first<{ n: number }>().catch(() => null))?.n ?? 0;
  const lv = Number((await db.prepare('SELECT value FROM settings WHERE key = ?').bind('game_lv_' + clientId).first<{ value: string }>().catch(() => null))?.value) || 1;
  // 07.12.2026 (Dmitry): the loyalty +20% is no longer automatic: it is a coupon the person turns on (coupons.ts), added
  // on top of the 40% ceiling below because only renewals earn it.
  const mult = plan === 'start' || paidMonths >= 2 ? 1 + (GAME_BONUS[lv] ?? 0) / 100 : 1;
  // Cashback (Decision 52 v2): 5% of every renewal paid this month (not the first payment) back as Vax bonuses = more work.
  const renew = plan === 'start' || paidMonths < 2 ? 0 : (await db.prepare(`SELECT COALESCE(SUM(i.amount), 0) AS n FROM invoices i JOIN leads l ON l.id = i.lead_id WHERE l.client_id = ? AND i.status = 'paid' AND i.currency = 'USD' AND i.description LIKE 'Vaxo %subscription%' AND i.at >= ? AND i.id > (SELECT MIN(i2.id) FROM invoices i2 JOIN leads l2 ON l2.id = i2.lead_id WHERE l2.client_id = ? AND i2.status = 'paid' AND i2.description LIKE 'Vaxo %subscription%')`).bind(clientId, start.toISOString().slice(0, 19).replace('T', ' '), clientId).first<{ n: number }>().catch(() => null))?.n ?? 0;
  // 07.12 (coupons v3): the automatic 5% is replaced by a cashback coupon for every payment, turned on after the next one.
  const cashback = renew * 0 * TOPUP_RATE;
  // Welcome gift (Decision 57, 17.11): whoever came by an invite link (a client's or a partner's) gets more work for their
  // first 30 days. +50%; only a PAID plan that came through a PARTNER gets +10%, so the first payment, of which the
  // partner keeps 50%, still does not go below zero.
  // Decision 59 (17.11): the bonus covers the whole first purchase, a month or a year: +25% of the volume for the entire
  // prepaid period (Free: +50% for 30 days). A monthly payment by a PARTNER's link gets +10% for that month, because
  // the partner keeps 50% of it. Prepaid periods pay the partner as if monthly (payouts.ts), which funds the +25%.
  const ref = await db.prepare(`SELECT r.kind, r.at, r.lead_id FROM referrals r JOIN leads d ON d.id = r.lead_id WHERE d.client_id = ? AND r.status NOT IN ('rejected', 'cancelled') AND r.at > datetime('now', '-400 day') ORDER BY r.at LIMIT 1`).bind(clientId).first<{ kind: string; at: string; lead_id: number }>().catch(() => null);
  const period = ref && plan !== 'start' ? Math.max(1, Math.min(12, Number((await db.prepare('SELECT value FROM settings WHERE key = ?').bind('period_' + ref.lead_id).first<{ value: string }>().catch(() => null))?.value) || 1)) : 1;
  // Decision 62 (17.11): one simple bonus for everyone who came by a link: +20% of the strong-model volume for the whole
  // first paid plan. At full use it still leaves Vaxo in the plus on every plan, even with the partner's 50% (see
  // research/decision-62.md). The Free plan needs no bonus: its base model has no limit.
  const giftPct = !WELCOME_GIFT_ON || !ref || plan === 'start' ? 0 : WELCOME.paid;
  // The partner takes 50% of the whole first payment (a year too), so a prepaid plan by a partner's link gets the +20%
  // for its first month; by a client's link (no commission) for the whole prepaid period.
  const giftEnd = ref ? Date.parse(ref.at.replace(' ', 'T') + 'Z') + ((ref.kind === 'partner' ? 1 : period) * 31 + 7) * 864e5 : 0;
  const gift = ref && giftPct && giftEnd > Date.now() ? { pct: giftPct, until: new Date(giftEnd).toISOString() } : undefined;
  // The inviting client (Decision 57 v2): for each friend whose first payment stayed 14 days, half of the FRIEND's plan
  // volume for 30 days. It costs at most ~20% of the friend's payment, so every invite stays in the plus.
  const friends = (await db.prepare(`SELECT plan FROM referrals WHERE referrer_client_id = ? AND status IN ('credited', 'applied') AND credited_at > datetime('now', '-30 day')`).bind(clientId).all<{ plan: string | null }>().catch(() => ({ results: [] as { plan: string | null }[] }))).results || [];
  const forFriends = !INVITE_REWARDS_ON ? 0 : friends.reduce((a, f) => a + (MONTH_CAPS[f.plan || ''] ?? 0) * WELCOME.pct / 100, 0);
  // Decision 67: the Pro month's volume on top (a paid plan), and the piggy bank for friends who keep paying.
  const rw = await proReward(db, clientId).catch(() => null);
  const proTop = INVITE_REWARDS_ON && rw && rw.mode === 'volume' && Date.parse(rw.until) > Date.now() ? MONTH_CAPS.care : 0;
  const bankPct = plan === 'start' ? 0 : Math.min(PIGGY.max, (INVITE_REWARDS_ON ? await activeFriends(db, clientId).catch(() => 0) : 0) * PIGGY.per);
  // Brief 30.11 (Part V): a prepaid period is paid with a discount (3 mo −10%, 6 mo −15%, 12 mo −20%), so the AI volume
  // of each of its months follows the money really paid: the plan volume × (1 − discount). A $100/mo plan bought for a
  // year at $960 gets 0.8 of the monthly volume every month — never more AI than the paid money funds.
  const paidShare = prepaidShare(months);
  // Owner rule (30.11.2026, final): AI volume is at most 40% of the money really paid for the month, on every paid plan and
  // every payment route. The plan volume with its own bonuses (loyalty, level, cashback; the welcome gift is off — kept in
  // archive) is cut to that ceiling. Invite rewards are off (INVITE_REWARDS_ON). Paid top-ups are always on top.
  const planBase = (MONTH_CAPS[plan] ?? MONTH_CAPS.start) * paidShare * mult;
  const own = Math.round(planBase * (1 + (gift ? giftPct : 0) / 100) + cashback);
  const legacyInvites = Math.round(planBase * bankPct / 100 + forFriends + proTop);
  let ownCap = plan === 'start' ? own : ceilingCap(own, PLAN_PRICES[plan] ?? 0, paidShare, 0);
  // 01.12.2026: the ceiling follows the money REALLY received for the period when the invoice says it (a manual discount
  // or a different amount can only lower it): 40% of (paid ÷ months of the period), never above the list-price ceiling.
  if (plan !== 'start' && win?.usd && win.usd > 0) ownCap = Math.min(ownCap, Math.round((win.usd / months) * 40));
  if (plan !== 'start' && win && win.usd === 0) {
    const internal = String((await db.prepare(`SELECT value FROM settings WHERE key = 'internal_client_ids'`).first<{ value: string }>().catch(() => null))?.value || '').split(',').map((x) => x.trim()).includes(String(clientId));
    if (!internal) ownCap = 0; // nothing paid → no AI money; owner's test accounts keep the list-price volume (platform cost)
  }
  // 14-day withdrawal (terms §4.2, 30.11.2026): during the first 14 days after the FIRST plan payment half of the month's
  // volume is open, the rest after day 14. Never below the time-proportional share (14 of 30 days = 47%), and it caps what
  // a refund after heavy use can cost (Ultra: $119 → about $62). Renewals are not affected.
  let ramp: { share: number; until: string } | undefined;
  if (plan !== 'start' && paidMonths === 1) {
    const first = (await db.prepare(`SELECT MIN(i.at) AS at FROM invoices i JOIN leads l ON l.id = i.lead_id WHERE l.client_id = ? AND i.status = 'paid' AND i.description LIKE 'Vaxo %subscription%'`).bind(clientId).first<{ at: string | null }>().catch(() => null))?.at;
    const until = first ? Date.parse(first.replace(' ', 'T') + 'Z') + 14 * 864e5 : 0;
    if (until > Date.now()) { ownCap = Math.round(ownCap * RAMP_SHARE); ramp = { share: RAMP_SHARE, until: new Date(until).toISOString() }; }
  }
  // 09.12 security audit (B1): a plan with no paid subscription at all (a plan typed into a form, /api/ws/trial) opened
  // the full list-price volume for Live voice and video. No money in → no AI money, except the owner's internal accounts.
  if (plan !== 'start' && !win) {
    const internal = String((await db.prepare(`SELECT value FROM settings WHERE key = 'internal_client_ids'`).first<{ value: string }>().catch(() => null))?.value || '').split(',').map((x) => x.trim()).includes(String(clientId));
    if (!internal) ownCap = 0;
  }
  if (win?.expired) ownCap = 0; // paid period over, no renewal yet: no new AI money, so no new limit (top-ups still count)
  const coupon = plan !== 'start' && win && !win.expired ? await (await import('./coupons.js')).couponUnits(db, clientId, win.start).catch(() => 0) : 0;
  // 09.12.2026 (owner directive): coupons and bonuses never lift AI above 40% of the money really paid for the period.
  // The 07.12 «coupons on top of the ceiling» was Claude's design, not an owner exception (owner 08.12: a coupon only when
  // the company earns). A coupon now fills only the gap between the plan volume and the 40% ceiling; paid top-ups stay on top.
  let ceil40 = plan === 'start' ? Infinity : Math.round((PLAN_PRICES[plan] ?? 0) * paidShare * 40);
  if (plan !== 'start' && win?.usd != null && win.usd >= 0) ceil40 = Math.min(ceil40, Math.round((win.usd / months) * 40));
  if (plan !== 'start' && win && win.usd === 0 && ownCap > 0) ceil40 = Math.max(ceil40, ownCap); // owner's internal test accounts
  let cap = within40(ownCap, coupon + legacyInvites, ceil40) + extra * TOPUP_RATE;
  if (!(cap > 0)) cap = win || plan !== 'start' ? 0 : 1; // a paid period with no AI money (expired or $0) opens nothing
  const used = (await db.prepare('SELECT COALESCE(SUM(work), 0) AS n FROM ws_work WHERE client_id = ? AND at >= ?').bind(clientId, start.toISOString().slice(0, 19).replace('T', ' ')).first<{ n: number }>().catch(() => null))?.n ?? 0;
  const m = { pct: cap > 0 ? Math.min(100, Math.round((used / cap) * 100)) : 100, reset: next.toISOString() };
  // P1: the person sees what their volume is made of — the plan itself and the bonuses on top (in % of the plan).
  const base = Math.round((MONTH_CAPS[plan] ?? MONTH_CAPS.start) * paidShare);
  const bonus = Math.max(0, Math.round(((cap - base) / base) * 100));
  return { cap, base, bonus, used, day: m, week: m, month: m, blocked: used >= cap ? 'month' : null, window: { start: start.toISOString(), end: next.toISOString(), expired: !!win?.expired }, ...(coupon ? { coupon: LOYAL_PCT } : {}), packs: plan === 'start' ? [] : TOPUP_PACKS, ...(gift ? { gift } : {}), ...(ramp ? { ramp } : {}), ...(ref ? { invited: true } : {}), ...(forFriends ? { friends: friends.length } : {}) };
}
export async function wsLimitsOld(db: DB, clientId: number, plan: string) {
  const w = windows();
  const [cd, cw] = CAPS[plan] ?? CAPS.start;
  const sum = async (from: string) => (await db.prepare('SELECT COALESCE(SUM(work), 0) AS n FROM ws_work WHERE client_id = ? AND at >= ?').bind(clientId, from).first<{ n: number }>().catch(() => null))?.n ?? 0;
  const [d, wk] = [await sum(w.day), await sum(w.week)];
  const pct = (u: number, c: number) => Math.min(100, Math.round((u / c) * 100));
  return { day: { pct: pct(d, cd), reset: w.dayReset }, week: { pct: pct(wk, cw), reset: w.weekReset } };
}
export const spendWork = (db: DB, clientId: number, work: number) => db.prepare('INSERT INTO ws_work (client_id, work) VALUES (?, ?)').bind(clientId, work).run();
