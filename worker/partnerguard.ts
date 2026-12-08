// Partner guard (Решение 79, Дмитрий 08.12: «всё автоматизировано, без участия людей, лишь точечно ко мне»; «партнёры
// должны понимать, в чём проблема»; «где ситуация поправима — пусть партнёр её поправит и всё само вернётся»).
//
// Every case gets a verdict the partner sees in the cabinet (what happened, what it means, what to do) and an automatic
// way back. Only two cases reach the owner (Telegram buttons), because only they may mean fraud that needs a person:
//   • DEBT (fixable by the partner, fully automatic): a client refunded AFTER Creem paid the commission → the commission
//     becomes a debt. New sales by the partner's link go without Creem's code and each one counts its commission against
//     the debt (status 'offset'); when the debt is covered, the code returns by itself. Nothing is charged to anyone.
//   • PAUSE 14 days (automatic, re-checked): low-quality traffic, repeated blocked purchases (self-purchase, one IP,
//     throwaway mail), a refund share far above normal. After 14 days the pattern is checked again: gone → back to
//     normal by itself; still there → another 14 days.
//   • OWNER REVIEW (the only cases for Dmitry): chargebacks (bank disputes) or repeated late refunds (3 in 90 days) —
//     new sales pause until he presses «Снять паузу» / «Оставить» / «Заблокировать». No answer → the pause stays.
// Earned commissions and renewals Creem already pays are never touched.
import type { DB } from './partner.js';
import { GATE } from './affgate.js';
import { ownerButtons } from './telegram.js';
import type { Notify } from './deals.js';

export const GUARD = { attempts: 3, attemptDays: 30, minSignups: 20, ipShare: 0.4, pauseDays: 14, repeatLate: 3, repeatDays: 90 };

export async function ensureGuard(db: DB) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS partner_guard (partner_id INTEGER PRIMARY KEY, state TEXT NOT NULL DEFAULT 'ok', reason TEXT,
    since TEXT, reset_at TEXT, notified_at TEXT, decided TEXT, decided_at TEXT)`).run();
  await db.prepare(`ALTER TABLE partner_guard ADD COLUMN kind TEXT`).run().catch(() => {});
  await db.prepare(`ALTER TABLE partner_guard ADD COLUMN until TEXT`).run().catch(() => {});
}

export type Signals = { late: number; chargebacks: number; sales: number; reversed: number; attempts: number; signups?: number; ips?: number };
export type VerdictKind = 'chargebacks' | 'repeat_late' | 'refund_share' | 'traffic' | 'attempts';
export type Verdict = { kind: VerdictKind; owner: boolean; why: string };

/** Pure: which pattern (if any) stops this partner's new commissions. Unit-tested. */
export function guardReason(s: Signals): Verdict | null {
  if (s.chargebacks >= GATE.maxChargebacks) return { kind: 'chargebacks', owner: true, why: `${s.chargebacks} chargebacks on the partner's clients` };
  if (s.late >= GUARD.repeatLate) return { kind: 'repeat_late', owner: true, why: `${s.late} refunds after Creem already paid the commission in ${GUARD.repeatDays} days` };
  if ((s.signups || 0) >= GUARD.minSignups && (s.ips || 0) / (s.signups || 1) < GUARD.ipShare) return { kind: 'traffic', owner: false, why: `low-quality traffic: ${s.signups} sign-ups from only ${s.ips} addresses in ${GUARD.attemptDays} days` };
  if (s.attempts >= GUARD.attempts) return { kind: 'attempts', owner: false, why: `${s.attempts} blocked attempts in ${GUARD.attemptDays} days (self-purchase / one IP / throwaway e-mail)` };
  if (s.sales >= GATE.minSales && s.reversed / s.sales > GATE.maxReversed) return { kind: 'refund_share', owner: false, why: `refund share ${Math.round((100 * s.reversed) / s.sales)}% of ${s.sales} sales` };
  return null;
}

/** Pure: what is left of the debt. lost = commissions Creem paid on later-refunded sales, offset = commissions of sales
 *  that went toward the debt, settled = paid back directly. Unit-tested. */
export function debtLeft(lost: number, offset: number, settled = 0): number {
  return Math.max(0, Math.round((Math.abs(lost) - Math.abs(offset) - Math.abs(settled)) * 100) / 100);
}

export async function partnerDebt(db: DB, pid: number): Promise<{ debt: number; lost: number; offset: number }> {
  const r = await db.prepare(`SELECT COALESCE(SUM(CASE WHEN status = 'creem_lost' THEN amount_usd END), 0) AS lost,
      COALESCE(SUM(CASE WHEN status = 'offset' THEN amount_usd END), 0) AS offset, COALESCE(SUM(CASE WHEN status = 'settled' THEN amount_usd END), 0) AS settled
      FROM payouts WHERE partner_id = ?`).bind(pid).first<{ lost: number; offset: number; settled: number }>().catch(() => null);
  const lost = Math.abs(r?.lost ?? 0), offset = Math.abs(r?.offset ?? 0);
  return { debt: debtLeft(lost, offset, r?.settled ?? 0), lost, offset };
}

/** The partner's signals, counted only after the last reset (owner's «Снять паузу» or an automatic lift). */
export async function signals(db: DB, pid: number, resetAt: string | null): Promise<Signals> {
  const since = resetAt || '1970-01-01';
  const one = async (sql: string, ...b: unknown[]) => (await db.prepare(sql).bind(...b).first<{ n: number }>().catch(() => null))?.n ?? 0;
  const late = await one(`SELECT COUNT(DISTINCT lead_id) AS n FROM payouts WHERE partner_id = ? AND status = 'creem_lost' AND created_at > ? AND created_at > datetime('now', ?)`, pid, since, `-${GUARD.repeatDays} day`);
  const sales = await one(`SELECT COUNT(*) AS n FROM payouts WHERE partner_id = ? AND amount_usd > 0 AND created_at > ?`, pid, since);
  const rev = await one(`SELECT COUNT(*) AS n FROM payouts WHERE partner_id = ? AND amount_usd > 0 AND status = 'cancelled' AND created_at > ?`, pid, since);
  const chargebacks = await one(`SELECT COUNT(*) AS n FROM pay_events e JOIN referrals r ON r.lead_id = e.lead_id WHERE r.referrer_partner_id = ? AND e.type LIKE 'dispute%' AND e.at > ?`, pid, since);
  const attempts = await one(`SELECT COUNT(*) AS n FROM creem_codes WHERE partner_id = ? AND code IS NULL AND (reason LIKE 'self-referral%' OR reason LIKE '%from one IP%' OR reason = 'disposable e-mail') AND at > ? AND at > datetime('now', ?)`, pid, since, `-${GUARD.attemptDays} day`);
  const tr = await db.prepare(`SELECT COUNT(*) AS n, COUNT(DISTINCT ip_hash) AS ips FROM referrals WHERE referrer_partner_id = ? AND kind = 'partner' AND at > ? AND at > datetime('now', ?)`).bind(pid, since, `-${GUARD.attemptDays} day`).first<{ n: number; ips: number }>().catch(() => null);
  return { late, chargebacks, sales, reversed: rev, attempts, signups: tr?.n ?? 0, ips: tr?.ips ?? 0 };
}

export type GuardView = { state: 'ok' | 'debt' | 'paused' | 'review' | 'blocked'; kind?: string | null; until?: string | null; debt: number; lost: number; offset: number };

/** What the checkout filter and the partner's cabinet see. */
export async function guardState(db: DB, pid: number): Promise<{ paused: string | null; resetAt: string | null; view: GuardView }> {
  await ensureGuard(db);
  const g = await db.prepare('SELECT state, kind, reason, reset_at, until FROM partner_guard WHERE partner_id = ?').bind(pid)
    .first<{ state: string; kind: string | null; reason: string | null; reset_at: string | null; until: string | null }>();
  const d = await partnerDebt(db, pid);
  const st = (g?.state || 'ok') as GuardView['state'];
  const paused = st === 'paused' || st === 'review' || st === 'blocked' ? g?.reason || st : null;
  const view: GuardView = { state: paused ? st : d.debt > 0 ? 'debt' : 'ok', kind: g?.kind ?? null, until: g?.until ?? null, ...d };
  return { paused, resetAt: g?.reset_at ?? null, view };
}

/** Hourly: lift pauses whose pattern is gone, pause new patterns, ask the owner only about chargebacks / repeats. */
export async function guardSweep(db: DB, notify: Notify): Promise<string> {
  await ensureGuard(db);
  const { results } = await db.prepare(`SELECT DISTINCT partner_id AS id FROM payouts UNION SELECT DISTINCT partner_id FROM creem_codes WHERE partner_id IS NOT NULL UNION SELECT DISTINCT referrer_partner_id FROM referrals WHERE referrer_partner_id IS NOT NULL AND at > datetime('now', '-30 day')`).all<{ id: number }>().catch(() => ({ results: [] as { id: number }[] }));
  let paused = 0, lifted = 0, asked = 0;
  for (const { id } of results) {
    if (!id) continue;
    const g = await db.prepare(`SELECT state, reset_at, until, until <= datetime('now') AS due FROM partner_guard WHERE partner_id = ?`).bind(id).first<{ state: string; reset_at: string | null; until: string | null; due: number }>();
    if (g?.state === 'blocked' || g?.state === 'review') continue; // waits for the owner (the pause holds meanwhile)
    if (g?.state === 'paused') {
      if (!g.due) continue;
      // 14 days are over: look again at the recent window only
      const again = guardReason(await signals(db, id, null));
      if (again && !again.owner) { await db.prepare(`UPDATE partner_guard SET until = datetime('now', ?), reason = ?, kind = ? WHERE partner_id = ?`).bind(`+${GUARD.pauseDays} day`, again.why, again.kind, id).run(); continue; }
      if (!again) { await db.prepare(`UPDATE partner_guard SET state = 'ok', kind = NULL, until = NULL, reset_at = datetime('now'), decided = 'auto-lifted', decided_at = datetime('now') WHERE partner_id = ?`).bind(id).run(); lifted++; continue; }
    }
    const v = guardReason(await signals(db, id, g?.reset_at ?? null));
    if (!v) continue;
    await db.prepare(`INSERT INTO partner_guard (partner_id, state, kind, reason, since, until) VALUES (?, ?, ?, ?, datetime('now'), ?)
      ON CONFLICT (partner_id) DO UPDATE SET state = excluded.state, kind = excluded.kind, reason = excluded.reason, since = excluded.since, until = excluded.until, notified_at = NULL, decided = NULL, decided_at = NULL`)
      .bind(id, v.owner ? 'review' : 'paused', v.kind, v.why, v.owner ? null : new Date(Date.now() + GUARD.pauseDays * 864e5).toISOString().slice(0, 19).replace('T', ' ')).run();
    paused++;
    if (!v.owner) continue; // automatic: the partner sees the verdict in the cabinet, nobody else has to act
    const p = await db.prepare('SELECT name, email FROM partners WHERE id = ?').bind(id).first<{ name: string | null; email: string }>().catch(() => null);
    const who = `${p?.name || 'партнёр'} (#${id}${p?.email ? ', ' + p.email : ''})`;
    const text = `🛡 Нужно ваше решение: партнёр ${who}.\nЧто случилось: ${ruReason(v.why)}.\n\nЕго новые продажи уже идут без процента (автоматически). Уже заработанное и продления не трогаются.\nЕсли ничего не нажимать, пауза остаётся.`;
    const sent = await ownerButtons(text, [[{ text: '✅ Снять паузу', callback_data: `pg:${id}:u` }, { text: '⏸ Оставить', callback_data: `pg:${id}:k` }], [{ text: '⛔ Заблокировать', callback_data: `pg:${id}:b` }]]);
    if (!sent) await notify(text + '\n\nРешение: Штаб → Партнёры.');
    await db.prepare(`UPDATE partner_guard SET notified_at = datetime('now') WHERE partner_id = ?`).bind(id).run();
    asked++;
  }
  return `checked ${results.length}, paused ${paused}, lifted ${lifted}, asked owner ${asked}`;
}

/** The owner's button: u = lift the pause (counting starts afresh), k = keep it, b = block for good. */
export async function guardDecision(db: DB, pid: number, choice: 'u' | 'k' | 'b'): Promise<string> {
  await ensureGuard(db);
  if (choice === 'u') await db.prepare(`UPDATE partner_guard SET state = 'ok', kind = NULL, until = NULL, reset_at = datetime('now'), decided = 'lifted', decided_at = datetime('now') WHERE partner_id = ?`).bind(pid).run();
  else if (choice === 'k') await db.prepare(`UPDATE partner_guard SET decided = 'kept', decided_at = datetime('now') WHERE partner_id = ?`).bind(pid).run();
  else {
    await db.prepare(`UPDATE partner_guard SET state = 'blocked', decided = 'blocked', decided_at = datetime('now') WHERE partner_id = ?`).bind(pid).run();
    await db.prepare(`UPDATE partners SET strikes = MAX(COALESCE(strikes, 0), ?) WHERE id = ?`).bind(GATE.strikes, pid).run().catch(() => {});
  }
  return { u: '✅ Пауза снята', k: '⏸ Пауза остаётся', b: '⛔ Партнёр заблокирован' }[choice];
}

function ruReason(why: string): string {
  return why
    .replace(/(\d+) chargebacks on the partner's clients/, '$1 оспаривания платежа в банке (чарджбэка) у его клиентов')
    .replace(/(\d+) refunds after Creem already paid the commission in (\d+) days/, '$1 возврата денег за $2 дней уже после того, как Creem выплатил ему процент')
    .replace(/refund share (\d+)% of (\d+) sales/, 'возвраты — $1% из $2 продаж')
    .replace(/low-quality traffic: (\d+) sign-ups from only (\d+) addresses in (\d+) days/, 'некачественный трафик: $1 регистраций всего с $2 адресов за $3 дней')
    .replace(/(\d+) blocked attempts in (\d+) days \(self-purchase \/ one IP \/ throwaway e-mail\)/, '$1 подозрительные покупки за $2 дней');
}
