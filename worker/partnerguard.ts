// Partner guard (Решение 79, Дмитрий 08.12: «всё автоматизировано по процессам без участия людей, лишь точечно
// обращаясь ко мне»). The checkout filter (affgate.ts) already decides sale by sale whether a partner's Creem code goes
// in. This module watches PATTERNS across a partner's sales and acts on its own:
//   • a pattern shows up → the partner is paused at once (new sales carry no code), nobody has to do anything;
//   • the owner gets ONE Telegram message with buttons: «Снять паузу» / «Оставить паузу» / «Заблокировать»;
//   • no answer → the pause simply stays (the safe default). Earned commissions and renewals are never touched.
// Patterns: refunds after Creem already paid the commission, chargebacks, a high refund share, repeated blocked
// attempts (self-purchase, one IP under many e-mails, throwaway mailboxes). «Снять паузу» starts counting afresh.
import type { DB } from './partner.js';
import { GATE } from './affgate.js';
import { ownerButtons } from './telegram.js';
import type { Notify } from './deals.js';

// traffic: ≥ minSignups sign-ups by the partner's link in 30 days, but from fewer than ipShare of distinct addresses →
// a click farm / bots / one person under many e-mails (Дмитрий 08.12: «защититься от кидков и некачественного трафика»)
export const GUARD = { attempts: 3, attemptDays: 30, minSignups: 20, ipShare: 0.4 };

export async function ensureGuard(db: DB) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS partner_guard (partner_id INTEGER PRIMARY KEY, state TEXT NOT NULL DEFAULT 'ok', reason TEXT,
    since TEXT, reset_at TEXT, notified_at TEXT, decided TEXT, decided_at TEXT)`).run();
}

export type Signals = { late: number; chargebacks: number; sales: number; reversed: number; attempts: number; signups?: number; ips?: number };

/** Pure: which pattern (if any) pauses this partner. Unit-tested. */
export function guardReason(s: Signals): string | null {
  if (s.chargebacks >= GATE.maxChargebacks) return `${s.chargebacks} chargebacks on the partner's clients`;
  if (s.late >= GATE.maxLate) return `${s.late} refunds after Creem already paid the commission`;
  if (s.sales >= GATE.minSales && s.reversed / s.sales > GATE.maxReversed) return `refund share ${Math.round((100 * s.reversed) / s.sales)}% of ${s.sales} sales`;
  if ((s.signups || 0) >= GUARD.minSignups && (s.ips || 0) / (s.signups || 1) < GUARD.ipShare) return `low-quality traffic: ${s.signups} sign-ups from only ${s.ips} addresses in ${GUARD.attemptDays} days`;
  if (s.attempts >= GUARD.attempts) return `${s.attempts} blocked attempts in ${GUARD.attemptDays} days (self-purchase / one IP / throwaway e-mail)`;
  return null;
}

/** The partner's signals, counted only after the owner's last «Снять паузу». */
export async function signals(db: DB, pid: number, resetAt: string | null): Promise<Signals> {
  const since = resetAt || '1970-01-01';
  const one = async (sql: string, ...b: unknown[]) => (await db.prepare(sql).bind(...b).first<{ n: number }>().catch(() => null))?.n ?? 0;
  const late = await one(`SELECT COUNT(DISTINCT lead_id) AS n FROM payouts WHERE partner_id = ? AND status = 'creem_lost' AND created_at > ?`, pid, since);
  const sales = await one(`SELECT COUNT(*) AS n FROM payouts WHERE partner_id = ? AND amount_usd > 0 AND created_at > ?`, pid, since);
  const rev = await one(`SELECT COUNT(*) AS n FROM payouts WHERE partner_id = ? AND amount_usd > 0 AND status = 'cancelled' AND created_at > ?`, pid, since);
  const chargebacks = await one(`SELECT COUNT(*) AS n FROM pay_events e JOIN referrals r ON r.lead_id = e.lead_id WHERE r.referrer_partner_id = ? AND e.type LIKE 'dispute%' AND e.at > ?`, pid, since);
  const attempts = await one(`SELECT COUNT(*) AS n FROM creem_codes WHERE partner_id = ? AND code IS NULL AND (reason LIKE 'self-referral%' OR reason LIKE '%from one IP%' OR reason = 'disposable e-mail') AND at > ? AND at > datetime('now', ?)`, pid, since, `-${GUARD.attemptDays} day`);
  const tr = await db.prepare(`SELECT COUNT(*) AS n, COUNT(DISTINCT ip_hash) AS ips FROM referrals WHERE referrer_partner_id = ? AND kind = 'partner' AND at > ? AND at > datetime('now', ?)`).bind(pid, since, `-${GUARD.attemptDays} day`).first<{ n: number; ips: number }>().catch(() => null);
  return { late, chargebacks, sales, reversed: rev + late, attempts, signups: tr?.n ?? 0, ips: tr?.ips ?? 0 };
}

/** Used by the checkout filter: is this partner paused right now (and why)? */
export async function guardState(db: DB, pid: number): Promise<{ paused: string | null; resetAt: string | null }> {
  await ensureGuard(db);
  const g = await db.prepare('SELECT state, reason, reset_at FROM partner_guard WHERE partner_id = ?').bind(pid).first<{ state: string; reason: string | null; reset_at: string | null }>();
  return { paused: g?.state === 'paused' ? g.reason || 'paused' : null, resetAt: g?.reset_at ?? null };
}

/** Hourly: check every partner with activity; pause new patterns and ask the owner once. */
export async function guardSweep(db: DB, notify: Notify): Promise<string> {
  await ensureGuard(db);
  const { results } = await db.prepare(`SELECT DISTINCT partner_id AS id FROM payouts UNION SELECT DISTINCT partner_id FROM creem_codes WHERE partner_id IS NOT NULL UNION SELECT DISTINCT referrer_partner_id FROM referrals WHERE referrer_partner_id IS NOT NULL AND at > datetime('now', '-30 day')`).all<{ id: number }>().catch(() => ({ results: [] as { id: number }[] }));
  let paused = 0;
  for (const { id } of results) {
    const g = await db.prepare('SELECT state, reset_at FROM partner_guard WHERE partner_id = ?').bind(id).first<{ state: string; reset_at: string | null }>();
    if (g?.state === 'paused' || g?.state === 'blocked') continue;
    const why = guardReason(await signals(db, id, g?.reset_at ?? null));
    if (!why) continue;
    await db.prepare(`INSERT INTO partner_guard (partner_id, state, reason, since) VALUES (?, 'paused', ?, datetime('now'))
      ON CONFLICT (partner_id) DO UPDATE SET state = 'paused', reason = excluded.reason, since = excluded.since, notified_at = NULL, decided = NULL, decided_at = NULL`).bind(id, why).run();
    const p = await db.prepare('SELECT name, email FROM partners WHERE id = ?').bind(id).first<{ name: string | null; email: string }>().catch(() => null);
    const who = `${p?.name || 'партнёр'} (#${id}${p?.email ? ', ' + p.email : ''})`;
    const text = `🛡 Партнёр ${who} поставлен на паузу автоматически.\nПричина: ${ruReason(why)}.\n\nЧто это значит: его новые продажи идут без партнёрского кода — комиссии за них нет. Уже заработанное и продления его клиентов не трогаются.\nЕсли ничего не нажимать, пауза остаётся.`;
    const sent = await ownerButtons(text, [[{ text: '✅ Снять паузу', callback_data: `pg:${id}:u` }, { text: '⏸ Оставить', callback_data: `pg:${id}:k` }], [{ text: '⛔ Заблокировать', callback_data: `pg:${id}:b` }]]);
    if (!sent) await notify(text + '\n\nРешение: Штаб → Партнёры.');
    await db.prepare(`UPDATE partner_guard SET notified_at = datetime('now') WHERE partner_id = ?`).bind(id).run();
    paused++;
  }
  return `checked ${results.length}, paused ${paused}`;
}

/** The owner's button: u = lift the pause (counting starts afresh), k = keep it, b = block for good. */
export async function guardDecision(db: DB, pid: number, choice: 'u' | 'k' | 'b'): Promise<string> {
  await ensureGuard(db);
  if (choice === 'u') await db.prepare(`UPDATE partner_guard SET state = 'ok', reset_at = datetime('now'), decided = 'lifted', decided_at = datetime('now') WHERE partner_id = ?`).bind(pid).run();
  else if (choice === 'k') await db.prepare(`UPDATE partner_guard SET decided = 'kept', decided_at = datetime('now') WHERE partner_id = ?`).bind(pid).run();
  else {
    await db.prepare(`UPDATE partner_guard SET state = 'blocked', decided = 'blocked', decided_at = datetime('now') WHERE partner_id = ?`).bind(pid).run();
    await db.prepare(`UPDATE partners SET strikes = MAX(COALESCE(strikes, 0), ?) WHERE id = ?`).bind(GATE.strikes, pid).run().catch(() => {});
  }
  return { u: '✅ Пауза снята', k: '⏸ Пауза остаётся', b: '⛔ Партнёр заблокирован' }[choice];
}

function ruReason(why: string): string {
  return why
    .replace(/(\d+) chargebacks on the partner's clients/, '$1 оспаривания платежа (чарджбэка) у его клиентов')
    .replace(/(\d+) refunds after Creem already paid the commission/, '$1 возврата денег уже после того, как Creem выплатил ему комиссию')
    .replace(/refund share (\d+)% of (\d+) sales/, 'возвраты — $1% из $2 продаж')
    .replace(/low-quality traffic: (\d+) sign-ups from only (\d+) addresses in (\d+) days/, 'некачественный трафик: $1 регистраций по его ссылке всего с $2 адресов за $3 дней (похоже на ботов или накрутку)')
    .replace(/(\d+) blocked attempts in (\d+) days \(self-purchase \/ one IP \/ throwaway e-mail\)/, '$1 подозрительные покупки за $2 дней (покупка самому себе, много почт с одного адреса, одноразовая почта)');
}
