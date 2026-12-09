// Owner-only API: leads (with the lead exchange), partners and closers. Protected by the ADMIN_TOKEN secret.
import type { DB } from './partner.js';
/** Owner-side Claude calls (HQ review, key checks) are paid from the same balance: they go to the ledger as platform
 *  spending at the cost the response reports, so the Console total and the ledger match (01.12.2026, the $1.53 gap). */
async function recordClaude(db: DB, model: string, r: Response | null, op: string, h?: import('./gate.js').Hold | null) {
  const g = await import('./gate.js');
  const d = r?.ok ? ((await r.clone().json().catch(() => null)) as { usage?: Record<string, number>; usage_server?: unknown } | null) : null;
  if (!d?.usage) { if (h) await g.release(db, h, 'api_error').catch(() => {}); return; }
  const { costUsd } = await import('./router.js');
  const searches = Number((d.usage as { server_tool_use?: { web_search_requests?: number } }).server_tool_use?.web_search_requests) || 0;
  const usd = costUsd(model, d.usage as never) + searches * 0.01;
  if (h) await g.settle(db, h, usd).catch(() => {}); else await g.record(db, { provider: 'anthropic', op: `${op} ${model}`, usd, payer: 'platform' }).catch(() => {});
}
/** 10.12: every owner-side Claude call reserves its ceiling under the one day cap BEFORE it runs. */
const holdClaude = async (db: DB, model: string, est: number) => (await import('./gate.js')).dayHold(db, 'anthropic', `admin ${model}`, est).catch(() => null);
import { ownerLead, ownerOverview, ownerUpdateLead, ownerUpdatePartner, type Notify } from './deals.js';
import { staffMessage } from './rooms.js';
import { aiReply, decideOffer, setAiState } from './aimanager.js';
import { handleFinanceAdmin } from './finance.js';
import { seal, open as openSealed } from './sitepay.js';
import { handleInvoiceAdmin, invoiceForPayment } from './invoices.js';
import { handleOwnerChat } from './ownerchat.js';
import { newRoom } from './rooms.js';
import { addRenewal, allPayouts, createPayouts, setPayout } from './payouts.js';
import HQ from './hq.json';
import { analytics, makeDigest } from './autopilot.js';
import { termsNotice } from './notices.js';
import { handlePlan } from './plan.js';
import { OWNER_KEY, ROLES, SECTION_NAMES, handleStaffAdmin, sectionOf, staffFromToken, type Me } from './staff.js';
import { settings } from './autopilot.js';
import type { AiBinding } from './chat.js';
import { assistAnswer, tipsFor } from './assist.js';
import { economics, saveEconSettings } from './economics.js';
import { decideReferral } from './referrals.js';

/** An invoice was paid (by hand in the HQ, or by card through the mono webhook): record it through Finance (taxes,
 * cashback) and let Vax thank the client. Returns 400 when the invoice is not open (already paid or cancelled). */
export async function settleInvoice(db: DB, ai: AiBinding | undefined, notify: Notify, id: number, method: 'bank' | 'card' | 'creem' | 'paddle', base: string): Promise<Response> {
  const inv = await invoiceForPayment(db, id);
  if (!inv) return json(400, { ok: false });
  const fake = new Request(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ amount: inv.amount, currency: inv.currency, lead_id: inv.lead_id, part: inv.part, method, note: `Invoice ${inv.number}${method === 'card' ? ' (card, mono)' : method === 'creem' || method === 'paddle' ? ` (${method === 'creem' ? 'Creem' : 'Paddle'} MoR: FOP income = the MoR payout)` : ''}` }) });
  const got = { id: 0 };
  const res = await handleFinanceAdmin(db, fake, 'payment', notify, (lid) => { got.id = lid; });
  if (got.id) await aiReply(db, ai, got.id, notify, { nudge: PAID_NUDGE }).catch(() => false);
  // Money loop (Audit 06.11): a paid invoice makes the lead WON (first payment) and pays the partners: 50% on the first
  // payment, the lifetime 30% (+10% sponsor) on every later one. Before this, only a manual status change did it.
  if (res.status < 300 && inv.lead_id) await afterPayment(db, inv.lead_id, Number(inv.amount), String(inv.currency), notify).catch((e) => console.error('[after payment]', e));
  return res;
}

async function afterPayment(db: DB, leadId: number, amount: number, currency: string, notify: Notify) {
  const l = await db.prepare(`SELECT status, contact, page, value_usd FROM leads WHERE id = ?`).bind(leadId).first<{ status: string; contact: string | null; page: string | null; value_usd: number | null }>();
  if (!l || l.page === 'test' || /^test/i.test(l.contact || '') || /@vaxogroup\.com$/i.test(l.contact || '')) return;
  let rate = (await db.prepare(`SELECT rate FROM payments WHERE currency = 'USD' ORDER BY id DESC LIMIT 1`).first<{ rate: number }>().catch(() => null))?.rate || 41.5;
  if (!(rate > 20 && rate < 100)) rate = 41.5;
  const usd = Math.round((currency === 'UAH' ? amount / rate : amount) * 100) / 100;
  // From 10 UAH or $1 a payment counts (smaller ones are card checks). Cents are kept, so a 10 UAH test pays a real tiny commission.
  if (!(usd >= 1 || (currency === 'UAH' && amount >= 10))) return;
  if (l.status !== 'won') {
    await db.prepare(`UPDATE leads SET status = 'won', value_usd = ? WHERE id = ?`).bind(usd, leadId).run();
    await db.prepare(`INSERT INTO lead_events (lead_id, actor, kind, text) VALUES (?, 'system', 'note', ?)`).bind(leadId, `Won automatically: first payment $${usd}`).run();
    await createPayouts(db, leadId);
    await notify(`✅ Лид #${leadId}: первая оплата $${usd} — сделка закрыта автоматически, комиссии партнёрам начислены.`).catch(() => {});
  } else {
    await addRenewal(db, leadId, usd);
  }
}
const PAID_NUDGE = 'The team has just RECEIVED the client\'s payment. Thank them warmly in one or two sentences, say the payment arrived and what happens next (work starts / continues, next preview or step). No amounts unless they ask.';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

function authorized(request: Request, token: string | undefined): boolean {
  const got = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token || token.length < 32 || got.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < token.length; i++) diff |= token.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

/** The owner's key, or a team member's session (worker/staff.ts). */
async function whoIs(db: DB, request: Request, token: string | undefined): Promise<Me | null | 'need2fa' | 'use_session'> {
  // 10.12: with the HQ second factor on (hq2fa.ts) the bare owner key is only a first factor — it opens a session
  // (/api/staff/key) that must pass Google or a recovery code. Off (default): everything works as before.
  const { twoFaOn, keySessionOk, f2Passed } = await import('./hq2fa.js');
  const on = await twoFaOn(db);
  if (authorized(request, token)) return on ? 'use_session' : OWNER_KEY;
  const bearer = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const me = bearer.startsWith('k_') ? ((await keySessionOk(db, bearer)) ? OWNER_KEY : null) : await staffFromToken(db, bearer);
  if (me && on && !(await f2Passed(db, bearer))) return 'need2fa';
  return me;
}

/** "All processes" for the overview: one number set per process, each with a status light. */
async function pulse(db: DB) {
  const one = async <T>(sql: string) => ((await db.prepare(sql).first<T>()) ?? ({} as T));
  const leads = await one<Record<string, number>>(`SELECT
    SUM(status = 'new') AS fresh, SUM(status IN ('open','claimed','contacted','meeting')) AS talking, SUM(status = 'proposal') AS proposal,
    SUM(status = 'won') AS won, SUM(created_at > datetime('now','-7 days')) AS week,
    SUM(status = 'won' AND COALESCE(stage,'') NOT IN ('', 'delivered')) AS in_work,
    SUM(status = 'won' AND stage_due IS NOT NULL AND stage_due < datetime('now') AND COALESCE(stage,'') != 'delivered') AS late,
    ROUND(AVG(CASE WHEN status = 'won' AND COALESCE(stage,'') NOT IN ('', 'delivered') THEN progress END)) AS progress,
    SUM(human IS NOT NULL AND status NOT IN ('lost','archived')) AS human
    FROM leads WHERE COALESCE(page,'') != 'test' AND contact NOT LIKE 'test%'`);
  const money = await one<Record<string, number>>(`SELECT
    (SELECT COALESCE(SUM(amount_uah),0) FROM payments WHERE status='ok' AND at >= date('now','start of month')) AS month_uah,
    (SELECT COALESCE(SUM(amount_uah),0) FROM payments WHERE status='ok' AND at >= date('now','start of year')) AS year_uah,
    (SELECT COUNT(*) FROM invoices WHERE status='open') AS open_inv,
    (SELECT COUNT(*) FROM payouts WHERE status='due') AS payouts_due`);
  const partners = await one<Record<string, number>>(`SELECT COUNT(*) AS total, SUM(closer='approved') AS closers, SUM(closer='applied') AS applied FROM partners`);
  const site = await one<Record<string, number>>(`SELECT
    (SELECT COUNT(*) FROM pageviews WHERE at > datetime('now','-7 days')) AS views7,
    (SELECT COUNT(*) FROM events WHERE kind IN ('bot','dc') AND at > datetime('now','-7 days')) AS bots7,
    (SELECT COUNT(*) FROM events WHERE kind = 'chat_open' AND at > datetime('now','-7 days')) AS chats7`).catch(() => ({} as Record<string, number>));
  const work = await one<Record<string, number>>(`SELECT SUM(status='waiting') AS waiting, SUM(at > datetime('now','-1 day')) AS today,
    SUM(kind='video' AND status='waiting') AS videos_waiting, SUM(kind='video' AND status IN ('sent','done')) AS videos_out FROM claude_work`);
  const claude = await one<Record<string, number>>(`SELECT SUM(sender='owner' AND kind='task' AND status='open') AS tasks, SUM(sender='claude' AND kind IN ('question','idea') AND status='open') AS questions,
    (SELECT MAX(at) FROM owner_chat WHERE sender='claude') AS last_at FROM owner_chat`);
  const st = await settings(db);
  const toggles = ['auto_publish', 'auto_approve', 'auto_qc', 'ai_manager', 'digest', 'vax_learn', 'email_replies'];
  const auto = { on: toggles.filter((k) => st[k] !== '0').length, total: toggles.length, price_owner: st.price_owner !== '0' };
  const hq = await headquarters(db, st, leads, money, work, claude).catch(() => null);
  return { leads, money, partners, site, work, claude, auto, hq };
}

// 27.11 CRM HQ (audit/VAXO_CRM_HQ.md): the home starts with «Что происходит» (5 numbers for 7 days, test clients left out)
// and «Что требует вас» (at most 5 cards, most important first). Every query is guarded, so a missing table never breaks it.
const REAL_CLIENT = "COALESCE(c.email,'') NOT LIKE '%test%' AND COALESCE(c.email,'') NOT LIKE '%e2e%' AND COALESCE(c.email,'') NOT LIKE '%example%'";
async function headquarters(db: DB, st: Record<string, string>, leads: Record<string, number>, money: Record<string, number>, work: Record<string, number>, claude: Record<string, number>) {
  const one = async (sql: string) => ((await db.prepare(sql).first<Record<string, number>>().catch(() => null)) ?? {}) as Record<string, number>;
  const v2 = await one("SELECT COUNT(*) AS n FROM pageviews WHERE at > datetime('now','-7 days')");
  const t = await one(`SELECT COUNT(*) AS n, SUM(t.status='done') AS done, SUM(t.status='failed') AS failed FROM tasks t JOIN clients c ON c.id = t.client_id WHERE t.at > datetime('now','-7 days') AND ${REAL_CLIENT}`);
  const c = await one(`SELECT COUNT(*) AS n FROM clients c WHERE c.created_at > datetime('now','-7 days') AND ${REAL_CLIENT}`);
  const m = await one("SELECT COALESCE(SUM(amount_uah),0) AS uah FROM payments WHERE status='ok' AND at >= date('now','-7 days')");
  const finished = (t.done || 0) + (t.failed || 0);
  const numbers = { visitors: v2.n || 0, tasks: t.n || 0, clients: c.n || 0, uah: Math.round(m.uah || 0), done_pct: finished ? Math.round(((t.done || 0) / finished) * 100) : null };
  const needs: { level: number; icon: string; text: string; go: string }[] = [];
  let trouble: { at?: string } | null = null;
  try { trouble = st.claude_trouble || st.claude_trouble_last ? JSON.parse(st.claude_trouble || st.claude_trouble_last) : null; } catch { /* ignore */ }
  if (trouble?.at && Date.now() - Date.parse(trouble.at) < 3 * 864e5) needs.push({ level: 1, icon: '🔋', text: 'Баланс Claude API закончился — клиенты получают ответы попроще. Пополните на console.anthropic.com', go: 'keys' });
  if (claude.questions) needs.push({ level: 1, icon: '❓', text: `${claude.questions} вопрос(ов) от Claude ждут «да / нет»`, go: 'claude' });
  if (leads.fresh) needs.push({ level: 2, icon: '🎯', text: `${leads.fresh} новых заявок без ответа`, go: 'leads' });
  if (t.failed) needs.push({ level: 2, icon: '⚠️', text: `${t.failed} задач VAX за неделю не получились — посмотрите, что пошло не так`, go: 'quality' });
  if (money.payouts_due) needs.push({ level: 2, icon: '💸', text: `${money.payouts_due} выплат партнёрам к оплате`, go: 'pay' });
  if (work.waiting) needs.push({ level: 3, icon: '✅', text: `${work.waiting} работ Claude ждут вашего «да»`, go: 'work' });
  needs.sort((a, b) => a.level - b.level);
  return { numbers, needs: needs.slice(0, 5), offers: hqOffers(st) };
}

// 27.11 CRM HQ block 3 «Что VAX сделает сам»: at most 3 offers with «Да / Нет». Only things that are safe and can be
// turned back in «🤖 Автопилот» (no money, prices or messages to people — those stay in worker/autonomy.ts as «never»).
// «Нет» hides an offer for 14 days.
const OFFERS: { id: string; key: string; icon: string; text: string; why: string }[] = [
  { id: 'digest', key: 'digest', icon: '☀️', text: 'Присылать вам сводку дня в 08:00', why: 'Одно сообщение утром — не нужно заходить в Штаб, чтобы понять, как дела.' },
  { id: 'auto_qc', key: 'auto_qc', icon: '🔍', text: 'Самому проверять переписку менеджеров с клиентами', why: 'Найду грубость, лишние обещания и забытые ответы — и покажу вам.' },
  { id: 'vax_learn', key: 'vax_learn', icon: '📚', text: 'Учиться на переписках каждую ночь', why: 'Ответы Vax станут точнее. Уроки видны в «Автопилоте», их можно поправить.' },
];
function offerNo(st: Record<string, string>): Record<string, string> { try { return JSON.parse(st.hq_offer_no || '{}'); } catch { return {}; } }
export function hqOffers(st: Record<string, string>) {
  const no = offerNo(st);
  return OFFERS.filter((o) => st[o.key] === '0' && !(no[o.id] && Date.now() - Date.parse(no[o.id]) < 14 * 864e5))
    .slice(0, 3).map(({ id, icon, text, why }) => ({ id, icon, text, why }));
}
async function answerOffer(db: DB, id: string, yes: boolean) {
  const o = OFFERS.find((x) => x.id === id);
  if (!o) return false;
  const put = (k: string, v: string) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').bind(k, v).run();
  if (yes) await put(o.key, '1');
  else {
    const st = await settings(db);
    await put('hq_offer_no', JSON.stringify({ ...offerNo(st), [id]: new Date().toISOString() }));
  }
  return true;
}

/** /api/admin, /api/admin/lead/<id>, /api/admin/partner/<id> */
export async function handleAdminApi(db: DB, request: Request, token: string | undefined, path: string, notify: Notify, ai?: AiBinding, card = false, keysEnv: Record<string, unknown> = {}): Promise<Response> {
  const who = await whoIs(db, request, token);
  if (who === 'need2fa') return json(401, { ok: false, need2fa: true });
  if (who === 'use_session') return json(401, { ok: false, use_session: true });
  if (!who) return json(401, { ok: false });
  const me = who;
  const bearer = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  // Second-factor settings (owner only): status, new recovery codes, on / off.
  if (path === '2fa' || path.startsWith('2fa/')) {
    if (me.role !== 'owner') return json(403, { ok: false });
    const F = await import('./hq2fa.js');
    const sess = /^[sk]_[a-f0-9]{48}$/.test(bearer);
    if (path === '2fa' && request.method === 'GET') return json(200, { ok: true, on: await F.twoFaOn(db), passed: sess && (await F.f2Passed(db, bearer)), codes_left: await F.codesLeft(db), session: sess });
    if (request.method !== 'POST') return json(405, { ok: false });
    if (!sess) return json(400, { ok: false, error: 'sign_in_with_session' });
    if (path === '2fa/codes') {
      if ((await F.twoFaOn(db)) && !(await F.f2Passed(db, bearer))) return json(401, { ok: false, need2fa: true });
      const codes = await F.newCodes(db);
      await notify('🔐 Штаб: созданы новые резервные коды входа (старые больше не действуют).').catch(() => {});
      return json(200, { ok: true, codes });
    }
    if (path === '2fa/on' || path === '2fa/off') {
      const r = await F.setOn(db, bearer, path === '2fa/on');
      if (r.ok) await notify(path === '2fa/on' ? '🔐 Штаб: второй фактор входа ВКЛЮЧЁН.' : '🔐 Штаб: второй фактор входа выключен.').catch(() => {});
      return json(r.ok ? 200 : 409, r);
    }
    return json(404, { ok: false });
  }
  const sec = sectionOf(path);
  if (!me.sections.includes(sec)) return json(403, { ok: false, error: 'section' });
  if (request.method !== 'GET' && !me.write && sec !== 'today') return json(403, { ok: false, error: 'read_only' });
  if (path === 'me') return json(200, { ok: true, me: { name: me.name, email: me.email, role: me.role, role_name: ROLES[me.role]?.name, sections: me.sections, write: me.write }, names: SECTION_NAMES });
  if (path === 'plan') return handlePlan(db, request);
  if (path === 'pulse') return json(200, { ok: true, ...(await pulse(db)) });
  // Audit A11 (27.11): how often Vax really finished a task, by type, and what it cost.
  if (path === 'quality') { const { taskStats } = await import('./tasklog.js'); const { usageState } = await import('./usage.js'); return json(200, { ok: true, ...(await taskStats(db, 7)), usage: await usageState(db) }); }
  if (path === 'assist') {
    const p = (await pulse(db)) as Record<string, Record<string, any>>;
    const b = request.method === 'POST' ? ((await request.json().catch(() => ({}))) as Record<string, unknown>) : {};
    const q = typeof b.q === 'string' ? b.q.trim() : '';
    if (!q) return json(200, { ok: true, tips: tipsFor(p, me), text: '' });
    // 20.11: the latest records, so the HQ can also FIND things («где заявка от Анны?»), and Claude for the answer.
    const rows = async (sql: string) => ((await db.prepare(sql).all().catch(() => ({ results: [] }))).results || []);
    const records = JSON.stringify({
      leads: await rows("SELECT id, created_at, name, interest, status, plan, substr(message, 1, 80) AS msg FROM leads ORDER BY id DESC LIMIT 40"),
      payments: await rows("SELECT i.id, i.at, i.amount, i.currency, i.status, substr(i.description, 1, 60) AS what, l.name FROM invoices i LEFT JOIN leads l ON l.id = i.lead_id ORDER BY i.id DESC LIMIT 20"),
      partners: await rows("SELECT id, name, created_at, code FROM partners ORDER BY id DESC LIMIT 20"),
      payouts: await rows("SELECT id, partner_id, amount_usd, status, created_at FROM payouts ORDER BY id DESC LIMIT 15"),
    }).slice(0, 14000);
    const claude = async (prompt: string) => {
      const v = (await db.prepare("SELECT value FROM settings WHERE key = 'anthropic_key'").first<{ value: string }>().catch(() => null))?.value;
      const key = v && token ? await openSealed(token, v).catch(() => null) : null;
      if (!key) return null;
      const h = await holdClaude(db, 'claude-sonnet-5-5', 0.25);
      if (!h) return null;
      const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify({ model: 'claude-sonnet-5-5', max_tokens: 700, messages: [{ role: 'user', content: prompt }] }) }).catch(() => null);
      await recordClaude(db, 'claude-sonnet-5-5', r, 'admin', h);
      const d = r?.ok ? ((await r.json().catch(() => null)) as { content?: { type: string; text?: string }[] } | null) : null;
      return (d?.content || []).filter((x) => x.type === 'text').map((x) => x.text).join('').trim() || null;
    };
    return json(200, { ok: true, tips: tipsFor(p, me), text: await assistAnswer(ai, p, me, q, { view: typeof b.view === 'string' ? b.view : '', screen: typeof b.screen === 'string' ? b.screen : '', records, claude }) });
  }
  if (path === 'staff' || path.startsWith('staff/')) return handleStaffAdmin(db, request, path.slice('staff'.length).replace(/^\//, ''), me, new URL(request.url).origin);
  if (path === '' && request.method === 'GET') return json(200, { ok: true, ...(await ownerOverview(db, notify)), payouts: await allPayouts(db), hq: HQ });
  // 📊 Экономика: live unit economics, editable costs, client referral review.
  if (path === 'economics' && request.method === 'GET') return json(200, { ok: true, ...(await economics(db)) });
  if (path === 'creem/reconcile' && request.method === 'GET') return json(200, { ok: true, ...(await (await import('./creem.js')).reconcile(db, new URL(request.url).searchParams.get('month') || new Date().toISOString().slice(0, 7))) });
  // VAXO AI Reserve Management: cash, AI spent, provider balances (confirmed vs estimated), open client limits, top-up plan.
  if (path === 'reserve' && request.method === 'GET') return json(200, { ok: true, ...(await (await import('./reserve.js')).reserveReport(db)), health: await (await import('./monitor.js')).health(db) });
  if ((path === 'reserve/balance' || path === 'reserve/topup') && request.method === 'POST') {
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const R = await import('./reserve.js');
    try {
      if (path === 'reserve/balance') await R.confirmBalance(db, String(b.provider), Number(b.usd), typeof b.expires === 'string' ? b.expires : null, typeof b.note === 'string' ? b.note : undefined);
      else await R.recordTopup(db, String(b.provider), Number(b.usd), typeof b.note === 'string' ? b.note : undefined, b.force === true);
    } catch (e) { return json(400, { ok: false, error: ['duplicate', 'month_cap'].includes((e as Error).message) ? (e as Error).message : 'provider_or_amount' }); }
    return json(200, { ok: true, ...(await R.reserveReport(db)) });
  }
  if (path === 'economics' && request.method === 'POST') return json(200, { ok: true, settings: await saveEconSettings(db, (await request.json().catch(() => ({}))) as Record<string, unknown>) });
  const refDecide = path.match(/^economics\/referral\/(\d+)$/);
  if (refDecide && request.method === 'POST') {
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    return json(200, { ok: await decideReferral(db, Number(refDecide[1]), !!b.approve) });
  }
  if (path === 'analytics' && request.method === 'GET') return json(200, { ok: true, ...(await analytics(db)) });
  if (path === 'autopilot' && request.method === 'GET') {
    const st = (await db.prepare('SELECT key, value FROM settings').all()).results;
    const digests = (await db.prepare('SELECT at, text FROM digests ORDER BY id DESC LIMIT 7').all()).results;
    return json(200, { ok: true, settings: st, digests });
  }
  if (path === 'autopilot/offer' && request.method === 'POST') {
    const b = (await request.json().catch(() => ({}))) as { id?: string; yes?: boolean };
    const ok = await answerOffer(db, String(b.id || ''), !!b.yes);
    return json(ok ? 200 : 400, { ok, offers: hqOffers(await settings(db)) });
  }
  if (path === 'autopilot' && request.method === 'POST') {
    const bc = (await request.clone().json().catch(() => ({}))) as Record<string, unknown>;
    if (typeof bc.vax_lessons === 'string') await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').bind('vax_lessons', bc.vax_lessons.slice(0, 3000)).run();
    if (typeof bc.friend_codes === 'string') await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').bind('friend_codes', bc.friend_codes.toUpperCase().replace(/[^A-Z0-9_,-]/g, '').slice(0, 200)).run();
    if (bc.ai_day_cap_usd !== undefined) {
      // 10.12: the owner changes the platform day cap by hand; every change is logged as an HQ event
      const v = Number(bc.ai_day_cap_usd);
      if (!(v > 0 && v <= 1000)) return json(400, { ok: false, error: 'ai_day_cap_usd: 0 < x <= 1000' });
      await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').bind('ai_day_cap_usd', String(v)).run();
      const mon = await import('./monitor.js');
      await mon.raise(db, 'ai_day_cap_set_' + Date.now(), 'info', `Дневной потолок ИИ изменён вручную: $${v}`, undefined, 'platform').catch(() => {});
      await mon.resolve(db, 'ai_day_cap').catch(() => {});
    }
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    for (const k of ['auto_publish', 'auto_approve', 'auto_qc', 'digest', 'ai_manager', 'email_replies', 'price_owner', 'vax_learn']) {
      if (b[k] !== undefined) await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').bind(k, b[k] ? '1' : '0').run();
    }
    return json(200, { ok: true });
  }
  // Tester mode: a fake client to walk the whole client path. Marked ТЕСТ, kept away from managers.
  if (path === 'test-lead' && request.method === 'POST') {
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const st = Object.fromEntries(((await db.prepare('SELECT key, value FROM settings').all()).results as { key: string; value: string }[]).map((x) => [x.key, x.value]));
    const code = (st.friend_codes || 'DIMA').split(',')[0].trim().toUpperCase();
    const room = newRoom();
    const res = (await db
      .prepare(`INSERT INTO leads (mode, name, contact, interest, message, lang, page, room, promo, status) VALUES ('request', ?, 'test@vaxo.test', 'single', ?, 'ru', 'test', ?, ?, 'test')`)
      .bind(b.friend ? 'ТЕСТ Друг' : 'ТЕСТ Клиент', 'Тестовая заявка владельца: пройти путь клиента', room, b.friend ? code : null)
      .run()) as { meta?: { last_row_id?: number } };
    const id = res?.meta?.last_row_id;
    if (id) await aiReply(db, ai, id, notify, { greet: true });
    return json(200, { ok: true, room, id });
  }
  if (path === 'test-lead/clear' && request.method === 'POST') {
    await db.prepare(`UPDATE leads SET status = 'archived' WHERE page = 'test'`).run();
    return json(200, { ok: true });
  }
  // 📋 Claude's work log: everything done, with previews; the owner can leave a note or a decision on any item.
  // Video factories (personal reels + Vaxo social): the Mac pushes a status snapshot (scripts/factory-sync.py) and picks up
  // the owner's button presses from here, then confirms — so every press visibly lands.
  if (path === 'factory' && request.method === 'GET') {
    const st = await settings(db);
    return json(200, { ok: true, status: st.factory_status ? JSON.parse(st.factory_status) : null, cmd: st.factory_cmd ? JSON.parse(st.factory_cmd) : null });
  }
  if (path === 'factory' && request.method === 'POST') {
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const cmd = String(b.cmd), target = String(b.target);
    if (!['pause', 'resume', 'go', 'login'].includes(cmd) || !['personal', 'vaxo'].includes(target)) return json(400, { ok: false });
    const v = JSON.stringify({ cmd, target, at: new Date().toISOString(), by: me.name, state: 'pending' });
    await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').bind('factory_cmd', v).run();
    return json(200, { ok: true });
  }
  // Test accounts for every role (Dmitry, 12.11): HQ opens any of them in one click, and each has a real password, so the
  // owner can also sign in to them from any browser without the HQ. Stored only here, shown only in the HQ.
  // HQ structure edited in place (Dmitry 15.11): order of tabs and blocks, hidden ones, own titles.
  // The Claude API key (16.11): the owner pastes it once in the HQ; checked with Anthropic, kept encrypted, never shown back.
  // The Google AI key for live voices (20.11): pasted once in the HQ, checked with Google, kept sealed, never shown back.
  // 03.12 «🔑 Ключи и подключения»: every key's state in one list (never the values) + «Проверить» with one tiny request.
  if (path === 'keys' && request.method === 'GET') {
    const { keyStatus } = await import('./keys.js');
    const check = new URL(request.url).searchParams.get('check');
    if (!check) return json(200, { ok: true, keys: keyStatus(await settings(db), keysEnv) });
    const sealed = async (k: string) => { const v = (await db.prepare('SELECT value FROM settings WHERE key = ?').bind(k).first<{ value: string }>().catch(() => null))?.value; return v && token ? await openSealed(token, v).catch(() => null) : null; };
    const env = (k: string) => (typeof keysEnv[k] === 'string' && (keysEnv[k] as string).trim()) || null;
    if (check === 'gemini') {
      const key = await sealed('gemini_key') || env('GEMINI_API_KEY'); // 10.12: HQ paste wins (as at runtime)
      if (!key) return json(200, { ok: false, error: 'no-key' });
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers: { 'x-goog-api-key': key } }).catch(() => null);
      // 10.12: which key is live — its last 4 characters (AI Studio shows the same) and where it comes from. Never more.
      return json(200, { ok: !!r?.ok, status: r?.status ?? 0, hint: '…' + key.slice(-4), src: (await sealed('gemini_key')) ? 'hq' : 'secret', text: r?.ok ? 'Google принял ключ.' : 'Google не принял ключ.' });
    }
    if (check === 'claude' || check === 'claude-test') {
      const key = check === 'claude' ? env('ANTHROPIC_API_KEY') || await sealed('anthropic_key') : await sealed('anthropic_key_test') || env('ANTHROPIC_KEY_TEST');
      if (!key) return json(200, { ok: false, error: 'no-key' });
      if (check === 'claude-test') {
        const r = await fetch('https://api.anthropic.com/v1/models', { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' } }).catch(() => null);
        return json(200, { ok: !!r?.ok, status: r?.status ?? 0, hint: '…' + key.slice(-4), src: (await sealed('anthropic_key_test')) ? 'hq' : 'secret', text: r?.ok ? 'Anthropic принял ключ.' : 'Anthropic не принял ключ.' });
      }
      // the main key: one tiny real answer proves both the key and the balance
      const h = await holdClaude(db, 'claude-haiku-5-5', 0.002);
      if (!h) return json(200, { ok: false, error: 'day_cap', text: 'Дневной лимит ИИ $5 исчерпан — проверка не запускалась.' });
      const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 5, messages: [{ role: 'user', content: 'Ответь одним словом: работает?' }] }) }).catch(() => null);
      await recordClaude(db, 'claude-haiku-5-5', r, 'admin', h);
      const d = r ? await r.json().catch(() => null) as { error?: { message?: string } } | null : null;
      const low = /credit|balance/i.test(d?.error?.message || '');
      return json(200, { ok: !!r?.ok, status: r?.status ?? 0, hint: '…' + key.slice(-4), src: env('ANTHROPIC_API_KEY') ? 'secret' : 'hq', text: r?.ok ? 'Ключ работает, на счёте есть деньги.' : low ? 'Ключ верный, но на счёте Anthropic нет денег — пополните console.anthropic.com → Billing.' : 'Anthropic не принял ключ.' });
    }
    return json(400, { ok: false, error: 'check' });
  }
  if (path === 'gemini-key') {
    const at = async () => (await db.prepare("SELECT value FROM settings WHERE key = 'gemini_key_at'").first<{ value: string }>().catch(() => null))?.value || null;
    if (request.method === 'POST') {
      if (me.role !== 'owner') return json(403, { ok: false });
      const key = String(((await request.json().catch(() => ({}))) as { key?: string }).key || '').trim();
      if (!/^(AIza[0-9A-Za-z_-]{30,}|AQ\.[0-9A-Za-z_.-]{30,})$/.test(key) || !token) return json(400, { ok: false, error: 'format' });
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers: { 'x-goog-api-key': key } }).catch(() => null);
      if (!r?.ok) return json(400, { ok: false, error: 'check' });
      const put = (k: string, v: string) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(k, v).run();
      await put('gemini_key', await seal(token, key));
      await put('gemini_key_at', new Date().toISOString());
      (await import('./tts.js')).forgetGeminiKey();
      await notify('🎙 Живые голоса VAXO подключены из Штаба.').catch(() => {});
      return json(200, { ok: true, at: await at() });
    }
    return json(200, { ok: true, at: await at(), env: typeof keysEnv.GEMINI_API_KEY === 'string' && !!keysEnv.GEMINI_API_KEY });
  }
  if (path === 'claude-key') {
    const at = async () => (await db.prepare("SELECT value FROM settings WHERE key = 'anthropic_key_at'").first<{ value: string }>().catch(() => null))?.value || null;
    if (request.method === 'POST') {
      if (me.role !== 'owner') return json(403, { ok: false });
      const body = (await request.json().catch(() => ({}))) as { key?: string; scope?: string };
      const key = String(body.key || '').trim();
      if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key) || !token) return json(400, { ok: false, error: 'format' });
      const r = await fetch('https://api.anthropic.com/v1/models', { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' } }).catch(() => null);
      if (!r?.ok) return json(400, { ok: false, error: 'check' });
      const put = (k: string, v: string) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(k, v).run();
      if (body.scope === 'test') {
        await put('anthropic_key_test', await seal(token, key));
        await put('anthropic_key_test_at', new Date().toISOString());
        return json(200, { ok: true, test: true });
      }
      await put('anthropic_key', await seal(token, key));
      await put('anthropic_key_at', new Date().toISOString());
      await notify('🤖 Claude API подключён из Штаба: клиенты теперь получают ответы Claude.').catch(() => {});
      return json(200, { ok: true, at: await at() });
    }
    // ?test=1: one tiny real request to Claude with the saved key — proves the key and the balance work.
    if (new URL(request.url).searchParams.get('test') === 'search' && token) {
      const v = (await db.prepare("SELECT value FROM settings WHERE key = 'anthropic_key'").first<{ value: string }>().catch(() => null))?.value;
      const key = v ? await openSealed(token, v).catch(() => null) : null;
      if (!key) return json(200, { ok: false, error: 'no-key' });
      const h = await holdClaude(db, 'claude-sonnet-5-5', 0.25);
      if (!h) return json(200, { ok: false, error: 'day_cap', text: 'Дневной лимит ИИ $5 исчерпан — проверка не запускалась.' });
      const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify({ model: 'claude-sonnet-5-5', max_tokens: 300, tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 1 }], messages: [{ role: 'user', content: 'Найди в интернете: какой сегодня курс доллара к гривне по НБУ? Ответ одной строкой.' }] }) }).catch(() => null);
      await recordClaude(db, 'claude-sonnet-5-5', r, 'admin', h);
      const d = r ? await r.json().catch(() => null) as any : null;
      return json(200, { ok: !!r?.ok, status: r?.status ?? 0, text: (d?.content || []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('').slice(0, 300), usage: d?.usage ?? null, error: d?.error?.message ?? null });
    }
    if (new URL(request.url).searchParams.get('test') === 'fetch' && token) {
      // 18.11: the link-reading tool, the same settings the workspace sends.
      const v = (await db.prepare("SELECT value FROM settings WHERE key = 'anthropic_key'").first<{ value: string }>().catch(() => null))?.value;
      const key = v ? await openSealed(token, v).catch(() => null) : null;
      if (!key) return json(200, { ok: false, error: 'no-key' });
      const h = await holdClaude(db, 'claude-sonnet-5-5', 0.25);
      if (!h) return json(200, { ok: false, error: 'day_cap', text: 'Дневной лимит ИИ $5 исчерпан — проверка не запускалась.' });
      const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify({ model: 'claude-sonnet-5-5', max_tokens: 300, tools: [{ type: 'web_fetch_20260209', name: 'web_fetch', max_uses: 3, max_content_tokens: 30000 }], messages: [{ role: 'user', content: 'Открой https://vaxogroup.com/ и одной строкой скажи, что написано в главном заголовке.' }] }) }).catch(() => null);
      await recordClaude(db, 'claude-sonnet-5-5', r, 'admin', h);
      const d = r ? await r.json().catch(() => null) as any : null;
      return json(200, { ok: !!r?.ok, status: r?.status ?? 0, text: (d?.content || []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('').slice(0, 300), usage: d?.usage ?? null, error: d?.error?.message ?? null });
    }
    if (new URL(request.url).searchParams.get('test') === '1' && token) {
      const v = (await db.prepare("SELECT value FROM settings WHERE key = 'anthropic_key'").first<{ value: string }>().catch(() => null))?.value;
      const key = v ? await openSealed(token, v).catch(() => null) : null;
      if (!key) return json(200, { ok: false, error: 'no-key' });
      const h = await holdClaude(db, 'claude-haiku-5-5', 0.002);
      if (!h) return json(200, { ok: false, error: 'day_cap', text: 'Дневной лимит ИИ $5 исчерпан — проверка не запускалась.' });
      const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 20, messages: [{ role: 'user', content: 'Ответь одним словом: работает?' }] }) }).catch(() => null);
      await recordClaude(db, 'claude-haiku-5-5', r, 'admin', h);
      const d = r ? await r.json().catch(() => null) as any : null;
      return json(200, { ok: !!r?.ok, status: r?.status ?? 0, reply: d?.content?.[0]?.text ?? null, error: d?.error?.message ?? null });
    }
    return json(200, { ok: true, at: await at() });
  }
  if (path === 'layout') {
    if (request.method === 'POST') {
      const raw = JSON.stringify((await request.json().catch(() => ({}))) ?? {}).slice(0, 20000);
      await db.prepare("INSERT INTO settings (key, value) VALUES ('hq_layout', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(raw).run();
      return json(200, { ok: true });
    }
    const v = (await db.prepare("SELECT value FROM settings WHERE key = 'hq_layout'").first<{ value: string }>().catch(() => null))?.value;
    return json(200, { ok: true, layout: v ? JSON.parse(v) : {} });
  }
  if (path === 'test-accounts' && request.method === 'GET') {
    return json(200, { ok: true, list: await ensureTestAccounts(db) });
  }
  // "Sign in as a client" for testing: a test client with a sample business, opened by a one-time 10-minute link.
  if (path === 'test-client' && request.method === 'POST') {
    const email = 'test-client@vaxogroup.com';
    await db.prepare("INSERT OR IGNORE INTO clients (email, name, lang, consent_at, email_verified_at) VALUES (?, 'Тестовый клиент', 'ru', datetime('now'), datetime('now'))").bind(email).run();
    const c = await db.prepare('SELECT id FROM clients WHERE email = ?').bind(email).first<{ id: number }>();
    if (!c) return json(500, { ok: false });
    const has = await db.prepare('SELECT id FROM biz WHERE owner_id = ?').bind(c.id).first<{ id: number }>().catch(() => null);
    if (!has) {
      const key = Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => x.toString(16).padStart(2, '0')).join('');
      await db.prepare("INSERT INTO biz (owner_id, name, domain, key, about) VALUES (?, 'Тестовая пекарня', 'example.com', ?, 'Пекарня: торты на заказ от $40, круассаны, кофе. Работаем 8:00–20:00, доставка по городу.')").bind(c.id, key).run().catch(() => {});
    }
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const roleWanted = String(b.kind || 'client');
    if (['free', 'ultra', 'manager', 'viewer'].includes(roleWanted)) {
      await ensureTestAccounts(db);
      const t = TEST_ROLES.find((x) => x.role === roleWanted)!;
      const cid = (await db.prepare('SELECT id FROM clients WHERE email = ?').bind(t.email).first<{ id: number }>())!.id;
      const k2 = rnd(16);
      await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').bind('test_login_' + k2, JSON.stringify({ kind: 'client', id: cid, exp: Date.now() + 10 * 60e3, lang: ['ru', 'ua', 'en'].includes(String(b.lang)) ? b.lang : 'ru' })).run();
      return json(200, { ok: true, url: `/api/me/as?k=${k2}` });
    }
    const kind = b.kind === 'partner' ? 'partner' : 'client';
    const hasLead = await db.prepare('SELECT id FROM leads WHERE client_id = ?').bind(c.id).first();
    if (!hasLead) {
      const room = Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => x.toString(16).padStart(2, '0')).join('');
      await db.prepare(`INSERT INTO leads (mode, name, contact, interest, message, lang, page, room, status, stage, progress, client_id) VALUES ('request', 'Тестовый клиент', ?, 'any', 'Сайт для пекарни с заказами онлайн (тестовый проект)', 'ru', 'test', ?, 'won', 'work', 45, ?)`).bind(email, room, c.id).run().catch(() => {});
    }
    let id = c.id;
    if (kind === 'partner') {
      // A test partner (no password: the hash can never match), signed in only through this link.
      await db.prepare("INSERT OR IGNORE INTO partners (email, name, pass_hash, salt, code) VALUES ('test-partner@vaxogroup.com', 'Тестовый партнёр', 'none', 'none', 'TESTPARTNER')").run();
      id = (await db.prepare("SELECT id FROM partners WHERE email = 'test-partner@vaxogroup.com'").first<{ id: number }>())!.id;
    }
    const k = Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, '0')).join('');
    await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').bind('test_login_' + k, JSON.stringify({ kind, id, exp: Date.now() + 10 * 60e3, lang: ['ru', 'ua', 'en'].includes(String(b.lang)) ? b.lang : 'ru' })).run();
    return json(200, { ok: true, url: `/api/me/as?k=${k}` });
  }
  // Audit C1 (27.11, Dmitry: «архивируй устаревшие пункты с возможностью восстановления»): a decision nobody took in 14 days
  // leaves «Ждёт вас» for the archive with a note; nothing is deleted and «Вернуть» brings it back.
  if (path === 'work/archive-old' && request.method === 'POST') return json(200, { ok: true, n: await archiveOldWork(db) });
  if (path === 'work' && request.method === 'GET') {
    const { results } = await db.prepare("SELECT * FROM claude_work WHERE status != 'archived' ORDER BY id DESC LIMIT 400").all();
    // The archive comes whole (it is small text), so anything in it can be found and brought back.
    const arch = (await db.prepare("SELECT * FROM claude_work WHERE status = 'archived' ORDER BY id DESC LIMIT 1000").all()).results;
    return json(200, { ok: true, items: [...results, ...arch] });
  }
  // 📨 Рассылки: everything that goes (or went) out — Claude's drafts waiting for a yes, approved and sent ones,
  // what Vax wrote to clients by itself, and Claude's questions to the owner.
  if (path === 'outbox' && request.method === 'GET') {
    const work = (await db.prepare(`SELECT id, at, kind, title, body, link, file, status, note FROM claude_work WHERE status IN ('waiting','approved','sent') ORDER BY id DESC LIMIT 600`).all()).results;
    const auto = (await db.prepare(`SELECT m.id, m.at, m.sender, m.text, l.id AS lead_id, COALESCE(l.name, l.contact) AS name FROM messages m JOIN leads l ON l.id = m.lead_id
      WHERE m.sender != 'client' AND m.kind = 'text' AND m.at > datetime('now','-60 days') AND COALESCE(l.page,'') != 'test' ORDER BY m.id DESC LIMIT 200`).all()).results;
    const asks = (await db.prepare(`SELECT id, at, kind, text, status FROM owner_chat WHERE sender = 'claude' AND at > datetime('now','-30 days') ORDER BY id DESC LIMIT 100`).all()).results;
    return json(200, { ok: true, work, auto, asks });
  }
  // One or many decisions at once: "yes" (approved → Claude sends it and marks it sent), "no", or back to waiting.
  if (path === 'work/bulk' && request.method === 'POST') {
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const ids = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter((n) => n > 0).slice(0, 500);
    const status = ['approved', 'rejected', 'waiting', 'done', 'archived'].includes(String(b.status)) ? String(b.status) : null;
    if (!ids.length || !status) return json(400, { ok: false });
    await db.prepare(`UPDATE claude_work SET status = ? WHERE id IN (${ids.map(() => '?').join(',')})`).bind(status, ...ids).run();
    if (status === 'approved' || status === 'rejected') {
      const verb = status === 'approved' ? 'ДА, можно отправлять/публиковать' : 'НЕТ, не отправлять';
      await db.prepare(`INSERT INTO owner_chat (sender, kind, text) VALUES ('owner', 'task', ?)`).bind(`Рассылки: ${verb} — работы #${ids.join(', #')}`.slice(0, 1900)).run();
    }
    return json(200, { ok: true, n: ids.length });
  }
  const wk = path.match(/^work\/(\d+)$/);
  if (wk && request.method === 'POST') {
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const note = typeof b.note === 'string' ? b.note.trim().slice(0, 1000) : null;
    const status = ['ready', 'waiting', 'approved', 'sent', 'rejected', 'done', 'archived'].includes(String(b.status)) ? String(b.status) : null;
    await db.prepare('UPDATE claude_work SET note = COALESCE(?, note), status = COALESCE(?, status) WHERE id = ?').bind(note, status, Number(wk[1])).run();
    if (note) await db.prepare(`INSERT INTO owner_chat (sender, kind, text) VALUES ('owner', 'task', ?)`).bind(`Комментарий к работе #${wk[1]}: ${note}`).run();
    return json(200, { ok: true });
  }
  if (path === 'claude' || path.startsWith('claude/')) return handleOwnerChat(db, ai, request, path.slice('claude'.length).replace(/^\//, ''), notify);
  // 🧾 Invoices: create/list/cancel; "paid" records the payment through Finance (taxes, cashback, Vax thanks the client).
  const ip = path.match(/^invoice\/(\d+)\/paid$/);
  if (ip && request.method === 'POST') return settleInvoice(db, ai, notify, Number(ip[1]), 'bank', request.url);
  if (path === 'invoice' || path.startsWith('invoice/')) return handleInvoiceAdmin(db, request, path.slice('invoice'.length).replace(/^\//, ''), new URL(request.url).origin, card);
  if (path === 'finance' || path.startsWith('finance/')) {
    const got = { id: 0 };
    const res = await handleFinanceAdmin(db, request, path.slice('finance'.length).replace(/^\//, ''), notify, (id) => { got.id = id; });
    if (got.id) await aiReply(db, ai, got.id, notify, { nudge: 'The team has just RECEIVED the client\'s payment. Thank them warmly in one or two sentences, say the payment arrived and what happens next (work starts / continues, next preview or step). No amounts unless they ask.' }).catch(() => false);
    return res;
  }
  if (path === 'terms-notice' && request.method === 'POST') return json(200, await termsNotice(db, (await request.json().catch(() => ({}))) as Record<string, unknown>));
  if (path === 'digest' && request.method === 'POST') return json(200, { ok: true, text: await makeDigest(db, ai) });
  // Partner Ledger (29.11): payout requests → approve → processing → paid (with proof) / failed; CSV registry for a batch.
  if (path === 'payout-requests' && request.method === 'GET') {
    const u = new URL(request.url), L = await import('./ledger.js');
    const list = await L.listRequests(db, { status: u.searchParams.get('status') || '', method: u.searchParams.get('method') || '', country: u.searchParams.get('country') || '' });
    if (u.searchParams.get('format') === 'csv') return new Response('﻿' + L.toCsv(list), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="vaxo-payouts-${new Date().toISOString().slice(0, 10)}.csv"` } });
    return json(200, { ok: true, list, rules: await L.payoutRules(db) });
  }
  const preq = path.match(/^payout-requests\/(\d+)$/);
  if (preq && request.method === 'POST') {
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const r = await (await import('./ledger.js')).moveRequest(db, Number(preq[1]), String(b.to) as never, { proof: typeof b.proof === 'string' ? b.proof.slice(0, 300) : undefined, note: typeof b.note === 'string' ? b.note.slice(0, 300) : undefined, confirm: b.confirm === true });
    return json(r.ok ? 200 : 400, r);
  }
  // The owner may pay a partner under the minimum when it is justified (e.g. the partner leaves the program).
  const psmall = path.match(/^partner\/(\d+)\/payout-small$/);
  if (psmall && request.method === 'POST') { const r = await (await import('./ledger.js')).requestPayout(db, Number(psmall[1]), 'owner-small-' + crypto.randomUUID(), { small: true }); return json(r.ok ? 200 : 400, r); }
  const pay = path.match(/^payout\/(\d+)$/);
  if (pay && request.method === 'POST') {
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    return json((await setPayout(db, Number(pay[1]), String(b.status))) ? 200 : 400, { ok: true });
  }
  const rp = path.match(/^lead\/(\d+)\/payment$/);
  if (rp && request.method === 'POST') {
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    return json((await addRenewal(db, Number(rp[1]), Math.round(Number(b.amount)))) ? 200 : 400, { ok: true });
  }
  const of = path.match(/^lead\/(\d+)\/offer$/);
  if (of && request.method === 'POST') {
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const counter = typeof b.counter === 'string' && b.counter.trim() ? b.counter.trim().slice(0, 60) : null;
    const choice = typeof b.choice === 'string' ? b.choice : b.accept === true ? 'a' : counter ? 'own' : 'n';
    const ok = await decideOffer(db, ai, Number(of[1]), choice, notify, counter);
    return json(200, { ok });
  }
  const ac = path.match(/^lead\/(\d+)\/ai$/);
  if (ac && request.method === 'POST') {
    await setAiState(db, Number(ac[1]), 'owner', (await request.json().catch(() => ({}))) as Record<string, unknown>);
    return json(200, { ok: true });
  }
  const mm = path.match(/^lead\/(\d+)\/msg$/);
  if (mm && request.method === 'POST') {
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const ok = await staffMessage(db, Number(mm[1]), 'owner', b);
    return json(ok ? 200 : 400, { ok });
  }
  const m = path.match(/^(lead|partner)\/(\d+)$/);
  if (!m) return json(404, { ok: false });
  const id = Number(m[2]);
  if (request.method === 'GET' && m[1] === 'lead') return json(200, { ok: true, ...(await ownerLead(db, id)) });
  if (request.method !== 'POST') return json(405, { ok: false });
  const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const ok = m[1] === 'lead' ? await ownerUpdateLead(db, id, b, notify) : await ownerUpdatePartner(db, id, b);
  return json(ok ? 200 : 400, { ok });
}

/** The Mac's video-factory link (scripts/factory-sync.py): POST /api/factory-sync with its own key (only the sha-256 is
 *  stored, settings.factory_key_hash). Saves the status snapshot, confirms an executed button press, returns the pending one. */
export async function handleFactorySync(db: DB, request: Request): Promise<Response> {
  if (request.method !== 'POST') return json(405, { ok: false });
  const bearer = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const st = await settings(db);
  const h = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(bearer))), (b) => b.toString(16).padStart(2, '0')).join('');
  if (!/^[a-f0-9]{48}$/.test(bearer) || !st.factory_key_hash || h !== st.factory_key_hash) return json(401, { ok: false });
  const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const put = (k: string, v: string) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').bind(k, v).run();
  if (b.status && typeof b.status === 'object') await put('factory_status', JSON.stringify(b.status).slice(0, 20000));
  let cmd = st.factory_cmd ? JSON.parse(st.factory_cmd) : null;
  if (b.ack && cmd && cmd.state === 'pending' && cmd.at === b.ack) {
    cmd = { ...cmd, state: 'done', done_at: new Date().toISOString() };
    await put('factory_cmd', JSON.stringify(cmd));
  }
  return json(200, { ok: true, cmd });
}

const TEST_ROLES: { role: string; email: string; name: string; plan: string | null; kind: 'client' | 'partner' }[] = [
  { role: 'free', email: 'test-free@vaxogroup.com', name: 'Тест: бесплатный', plan: null, kind: 'client' },
  { role: 'client', email: 'test-client@vaxogroup.com', name: 'Тестовый клиент', plan: 'care', kind: 'client' },
  { role: 'ultra', email: 'test-ultra@vaxogroup.com', name: 'Тест: Ультра', plan: 'pro', kind: 'client' },
  { role: 'manager', email: 'test-manager@vaxogroup.com', name: 'Тест: менеджер', plan: null, kind: 'client' },
  { role: 'viewer', email: 'test-viewer@vaxogroup.com', name: 'Тест: наблюдатель', plan: null, kind: 'client' },
  { role: 'partner', email: 'test-partner@vaxogroup.com', name: 'Тестовый партнёр', plan: null, kind: 'partner' },
];
const rnd = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => x.toString(16).padStart(2, '0')).join('');
const pass = () => 'Vx-' + Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');

/** Creates (once) a test account per role with a sample business, a paid plan where the role needs one, team seats for the
 *  manager and the viewer, and a real password. Returns the logins for the HQ. */
export async function ensureTestAccounts(db: DB) {
  const saved = (await db.prepare("SELECT value FROM settings WHERE key = 'test_accounts'").first<{ value: string }>().catch(() => null))?.value;
  const creds: Record<string, string> = saved ? JSON.parse(saved) : {};
  const { pbkdf2 } = await import('./cabinet.js');
  const { hashPassword } = await import('./partner.js');
  let ownerBiz: number | null = null;
  for (const t of TEST_ROLES) {
    const pw = creds[t.email] || pass();
    const salt = rnd(16);
    if (t.kind === 'partner') {
      await db.prepare("INSERT OR IGNORE INTO partners (email, name, pass_hash, salt, code) VALUES (?, ?, 'none', 'none', 'TESTPARTNER')").bind(t.email, t.name).run();
      if (!creds[t.email]) await db.prepare('UPDATE partners SET pass_hash = ?, salt = ? WHERE email = ?').bind(await hashPassword(pw, salt), salt, t.email).run();
    } else {
      await db.prepare("INSERT OR IGNORE INTO clients (email, name, lang, consent_at, email_verified_at) VALUES (?, ?, 'ru', datetime('now'), datetime('now'))").bind(t.email, t.name).run();
      const c = (await db.prepare('SELECT id FROM clients WHERE email = ?').bind(t.email).first<{ id: number }>())!;
      if (!creds[t.email]) await db.prepare('UPDATE clients SET pass_hash = ?, pass_salt = ? WHERE id = ?').bind(await pbkdf2(pw, salt), salt, c.id).run();
      if (t.plan) {
        let lead = await db.prepare('SELECT id FROM leads WHERE client_id = ? ORDER BY id LIMIT 1').bind(c.id).first<{ id: number }>();
        if (!lead) {
          await db.prepare(`INSERT INTO leads (mode, name, contact, interest, message, lang, page, room, status, client_id, plan) VALUES ('request', ?, ?, 'any', 'Test account', 'ru', 'test', ?, 'won', ?, ?)`).bind(t.name, t.email, rnd(12), c.id, t.plan).run();
          lead = await db.prepare('SELECT id FROM leads WHERE client_id = ? ORDER BY id LIMIT 1').bind(c.id).first<{ id: number }>();
        }
        await db.prepare("UPDATE leads SET plan = ?, page = 'test' WHERE id = ?").bind(t.plan, lead!.id).run();
        const paid = await db.prepare("SELECT 1 FROM invoices WHERE lead_id = ? AND status = 'paid' AND description LIKE 'Vaxo %subscription%'").bind(lead!.id).first();
        if (!paid) await db.prepare(`INSERT INTO invoices (number, token, lead_id, buyer, currency, amount, description, part, lang, due, status) VALUES (?, ?, ?, ?, 'USD', 0, 'Vaxo test subscription (no money)', 'other', 'ru', date('now'), 'paid')`).bind(`TEST-${c.id}-${rnd(3)}`, rnd(16), lead!.id, t.name).run();
      }
      if (t.role === 'client') ownerBiz = (await db.prepare('SELECT id FROM biz WHERE owner_id = ? ORDER BY id LIMIT 1').bind(c.id).first<{ id: number }>().catch(() => null))?.id ?? null;
    }
    creds[t.email] = pw;
  }
  // The manager and the viewer work in the test client's business.
  if (ownerBiz) for (const [email, role] of [['test-manager@vaxogroup.com', 'manager'], ['test-viewer@vaxogroup.com', 'viewer']]) {
    await db.prepare('INSERT OR IGNORE INTO biz_members (biz_id, email, role) VALUES (?, ?, ?)').bind(ownerBiz, email, role).run().catch(() => {});
  }
  await db.prepare("INSERT INTO settings (key, value) VALUES ('test_accounts', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(creds)).run();
  return TEST_ROLES.map((t) => ({ role: t.role, name: t.name, email: t.email, password: creds[t.email], login: t.kind === 'partner' ? '/ru/partner/' : '/ru/app/' }));
}

/** «Ждёт вас» older than 14 days → archive (status 'archived', note says when and why). Returns how many moved. */
export async function archiveOldWork(db: DB): Promise<number> {
  const r = await db.prepare(`UPDATE claude_work SET status = 'archived', note = TRIM(COALESCE(note, '') || ' [архив ' || date('now') || ': без решения 14 дней]') WHERE status = 'waiting' AND at < datetime('now', '-14 day')`).run();
  return Number((r as { meta?: { changes?: number } })?.meta?.changes ?? 0);
}
