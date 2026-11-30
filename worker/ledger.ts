// Partner Ledger (29.11): what VAXO owes each partner, and the manual / semi-automatic payout flow.
// Commission rows live in `payouts` (created by payouts.ts); a payout request groups the partner's available rows.
// States of one commission row (derived, never stored twice):
//   pending   — earned, the hold (refund window, statutory period, sanctions review) has not passed yet
//   available — free to request
//   requested / approved / processing — inside an open payout request
//   paid      — the transfer is confirmed (proof attached to the request)
//   failed    — the request failed; the rows return to available
//   reversed  — cancelled by a refund / chargeback, or a negative clawback line offsetting a paid one
// Money rules: nothing is lost under the minimum (it carries over); a row can sit in one open request only (the claim is
// one UPDATE … WHERE request_id IS NULL, so two clicks never pay twice); the amount and rate are never changed here.
import type { DB } from './partner.js';
import { holdDaysFor } from './payouts.js';

export type RowState = 'pending' | 'available' | 'requested' | 'approved' | 'processing' | 'paid' | 'failed' | 'reversed';
export type ReqStatus = 'requested' | 'approved' | 'processing' | 'paid' | 'failed';
const OPEN: ReqStatus[] = ['requested', 'approved', 'processing'];

const ready = new WeakSet<object>();
export async function ensureLedger(db: DB) {
  if (ready.has(db as object)) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS payout_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, partner_id INTEGER NOT NULL,
    amount_usd REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'requested', method TEXT, account_hash TEXT, op TEXT UNIQUE,
    proof TEXT, note TEXT, small INTEGER DEFAULT 0, created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')))`).run();
  await db.prepare(`ALTER TABLE payouts ADD COLUMN request_id INTEGER`).run().catch(() => {}); // already there
  await db.prepare(`CREATE INDEX IF NOT EXISTS payouts_req ON payouts(request_id)`).run().catch(() => {});
  ready.add(db as object);
}

/** Owner settings (admin → settings), never hard-coded: minimum $20 (Dmitry 29.11), large-payout confirmation, paused ways. */
/** Payout rules. Own USDT payouts are paused by default since 30.11.2026 (owner brief) until the law is confirmed. */
export async function payoutRules(db: DB) {
  const get = async (k: string) => (await db.prepare('SELECT value FROM settings WHERE key = ?').bind(k).first<{ value: string }>().catch(() => null))?.value;
  const num = (v: string | undefined, d: number) => (v != null && Number.isFinite(Number(v)) ? Number(v) : d);
  return {
    min: num(await get('payout_min_usd'), 20),
    confirmAbove: num(await get('payout_confirm_usd'), 500),
    paused: ((await get('payout_methods_paused')) ?? 'usdt').split(',').map((x) => x.trim()).filter(Boolean),
    schedule: (await get('payout_schedule')) || 'weekly',
  };
}

type Row = { id: number; amount_usd: number; status: string; created_at: string; request_id: number | null; lead_id: number; country: string | null; req_status: string | null; held: number };
const r2 = (x: number) => Math.round(x * 100) / 100;

export function rowState(x: Pick<Row, 'amount_usd' | 'status' | 'created_at' | 'request_id' | 'country' | 'req_status' | 'held'>, now = Date.now()): RowState {
  if (x.status === 'cancelled') return 'reversed';
  if (x.status === 'paid') return 'paid';
  if (x.amount_usd < 0) return x.request_id && x.req_status && OPEN.includes(x.req_status as ReqStatus) ? (x.req_status as RowState) : 'reversed';
  if (x.request_id && x.req_status && OPEN.includes(x.req_status as ReqStatus)) return x.req_status as RowState;
  if (x.held) return 'pending';
  const at = Date.parse(x.created_at.replace(' ', 'T') + 'Z');
  return at <= now - holdDaysFor(x.country) * 864e5 ? 'available' : 'pending';
}

async function rows(db: DB, partnerId: number): Promise<Row[]> {
  await ensureLedger(db);
  return ((await db.prepare(`SELECT p.id, p.amount_usd, p.status, p.created_at, p.request_id, p.lead_id, l.country, r.status AS req_status,
      (SELECT COUNT(*) FROM settings s WHERE s.key = 'geo_hold_' || p.lead_id) AS held
    FROM payouts p LEFT JOIN leads l ON l.id = p.lead_id LEFT JOIN payout_requests r ON r.id = p.request_id
    WHERE p.partner_id = ? ORDER BY p.id`).bind(partnerId).all<Row>()).results) || [];
}

/** The partner's balances: pending, available (negative offsets included), in an open request, paid, the minimum. */
export async function balance(db: DB, partnerId: number) {
  const rs = await rows(db, partnerId), rules = await payoutRules(db);
  const sum = (f: (s: RowState, x: Row) => boolean) => r2(rs.filter((x) => f(rowState(x), x)).reduce((a, x) => a + x.amount_usd, 0));
  // An offset (negative line) not yet in a request is taken from the available money.
  const available = r2(sum((s) => s === 'available') + rs.filter((x) => x.amount_usd < 0 && x.status === 'due' && !x.request_id).reduce((a, x) => a + x.amount_usd, 0));
  return {
    pending: sum((s) => s === 'pending'), available, inRequest: sum((s) => (OPEN as string[]).includes(s)), paid: sum((s) => s === 'paid'),
    min: rules.min, canRequest: available >= rules.min, short: available >= rules.min ? 0 : r2(rules.min - Math.max(0, available)), schedule: rules.schedule,
  };
}

async function profileOf(db: DB, partnerId: number) {
  const p = await db.prepare('SELECT payout_profile, payout_filled_at FROM partners WHERE id = ?').bind(partnerId).first<{ payout_profile: string | null; payout_filled_at: string | null }>().catch(() => null);
  return p?.payout_filled_at && p.payout_profile ? (JSON.parse(p.payout_profile) as { method: string; account: string; country: string }) : null;
}
export async function accountHash(account: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(account.trim()));
  return [...new Uint8Array(d)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A partner asks to be paid. `small` = the owner allows a payout under the minimum (justified case). Idempotent by `op`. */
export async function requestPayout(db: DB, partnerId: number, op: string, o: { small?: boolean } = {}) {
  await ensureLedger(db);
  const rules = await payoutRules(db), prof = await profileOf(db, partnerId);
  if (!prof) return { ok: false, error: 'profile' } as const;
  if (rules.paused.includes(prof.method)) return { ok: false, error: 'method_paused' } as const;
  const dup = await db.prepare('SELECT id, status, amount_usd FROM payout_requests WHERE op = ?').bind(op).first<{ id: number; status: string; amount_usd: number }>();
  if (dup) return { ok: true, id: dup.id, amount: dup.amount_usd, duplicate: true } as const;
  const rs = await rows(db, partnerId);
  const take = rs.filter((x) => !x.request_id && x.status === 'due' && (rowState(x) === 'available' || x.amount_usd < 0));
  const total = r2(take.reduce((a, x) => a + x.amount_usd, 0));
  if (total <= 0) return { ok: false, error: 'empty' } as const;
  if (total < rules.min && !o.small) return { ok: false, error: 'min', min: rules.min, available: total } as const;
  const req = await db.prepare(`INSERT INTO payout_requests (partner_id, amount_usd, method, account_hash, op, small) VALUES (?, 0, ?, ?, ?, ?) ON CONFLICT(op) DO NOTHING RETURNING id`)
    .bind(partnerId, prof.method, await accountHash(prof.account), op, o.small ? 1 : 0).first<{ id: number }>();
  if (!req) return { ok: false, error: 'duplicate' } as const;
  // Claim the rows in one statement: a row already claimed by a parallel request is skipped, never paid twice.
  await db.prepare(`UPDATE payouts SET request_id = ? WHERE id IN (${take.map(() => '?').join(',')}) AND request_id IS NULL AND status = 'due'`).bind(req.id, ...take.map((x) => x.id)).run();
  const got = await db.prepare('SELECT COALESCE(SUM(amount_usd), 0) AS s, COUNT(*) AS n FROM payouts WHERE request_id = ?').bind(req.id).first<{ s: number; n: number }>();
  const amount = r2(got?.s ?? 0);
  if (!got?.n || amount <= 0 || (amount < rules.min && !o.small)) {
    await db.prepare('UPDATE payouts SET request_id = NULL WHERE request_id = ?').bind(req.id).run();
    await db.prepare(`UPDATE payout_requests SET status = 'failed', note = 'lost a race' WHERE id = ?`).bind(req.id).run();
    return { ok: false, error: 'race' } as const;
  }
  await db.prepare(`UPDATE payout_requests SET amount_usd = ? WHERE id = ?`).bind(amount, req.id).run();
  await db.prepare(`INSERT INTO events (kind, path) VALUES ('payout_request', ?)`).bind(`${req.id}:${partnerId}:${amount}`).run().catch(() => {});
  return { ok: true, id: req.id, amount } as const;
}

const NEXT: Record<string, ReqStatus[]> = { requested: ['approved', 'failed'], approved: ['processing', 'paid', 'failed'], processing: ['paid', 'failed'] };

/** Owner moves a request: approve (checks again: profile unchanged, no sanctions hold, large-sum confirmation), processing,
 *  paid (proof required: bank reference / file id), failed (rows go back to available). */
export async function moveRequest(db: DB, id: number, to: ReqStatus, o: { proof?: string; note?: string; confirm?: boolean } = {}) {
  await ensureLedger(db);
  const r = await db.prepare('SELECT * FROM payout_requests WHERE id = ?').bind(id).first<{ id: number; partner_id: number; amount_usd: number; status: string; method: string; account_hash: string }>();
  if (!r) return { ok: false, error: 'not_found' } as const;
  if (r.status === to) return { ok: true, same: true } as const;
  if (!NEXT[r.status]?.includes(to)) return { ok: false, error: 'bad_step', from: r.status } as const;
  if (to === 'approved' || to === 'paid') {
    const prof = await profileOf(db, r.partner_id);
    if (!prof || (await accountHash(prof.account)) !== r.account_hash || prof.method !== r.method) return { ok: false, error: 'details_changed' } as const;
    const held = await db.prepare(`SELECT COUNT(*) AS n FROM payouts p JOIN settings s ON s.key = 'geo_hold_' || p.lead_id WHERE p.request_id = ?`).bind(id).first<{ n: number }>();
    if (held?.n) return { ok: false, error: 'sanctions_review' } as const;
    if (r.amount_usd > (await payoutRules(db)).confirmAbove && !o.confirm) return { ok: false, error: 'confirm_large', amount: r.amount_usd } as const;
  }
  if (to === 'paid' && !(o.proof || '').trim()) return { ok: false, error: 'proof' } as const;
  // Guarded by the current status, so a double click moves it once.
  const u = await db.prepare(`UPDATE payout_requests SET status = ?, proof = COALESCE(?, proof), note = COALESCE(?, note), updated_at = datetime('now') WHERE id = ? AND status = ?`)
    .bind(to, o.proof ?? null, o.note ?? null, id, r.status).run();
  if (!(u as { meta?: { changes?: number } }).meta?.changes) return { ok: false, error: "raced" } as const;
  if (to === 'paid') await db.prepare(`UPDATE payouts SET status = 'paid', paid_at = datetime('now') WHERE request_id = ? AND status = 'due'`).bind(id).run();
  if (to === 'failed') await db.prepare(`UPDATE payouts SET request_id = NULL WHERE request_id = ? AND status = 'due'`).bind(id).run();
  await db.prepare(`INSERT INTO events (kind, path) VALUES ('payout_' || ?, ?)`).bind(to, `${id}:${r.partner_id}:${r.amount_usd}`).run().catch(() => {});
  return { ok: true } as const;
}

/** Admin list (filters: status, method, country) and the CSV registry for a batch transfer. Bank details are not exported
 *  in full: the registry carries the masked account; the owner copies the full details from the partner card. */
export async function listRequests(db: DB, f: { status?: string; method?: string; country?: string } = {}) {
  await ensureLedger(db);
  const { results } = await db.prepare(`SELECT r.*, p.name, p.email, p.payout_profile FROM payout_requests r JOIN partners p ON p.id = r.partner_id
     WHERE (?1 = '' OR r.status = ?1) AND (?2 = '' OR r.method = ?2) ORDER BY r.status = 'paid', r.id DESC LIMIT 500`).bind(f.status || '', f.method || '').all<Record<string, any>>();
  return (results || []).map((x) => {
    const pr = x.payout_profile ? JSON.parse(x.payout_profile) : {};
    const acc = String(pr.account || '');
    return { id: x.id, partner_id: x.partner_id, name: x.name, legal_name: pr.legal_name, status_kind: pr.status, country: pr.country, residency: pr.residency, method: x.method,
      account: acc.length > 8 ? acc.slice(0, 4) + '…' + acc.slice(-4) : acc, amount_usd: x.amount_usd, status: x.status, small: !!x.small, proof: x.proof, created_at: x.created_at, updated_at: x.updated_at };
  }).filter((x) => !f.country || String(x.country || '').toUpperCase() === f.country.toUpperCase());
}
export function toCsv(list: Awaited<ReturnType<typeof listRequests>>) {
  const head = ['request_id', 'partner_id', 'legal_name', 'recipient_type', 'country', 'tax_residency', 'method', 'account_masked', 'amount_usd', 'currency', 'purpose', 'status', 'created_at'];
  const esc = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return [head.join(','), ...list.map((x) => [x.id, x.partner_id, x.legal_name, x.status_kind, x.country, x.residency, x.method, x.account, x.amount_usd, 'USD',
    `Partner (marketing) services fee, agreement VAXO-P-${x.partner_id}, request ${x.id}`, x.status, x.created_at].map(esc).join(','))].join('\n');
}
