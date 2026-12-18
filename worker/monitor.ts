// VAXO self-monitoring (owner brief 01.12.2026): the system watches its own AI spending, provider balances, billing data,
// payments and background jobs, finds the cause of a problem, repairs what is safe to repair and tells the owner only
// when a person is needed. State lives in D1 (survives restarts and deploys); the Cloudflare cron runs it every hour, and
// a local daily check (scripts/ai-recon.py) watches the cron itself, so neither can die unnoticed.
//
// Never: repeat a paid call in a loop, buy credit, switch a client to a cheaper model without telling them, call an
// estimate a confirmed balance.
import type { DB } from './partner.js';
import { month, sweepHolds } from './gate.js';

export type Sev = 'info' | 'warn' | 'critical';
const ready = new WeakSet<object>();
export async function ensureMon(db: DB) {
  if (ready.has(db as object)) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS fin_events (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL, sev TEXT NOT NULL, provider TEXT, msg TEXT NOT NULL, fix TEXT,
    at TEXT NOT NULL DEFAULT (datetime('now')), seen TEXT NOT NULL DEFAULT (datetime('now')), told TEXT, resolved TEXT)`).run();
  await db.prepare('CREATE INDEX IF NOT EXISTS fin_events_open ON fin_events (key, resolved)').run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS job_runs (job TEXT PRIMARY KEY, started TEXT, ok TEXT, err TEXT, err_at TEXT, fails INTEGER NOT NULL DEFAULT 0, runs INTEGER NOT NULL DEFAULT 0)`).run();
  // official numbers from the providers (Cloudflare GraphQL, Anthropic Console, AI Studio), with where they came from
  await db.prepare(`CREATE TABLE IF NOT EXISTS ai_recon (provider TEXT NOT NULL, day TEXT NOT NULL, metric TEXT NOT NULL, value REAL NOT NULL, source TEXT NOT NULL,
    at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (provider, day, metric))`).run();
  ready.add(db as object);
}

/** Opens (or refreshes) a problem. One open row per key: a repeated finding never floods the log. */
export async function raise(db: DB, key: string, sev: Sev, msg: string, fix?: string, provider?: string) {
  await ensureMon(db);
  const open = await db.prepare('SELECT id FROM fin_events WHERE key = ? AND resolved IS NULL').bind(key).first<{ id: number }>();
  if (open) await db.prepare(`UPDATE fin_events SET seen = datetime('now'), msg = ?, sev = ?, fix = ? WHERE id = ?`).bind(msg, sev, fix ?? null, open.id).run();
  else await db.prepare('INSERT INTO fin_events (key, sev, provider, msg, fix) VALUES (?, ?, ?, ?, ?)').bind(key, sev, provider ?? null, msg, fix ?? null).run();
}
/** The condition is gone: close the problem (auto-recovery is recorded, not forgotten). */
export async function resolve(db: DB, key: string) {
  await ensureMon(db);
  await db.prepare(`UPDATE fin_events SET resolved = datetime('now') WHERE key = ? AND resolved IS NULL`).bind(key).run();
}

/** Every cron job runs through this: start, success or error and a failure counter are stored, so a job that stopped
 *  working (or a cron that stopped running) is visible. An error never stops the other jobs. */
export async function runJob<T>(db: DB, job: string, fn: () => Promise<T>): Promise<T | null> {
  await ensureMon(db).catch(() => {});
  await db.prepare(`INSERT INTO job_runs (job, started, runs) VALUES (?, datetime('now'), 1) ON CONFLICT (job) DO UPDATE SET started = datetime('now'), runs = runs + 1`).bind(job).run().catch(() => {});
  try {
    const r = await fn();
    await db.prepare(`UPDATE job_runs SET ok = datetime('now'), fails = 0 WHERE job = ?`).bind(job).run().catch(() => {});
    return r;
  } catch (e) {
    await db.prepare(`UPDATE job_runs SET err = ?, err_at = datetime('now'), fails = fails + 1 WHERE job = ?`).bind(String((e as Error)?.message || e).slice(0, 300), job).run().catch(() => {});
    console.error('[job]', job, e);
    return null;
  }
}

// ── Pure checks (tested) ──────────────────────────────────────────────────────────────────────────────────────────────
/** Spending spike: today above 3× the usual day and above a floor that is not noise. */
export function anomaly(today: number, avgDay: number, floor = 3): { spike: boolean; ratio: number } {
  const ratio = avgDay > 0 ? today / avgDay : today > 0 ? Infinity : 0;
  return { spike: today >= floor && today > 3 * Math.max(avgDay, floor / 3), ratio: Number.isFinite(ratio) ? Math.round(ratio * 10) / 10 : ratio };
}
/** Our ledger against the provider's official number. Provider billing lags (Anthropic ~ hours, Cloudflare analytics
 *  ~ minutes, invoices ~ days): only data older than `lagH` hours is compared, and small gaps are tolerated. */
export function compare(ours: number, official: number, opts: { tolUsd?: number; tolPct?: number } = {}): { ok: boolean; gap: number; pct: number } {
  const gap = Math.round((official - ours) * 10000) / 10000;
  const pct = official > 0 ? Math.abs(gap) / official : ours > 0 ? 1 : 0;
  return { ok: Math.abs(gap) <= Math.max(opts.tolUsd ?? 0.5, (opts.tolPct ?? 0.1) * Math.max(ours, official)), gap, pct: Math.round(pct * 1000) / 1000 };
}
/** A job is stale when it has not succeeded for longer than allowed (the cron runs hourly). */
export function stale(okAt: string | null, now: Date, maxMin: number): boolean {
  if (!okAt) return true;
  const t = Date.parse(okAt.replace(' ', 'T') + (okAt.includes('Z') ? '' : 'Z'));
  return !Number.isFinite(t) || now.getTime() - t > maxMin * 60000;
}
/** Cloudflare Workers AI: 10,000 neurons a day free, then $0.011 per 1,000 (pricing page, checked 01.12.2026). */
export const neuronsUsd = (perDay: number[]) => perDay.reduce((a, n) => a + Math.max(0, n - 10000) * 0.011 / 1000, 0);

const JOBS_MAX_MIN: Record<string, number> = { monitor: 150, reserve: 150, sweep_holds: 150 };

/** The hourly self-check. Returns what it found; notifies the owner once per problem (and again only if it gets worse). */
export const CF_ACCOUNT = '939511076f702306710cfbf6174adc54'; // not a secret: the Cloudflare account id
export type Keys = { anthropic?: () => Promise<string | null>; cfToken?: string };

/** Server-side Anthropic check, hourly, no Mac: a 1-token Haiku call. «No credit» is refused before any generation
 *  (free); with credit it costs ~$0.00001 and goes to the ledger. Gives a CONFIRMED yes/no about credit, not an amount. */
export async function probeAnthropic(db: DB, getKey: () => Promise<string | null>): Promise<'credit' | 'no_credit' | 'error' | 'no_key'> {
  await ensureMon(db);
  const key = await getKey().catch(() => null);
  if (!key) return 'no_key';
  // The probe is paid (~$0.00001): it too stays inside the one platform day cap.
  const g = await import('./gate.js');
  const h = await g.dayHold(db, 'anthropic', 'probe claude-haiku-5-5', 0.001).catch(() => null);
  if (!h) return 'error';
  const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 1, messages: [{ role: 'user', content: 'ping' }] }) }).catch(() => null);
  const d = r ? ((await r.json().catch(() => null)) as { usage?: Record<string, number>; error?: { message?: string } } | null) : null;
  let res: 'credit' | 'no_credit' | 'error' = 'error';
  if (r?.ok) {
    res = 'credit';
    const { costUsd } = await import('./router.js');
    if (d?.usage) await g.settle(db, h, costUsd('claude-haiku-5-5', d.usage as never)); else await g.release(db, h, 'no_usage');
  } else if (/credit balance|billing|insufficient/i.test(d?.error?.message || '')) res = 'no_credit';
  if (res !== 'credit') await g.release(db, h, 'api_error').catch(() => {});
  await db.prepare(`INSERT INTO ai_recon (provider, day, metric, value, source) VALUES ('anthropic', date('now'), 'credit_probe', ?, 'api-probe') ON CONFLICT (provider, day, metric) DO UPDATE SET value = excluded.value, at = datetime('now')`).bind(res === 'credit' ? 1 : res === 'no_credit' ? 0 : -1).run();
  if (res === 'credit') {
    // credit is back: the HQ «balance empty» state clears without waiting for a client's answer
    await db.prepare(`DELETE FROM settings WHERE key IN ('claude_trouble', 'claude_trouble_last')`).run().catch(() => {});
  } else if (res === 'no_credit') {
    await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind('claude_trouble_last', JSON.stringify({ at: new Date().toISOString(), msg: 'credit balance is too low (hourly probe)' })).run().catch(() => {});
  }
  return res;
}

/** Server-side Cloudflare Workers AI usage, daily, no Mac — works only if the site's token may read Account Analytics. */
export async function readCloudflare(db: DB, token: string): Promise<'ok' | 'no_access' | 'error'> {
  await ensureMon(db);
  const since = new Date(Date.now() - 29 * 864e5).toISOString().slice(0, 10);
  const q = `{ viewer { accounts(filter:{accountTag:"${CF_ACCOUNT}"}) { aiInferenceAdaptiveGroups(limit:1000, filter:{date_geq:"${since}"}) { sum { totalNeurons } dimensions { date } } } } }`;
  const r = await fetch('https://api.cloudflare.com/client/v4/graphql', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query: q }) }).catch(() => null);
  const d = r ? ((await r.json().catch(() => null)) as { data?: { viewer?: { accounts?: { aiInferenceAdaptiveGroups?: { sum: { totalNeurons: number }; dimensions: { date: string } }[] }[] } }; errors?: { message?: string }[] | null } | null) : null;
  const rows = d?.data?.viewer?.accounts?.[0]?.aiInferenceAdaptiveGroups;
  if (!rows) return d?.errors?.length || r?.status === 403 || r?.status === 401 ? 'no_access' : 'error';
  const per: Record<string, number> = {};
  for (const x of rows) per[x.dimensions.date] = (per[x.dimensions.date] || 0) + x.sum.totalNeurons;
  for (const [day, n] of Object.entries(per)) {
    await db.prepare(`INSERT INTO ai_recon (provider, day, metric, value, source) VALUES ('workers_ai', ?, 'neurons', ?, 'cf-graphql-server') ON CONFLICT (provider, day, metric) DO UPDATE SET value = excluded.value, source = excluded.source, at = datetime('now')`).bind(day, n).run();
    await db.prepare(`INSERT INTO ai_recon (provider, day, metric, value, source) VALUES ('workers_ai', ?, 'usd_billable', ?, 'cf-graphql-server') ON CONFLICT (provider, day, metric) DO UPDATE SET value = excluded.value, source = excluded.source, at = datetime('now')`).bind(day, neuronsUsd([n])).run();
  }
  return 'ok';
}

export async function monitor(db: DB, notify: (t: string) => Promise<void>, now = new Date(), keys: Keys = {}) {
  await ensureMon(db);
  const found: string[] = [];
  const num = async (sql: string, ...a: unknown[]) => Number((await db.prepare(sql).bind(...a).first<{ v: number }>().catch(() => null))?.v ?? 0);

  // 1. lost reservations of dead workers → charged to the platform (safe, automatic repair)
  await sweepHolds(db).catch(() => {});
  // 10.12: a new UTC day reopens paid AI — close the day-cap problem once today is back under the cap
  if (await (await import('./gate.js')).dayRoom(db).catch(() => false)) await resolve(db, 'ai_day_cap').catch(() => {});
  if (await (await import('./meter.js')).waiRoom(db).catch(() => false)) await resolve(db, 'ai_day_cap_wai').catch(() => {});
  // the free Workers AI allocation returns at 00:00 UTC: the alarm of an earlier day closes by itself
  if ((await db.prepare(`SELECT value FROM settings WHERE key = 'wai_out_day'`).first<{ value: string }>().catch(() => null))?.value !== new Date().toISOString().slice(0, 10)) await resolve(db, 'wai_free_out').catch(() => {});

  // 2. spending spikes (whole platform and single clients)
  const today = await num(`SELECT COALESCE(SUM(usd), 0) AS v FROM ledger WHERE status = 'charged' AND at >= date('now')`);
  const week = await num(`SELECT COALESCE(SUM(usd), 0) AS v FROM ledger WHERE status = 'charged' AND at >= date('now', '-7 days') AND at < date('now')`);
  const a = anomaly(today, week / 7);
  if (a.spike) { await raise(db, 'spend_spike', 'warn', `AI spending today $${today.toFixed(2)} — ${a.ratio}× the usual day`, 'Check /api/admin/reserve → top clients; limits still hold per person'); found.push('spend_spike'); }
  else await resolve(db, 'spend_spike');
  const heavy = (await db.prepare(`SELECT client_id AS c, SUM(usd) AS u FROM ledger WHERE status = 'charged' AND payer = 'user' AND at >= datetime('now', '-1 hour') GROUP BY client_id HAVING u > 5 ORDER BY u DESC LIMIT 3`).all<{ c: number; u: number }>().catch(() => ({ results: [] as { c: number; u: number }[] }))).results || [];
  if (heavy.length) { await raise(db, 'client_burst', 'info', `Fast spending in the last hour: ${heavy.map((h) => `#${h.c} $${h.u.toFixed(2)}`).join(', ')}`, 'Within their own limits; watch for abuse'); found.push('client_burst'); }
  else await resolve(db, 'client_burst');

  // 2b. server-side provider checks — independent of the owner's computer
  let probe: string | null = null;
  if (keys.anthropic) probe = await probeAnthropic(db, keys.anthropic).catch(() => 'error');
  if (keys.cfToken) {
    const doneToday = await num(`SELECT COUNT(*) AS v FROM ai_recon WHERE provider = 'workers_ai' AND source = 'cf-graphql-server' AND at >= date('now')`);
    if (!doneToday) {
      const cf = await readCloudflare(db, keys.cfToken).catch(() => 'error' as const);
      if (cf === 'no_access') { await raise(db, 'cf_analytics_access', 'info', 'Cloudflare usage is read only from the owner\'s Mac: the site token has no «Account Analytics: Read» permission', 'Optional: add that read-only permission to the token, then the server reads it itself', 'workers_ai'); found.push('cf_analytics_access'); }
      else if (cf === 'ok') await resolve(db, 'cf_analytics_access');
    }
  }
  const gmode = (await db.prepare(`SELECT mode FROM ai_balance WHERE provider = 'gemini'`).first<{ mode: string | null }>().catch(() => null))?.mode;
  if (gmode === 'free_tier') { await raise(db, 'gemini_free_tier', 'warn', 'Gemini is on the FREE tier: the live voice is off (client texts must not go there), the browser voice is used', 'Owner: turn on 2-step verification for the Google account, then AI Studio → Billing → prepay (from $10, auto-reload off)', 'gemini'); found.push('gemini_free_tier'); }
  else await resolve(db, 'gemini_free_tier');

  // 3. provider failures (Claude: no credit / errors are written by router.ts and the hourly probe)
  const tr = (await db.prepare(`SELECT value FROM settings WHERE key IN ('claude_trouble', 'claude_trouble_last') ORDER BY key LIMIT 1`).first<{ value: string }>().catch(() => null))?.value;
  if (probe === 'credit') { /* the probe just succeeded: no outage, whatever an old error said */ }
  else if (tr || probe === 'no_credit') {
    let msg = probe === 'no_credit' ? 'credit balance is too low' : ''; if (!msg) { try { msg = String(JSON.parse(tr!).msg || ''); } catch { msg = String(tr); } }
    const credit = /credit|balance|billing/i.test(msg);
    await raise(db, 'anthropic_down', 'critical', credit ? 'Claude API: credit balance is empty — paid answers fall back to the free model (clients are told, nothing is charged)' : `Claude API errors: ${msg.slice(0, 120)}`,
      credit ? 'Buy credit in Console → Billing (or turn on auto-reload with a limit); it recovers by itself on the next successful answer' : 'Retried automatically on the next request; no paid call is repeated in a loop', 'anthropic');
    found.push('anthropic_down');
  }
  if (probe === 'credit' || (!tr && probe !== 'no_credit')) await resolve(db, 'anthropic_down');

  // 4. balances, expiry and top-ups (reserve.ts)
  const R = await import('./reserve.js');
  const rep = await R.reserveReport(db, now);
  for (const p of rep.providers) {
    const k = `balance_${p.id}`;
    if (p.id === 'anthropic' && probe === 'credit' && (p.confirmed?.usd ?? 0) <= 0) {
      await resolve(db, k);
      await raise(db, `reading_old_${p.id}`, 'info', 'Anthropic: credit is there again (checked by a live call); the exact amount comes with the next Console reading', undefined, p.id);
      found.push(`reading_old_${p.id}`);
      continue;
    }
    if (p.plan.mode === 'topup') {
      const empty = (p.plan.available ?? 0) <= 0;
      await raise(db, k, empty ? 'critical' : 'warn', `${p.name}: ${empty ? 'balance is empty' : `about $${p.plan.available} left (~${p.plan.daysLeft ?? '—'} days)`} — top up $${p.plan.topup}${p.plan.capped ? ' (cut to the monthly top-up limit)' : ''}`, 'Console → Billing → Buy credits, then it is read back automatically', p.id);
      found.push(k);
    } else await resolve(db, k);
    if (p.confirmed?.expires && (p.plan.available ?? 0) > 1 && Date.parse(p.confirmed.expires) - now.getTime() < 30 * 864e5) {
      await raise(db, `expiry_${p.id}`, 'warn', `${p.name}: about $${p.plan.available} of credit expires on ${p.confirmed.expires.slice(0, 10)}`, 'Spend first, buy less until then', p.id); found.push(`expiry_${p.id}`);
    } else await resolve(db, `expiry_${p.id}`);
    // a reading older than 2 days is not «confirmed now»
    if (p.billing !== 'postpaid' && p.confirmed && stale(p.confirmed.at, now, 48 * 60)) { await raise(db, `reading_old_${p.id}`, 'info', `${p.name}: the last balance reading is older than 2 days (${p.confirmed.at.slice(0, 16)})`, 'The daily check (scripts/ai-recon.py) reads it again', p.id); found.push(`reading_old_${p.id}`); }
    else await resolve(db, `reading_old_${p.id}`);
  }

  // 5. reconciliation with official numbers (older than the provider's lag)
  const recon = (await db.prepare(`SELECT provider, metric, value, day, source FROM ai_recon WHERE day >= date('now', '-35 days')`).all<{ provider: string; metric: string; value: number; day: string; source: string }>().catch(() => ({ results: [] }))).results || [];
  // 10.12: only the newest reading per provider decides — older days used to raise and the next row resolve the same
  // alarm every hour (flapping «provider says $5.00» in the log).
  const latest = new Map<string, (typeof recon)[number]>();
  for (const x of recon) if (x.metric === 'usd_30d' && (!latest.has(x.provider) || x.day > latest.get(x.provider)!.day)) latest.set(x.provider, x);
  for (const r of latest.values()) {
    const ours = await num(`SELECT COALESCE(SUM(usd), 0) AS v FROM ledger WHERE provider = ? AND status = 'charged' AND at >= date(?, '-30 days') AND at < date(?, '+1 day')`, r.provider, r.day, r.day);
    // before 28.11.2026 Claude costs were only in api_usage (monthly): an upper bound for the window, never added to the ledger
    const legacy = r.provider === 'anthropic' ? await num(`SELECT COALESCE(SUM(usd), 0) AS v FROM api_usage WHERE month >= ?`, month(new Date(Date.parse(r.day) - 30 * 864e5))) : 0;
    // an investigated, explained historical gap (setting recon_ack_<provider> = its size in $) is not raised again; any NEW
    // difference on top of it is
    const ack = Number((await db.prepare('SELECT value FROM settings WHERE key = ?').bind(`recon_ack_${r.provider}`).first<{ value: string }>().catch(() => null))?.value) || 0;
    const c = compare(Math.max(ours, legacy) + ack, r.value);
    const k = `recon_${r.provider}`;
    if (!c.ok) { await raise(db, k, 'warn', `${r.provider}: provider says $${r.value.toFixed(2)} for 30 days, our ledger $${Math.max(ours, legacy).toFixed(2)} (gap $${c.gap})`, 'Spending outside VAXO (Console, Claude Code, scripts, another key) or a call not written to the ledger', r.provider); found.push(k); }
    else await resolve(db, k);
  }
  const lastRecon = (await db.prepare(`SELECT MAX(at) AS v FROM ai_recon`).first<{ v: string | null }>().catch(() => null))?.v ?? null;
  if (stale(lastRecon, now, 50 * 60)) { await raise(db, 'recon_stale', 'warn', `No official provider reading for over 2 days (last: ${lastRecon ?? 'never'})`, 'The daily local check scripts/ai-recon.py did not run (Mac or app closed?)'); found.push('recon_stale'); }
  else await resolve(db, 'recon_stale');

  // 6. duplicates: the same payment twice, the same top-up twice
  const dupPay = await num(`SELECT COUNT(*) AS v FROM (SELECT lead_id, amount, at FROM payments WHERE status = 'ok' AND lead_id IS NOT NULL AND at >= date('now', '-7 days') GROUP BY lead_id, amount, at HAVING COUNT(*) > 1)`);
  if (dupPay) { await raise(db, 'dup_payment', 'critical', `${dupPay} possible double payment(s) in the last 7 days (same client, amount and day)`, 'Check the bank statement; refund the duplicate through monobank/Creem'); found.push('dup_payment'); }
  else await resolve(db, 'dup_payment');
  const dupTop = await num(`SELECT COUNT(*) AS v FROM (SELECT provider FROM ai_topup WHERE at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 day') GROUP BY provider HAVING COUNT(*) > 1)`);
  if (dupTop) { await raise(db, 'dup_topup', 'warn', 'More than one AI credit top-up for the same provider within 24 hours', 'Check the card statement and the auto-reload setting'); found.push('dup_topup'); }
  else await resolve(db, 'dup_topup');

  // 7. background jobs (the hourly cron itself is watched by the local daily check)
  const jobs = (await db.prepare('SELECT job, ok, err, fails FROM job_runs').all<{ job: string; ok: string | null; err: string | null; fails: number }>().catch(() => ({ results: [] }))).results || [];
  for (const j of jobs) {
    if (j.job === 'monitor') continue; // the monitor is running right now: its own heartbeat is checked from outside (scripts/ai-recon.py)
    const max = JOBS_MAX_MIN[j.job] ?? 26 * 60;
    const old = j.job in JOBS_MAX_MIN && j.ok !== null && stale(j.ok, now, max);
    if (j.fails >= 3 || old) { await raise(db, `job_${j.job}`, j.fails >= 6 ? 'critical' : 'warn', j.fails >= 3 ? `Background job «${j.job}» failed ${j.fails}× in a row: ${String(j.err || '').slice(0, 120)}` : `Background job «${j.job}» has not succeeded for over ${Math.round(max / 60)} h`, 'Retried on every cron run; a code fix may be needed'); found.push(`job_${j.job}`); }
    else await resolve(db, `job_${j.job}`);
  }

  // tell the owner: new problems, or ones that got more severe, once a day at most per problem
  const tell = (await db.prepare(`SELECT id, sev, msg, fix FROM fin_events WHERE resolved IS NULL AND sev != 'info' AND (told IS NULL OR (sev = 'critical' AND told < datetime('now', '-1 day'))) ORDER BY CASE sev WHEN 'critical' THEN 0 ELSE 1 END, id LIMIT 8`).all<{ id: number; sev: string; msg: string; fix: string | null }>().catch(() => ({ results: [] }))).results || [];
  if (tell.length) {
    await notify(`🛡 VAXO сама нашла ${tell.length} проблем(ы):\n` + tell.map((t) => `${t.sev === 'critical' ? '🔴' : '🟡'} ${t.msg}${t.fix ? `\n   → ${t.fix}` : ''}`).join('\n') + '\nВсё: Штаб → /api/admin/reserve');
    for (const t of tell) await db.prepare(`UPDATE fin_events SET told = datetime('now') WHERE id = ?`).bind(t.id).run();
  }
  return { found, told: tell.length };
}

export async function health(db: DB) {
  await ensureMon(db);
  const events = (await db.prepare(`SELECT key, sev, provider, msg, fix, at, seen, told FROM fin_events WHERE resolved IS NULL ORDER BY CASE sev WHEN 'critical' THEN 0 WHEN 'warn' THEN 1 ELSE 2 END, id`).all().catch(() => ({ results: [] }))).results || [];
  const resolved = (await db.prepare(`SELECT key, msg, at, resolved FROM fin_events WHERE resolved IS NOT NULL ORDER BY id DESC LIMIT 10`).all().catch(() => ({ results: [] }))).results || [];
  const jobs = (await db.prepare('SELECT * FROM job_runs ORDER BY job').all().catch(() => ({ results: [] }))).results || [];
  const recon = (await db.prepare(`SELECT * FROM ai_recon ORDER BY at DESC LIMIT 20`).all().catch(() => ({ results: [] }))).results || [];
  return { events, resolved, jobs, recon };
}
