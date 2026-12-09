// VAXO self-monitoring and AI Reserve Management (owner brief 01.12.2026) against a real SQLite engine.
import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { allotFor, record, reserve, settle } from '../../worker/gate';
import { addMonths } from '../../worker/billing';
import { paidWindow, wsLimits } from '../../worker/allowance';
import { anomaly, compare, health, monitor, neuronsUsd, raise, resolve, runJob, stale } from '../../worker/monitor';
import { confirmBalance, planTopup, recordTopup, reserveReport } from '../../worker/reserve';

function d1(raw = new DatabaseSync(':memory:'), schema = true) {
  if (schema) raw.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE leads (id INTEGER PRIMARY KEY, client_id INTEGER, plan TEXT, contact TEXT);
    CREATE TABLE payouts (id INTEGER PRIMARY KEY, lead_id INTEGER, amount_usd REAL, status TEXT, created_at TEXT DEFAULT (datetime('now')));
    CREATE TABLE payments (id INTEGER PRIMARY KEY, at TEXT, lead_id INTEGER, amount REAL, currency TEXT, rate REAL, amount_uah REAL, status TEXT DEFAULT 'ok');
    CREATE TABLE api_usage (lead_id INTEGER, month TEXT, usd REAL, PRIMARY KEY (lead_id, month));
    CREATE TABLE invoices (id INTEGER PRIMARY KEY AUTOINCREMENT, lead_id INTEGER, status TEXT, description TEXT, amount REAL, currency TEXT, at TEXT DEFAULT (datetime('now')), paid_at TEXT);
    CREATE TABLE referrals (id INTEGER PRIMARY KEY, kind TEXT, at TEXT, lead_id INTEGER, status TEXT, referrer_client_id INTEGER, credited_at TEXT, plan TEXT);
    CREATE TABLE ws_work (client_id INTEGER, work REAL, at TEXT DEFAULT (datetime('now')));`);
  const stmt = (sql: string, args: unknown[] = []): any => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    first: async () => raw.prepare(sql).get(...(args as never[])) ?? null,
    all: async () => ({ results: raw.prepare(sql).all(...(args as never[])) }),
    run: async () => { const r = raw.prepare(sql).run(...(args as never[])); return { meta: { changes: Number(r.changes) } }; },
  });
  return { raw, prepare: (s: string) => stmt(s) } as any;
}
const sql = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ');

describe('paid periods follow the anniversaries of the payment (terms §4.2)', () => {
  it('a month ends on the same day next month; a missing day becomes the month end', () => {
    expect(addMonths(new Date('2026-01-31T10:00:00Z'), 1).toISOString()).toBe('2026-02-28T10:00:00.000Z');
    expect(addMonths(new Date('2026-11-30T09:00:00Z'), 1).toISOString()).toBe('2026-12-30T09:00:00.000Z');
    expect(addMonths(new Date('2026-03-15T00:00:00Z'), 12).toISOString()).toBe('2027-03-15T00:00:00.000Z');
  });
  const one = (at: string, amount = 0, cur = 'USD') => ({ prepare: () => ({ bind: () => ({ first: async () => ({ at, amount, cur }) }) }) }) as never;
  it('payment on the last day of a month: no new limit on the 1st (no double grant)', async () => {
    const a = (await paidWindow(one('2026-11-30 22:00:00'), 7, 1, new Date('2026-11-30T23:00:00Z')))!;
    const b = (await paidWindow(one('2026-11-30 22:00:00'), 7, 1, new Date('2026-12-01T01:00:00Z')))!;
    expect(a.start).toBe(b.start); expect(b.end).toBe('2026-12-30T22:00:00.000Z');
  });
  it('a prepaid 3-month plan: three monthly periods on the anniversaries', async () => {
    const at = '2026-10-31 12:00:00';
    expect((await paidWindow(one(at), 7, 3, new Date('2026-11-15T00:00:00Z')))!.start).toBe('2026-10-31T12:00:00.000Z');
    expect((await paidWindow(one(at), 7, 3, new Date('2026-12-15T00:00:00Z')))!.start).toBe('2026-11-30T12:00:00.000Z');
    expect((await paidWindow(one(at), 7, 3, new Date('2027-01-15T00:00:00Z')))!.start).toBe('2026-12-31T12:00:00.000Z');
    expect((await paidWindow(one(at), 7, 3, new Date('2027-02-01T00:00:00Z')))!.expired).toBe(true); // 31 Jan 12:00 passed
  });
  it('the 40% ceiling follows the money really paid (a $19.50 invoice for Pro gives $7.80, not $15.60)', async () => {
    const db = d1();
    db.raw.exec(`INSERT INTO leads VALUES (1, 7, 'care', 'u@x.com');
      INSERT INTO invoices (lead_id, status, description, amount, currency, at, paid_at) VALUES (1, 'paid', 'Vaxo subscription', 19.5, 'USD', datetime('now', '-20 days'), datetime('now', '-20 days'));`);
    const l = await wsLimits(db, 7, 'care');
    expect(l.cap).toBe(780);
  });
  it('a paid period over without renewal opens no new AI limit', async () => {
    const db = d1();
    db.raw.exec(`INSERT INTO leads VALUES (1, 7, 'care', 'u@x.com');
      INSERT INTO invoices (lead_id, status, description, amount, currency, at, paid_at) VALUES (1, 'paid', 'Vaxo subscription', 39, 'USD', datetime('now', '-40 days'), datetime('now', '-40 days'));`);
    const l = await wsLimits(db, 7, 'care');
    expect(l.cap).toBe(0); expect(l.blocked).toBe('month');
  });
});

describe('monitoring checks', () => {
  it('spike: 3× the usual day and above $3', () => {
    expect(anomaly(10, 2).spike).toBe(true); expect(anomaly(2.5, 0.1).spike).toBe(false); expect(anomaly(5, 4).spike).toBe(false);
  });
  it('reconciliation tolerates small gaps and flags real ones', () => {
    expect(compare(4.8, 5).ok).toBe(true); expect(compare(3.47, 5).ok).toBe(false); expect(compare(3.47, 5).gap).toBeCloseTo(1.53, 2);
  });
  it('stale heartbeats', () => {
    const now = new Date('2026-12-01T12:00:00Z');
    expect(stale('2026-12-01 11:30:00', now, 150)).toBe(false); expect(stale('2026-12-01 08:00:00', now, 150)).toBe(true); expect(stale(null, now, 150)).toBe(true);
  });
  it('Workers AI: 10,000 neurons a day are free', () => expect(neuronsUsd([9000, 20000])).toBeCloseTo(0.11, 6));
});

describe('top-ups: only what is needed, with card limits', () => {
  const base = { billing: 'prepaid' as const, spentSince: 0, topupsSince: 0, held: 0, minTopup: 5, expiryDays: 365 };
  it('owner example: earlier unused credit is not paid for twice', () => {
    expect(planTopup({ ...base, confirmed: 40, spentSince: 20, burnDay: 100, openLimits: 40, buffer: 0 }).topup).toBe(20);
  });
  it('a top-up is cut to the monthly card limit and says so', () => {
    const p = planTopup({ ...base, confirmed: 0, burnDay: 50, openLimits: 5000, capLeft: 100 });
    expect(p.topup).toBe(100); expect(p.capped).toBe(true);
  });
  it('free tier has no balance and no top-up', () => expect(planTopup({ ...base, billing: 'free_tier', confirmed: 0, burnDay: 1, openLimits: 1 }).mode).toBe('free_tier'));
  it('the same top-up twice in 24 h and a top-up above the monthly limit are refused', async () => {
    const db = d1();
    await recordTopup(db, 'anthropic', 50);
    await expect(recordTopup(db, 'anthropic', 50)).rejects.toThrow('duplicate');
    await expect(recordTopup(db, 'anthropic', 60)).rejects.toThrow('month_cap'); // 50 + 60 > $100
    await recordTopup(db, 'anthropic', 50, undefined, true); // the owner insists
  });
});

describe('the monitor finds, repairs, tells once, and survives a restart', () => {
  it('provider outage: critical problem, one message, recovers by itself', async () => {
    const raw = new DatabaseSync(':memory:');
    const db = d1(raw);
    const msgs: string[] = [];
    const tell = async (t: string) => { msgs.push(t); };
    raw.exec(`INSERT INTO settings VALUES ('claude_trouble', '{"msg":"Your credit balance is too low"}')`);
    await monitor(db, tell);
    await monitor(db, tell); // the next hour: no second message for the same problem
    expect(msgs.length).toBe(1); expect(msgs[0]).toMatch(/credit balance is empty/);
    // restart: a new connection object over the same database keeps the state
    const db2 = d1(raw, false);
    await monitor(db2, tell);
    expect(msgs.length).toBe(1);
    expect(((await health(db2)).events as { key: string }[]).filter((e) => e.key === 'anthropic_down').length).toBe(1);
    raw.exec(`DELETE FROM settings WHERE key = 'claude_trouble'`);
    await monitor(db2, tell);
    expect(((await health(db2)).events as { key: string }[]).some((e) => e.key === 'anthropic_down')).toBe(false);
  });
  it('an empty confirmed balance is critical; a reading only becomes «old», never «estimated as confirmed»', async () => {
    const db = d1();
    await confirmBalance(db, 'anthropic', 0, '2027-11-18', 'auto-reload off', 'prepaid', 'console-browser');
    const r = await reserveReport(db);
    const a = r.providers.find((p) => p.id === 'anthropic')!;
    expect(a.confirmed?.usd).toBe(0); expect(a.plan.mode).toBe('topup');
    await monitor(db, async () => {});
    expect(((await health(db)).events as { key: string; sev: string }[]).find((e) => e.key === 'balance_anthropic')?.sev).toBe('critical');
  });
  it('billing data delay: no official reading for 2+ days is a problem of its own', async () => {
    const db = d1();
    await monitor(db, async () => {});
    expect(((await health(db)).events as { key: string }[]).some((e) => e.key === 'recon_stale')).toBe(true);
  });
  it('a failing job is counted, raised after 3 failures, and others still run', async () => {
    const db = d1();
    for (let i = 0; i < 3; i++) await runJob(db, 'broken', async () => { throw new Error('boom'); });
    expect(await runJob(db, 'fine', async () => 42)).toBe(42);
    await monitor(db, async () => {});
    expect(((await health(db)).events as { key: string }[]).some((e) => e.key === 'job_broken')).toBe(true);
  });
  it('raise / resolve keep one open row per problem', async () => {
    const db = d1();
    await raise(db, 'x', 'warn', 'a'); await raise(db, 'x', 'warn', 'b');
    expect(((await health(db)).events as unknown[]).length).toBe(1);
    await resolve(db, 'x');
    expect(((await health(db)).events as unknown[]).length).toBe(0);
  });
});

describe('simulations', () => {
  it('sharp growth: 300 new clients at once — nobody goes past their own limit, total ≤ the sum of limits', async () => {
    const db = d1();
    const plans: [string, number][] = [['lite', 240], ['personal', 570], ['care', 1425], ['growth', 4845], ['pro', 11400]];
    let limits = 0;
    for (let c = 1; c <= 300; c++) {
      const [plan, cents] = plans[c % 5];
      const a = await allotFor(db, c, plan, cents);
      limits += a.g;
      // everyone tries to spend 120% of their limit in $1 steps
      const step = a.g / 4;
      for (let s = 0; s < 6; s++) { const h = await reserve(db, { client: c, provider: 'anthropic', op: 'x', est: step, abs: a.abs, g: a.g, per: a.per }); if (!h) break; await settle(db, h, step); }
    }
    const over = db.raw.prepare(`SELECT COUNT(*) AS n FROM (SELECT l.client_id, SUM(l.usd) AS u, a.g FROM ledger l JOIN allot a ON a.client_id = l.client_id AND a.month = l.per GROUP BY l.client_id HAVING u > a.g + 1e-9)`).get() as { n: number };
    const total = (db.raw.prepare(`SELECT SUM(usd) AS u FROM ledger`).get() as { u: number }).u;
    expect(over.n).toBe(0); expect(total).toBeLessThanOrEqual(limits + 1e-6);
  }, 60000);
  it('no double counting: a voice phrase is written once; the report sums each dollar once', async () => {
    const db = d1();
    await record(db, { provider: 'gemini', op: 'tts', usd: 0.02 });
    const a = await allotFor(db, 5, 'care', 1425);
    const h = (await reserve(db, { client: 5, provider: 'anthropic', op: 'x', est: 1, abs: a.abs, g: a.g, per: a.per }))!;
    await settle(db, h, 0.3);
    const r = await reserveReport(db);
    expect(r.aiSpentMonth).toBeCloseTo(0.32, 4);
    expect(r.aiSpentByClients + r.aiSpentByPlatform).toBeCloseTo(r.aiSpentMonth, 4);
    expect(r.providers.reduce((s, p) => s + p.spentMonth, 0)).toBeCloseTo(r.aiSpentMonth, 3);
  });
});

import { probeAnthropic, readCloudflare } from '../../worker/monitor';
import { handleTts } from '../../worker/tts';
import { vi } from 'vitest';
describe('server-side checks (no Mac needed)', () => {
  const reply = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
  it('Claude probe: no credit is confirmed, the outage is raised; credit back closes it without any client traffic', async () => {
    const db = d1();
    const msgs: string[] = [];
    vi.stubGlobal('fetch', reply(400, { error: { message: 'Your credit balance is too low to access the Anthropic API.' } }));
    await monitor(db, async (t) => { msgs.push(t); }, new Date(), { anthropic: async () => 'k' });
    expect(((await health(db)).events as { key: string }[]).some((e) => e.key === 'anthropic_down')).toBe(true);
    vi.stubGlobal('fetch', reply(200, { content: [], usage: { input_tokens: 8, output_tokens: 1 } }));
    await monitor(db, async (t) => { msgs.push(t); }, new Date(), { anthropic: async () => 'k' });
    expect(((await health(db)).events as { key: string }[]).some((e) => e.key === 'anthropic_down')).toBe(false);
    expect(msgs.length).toBe(1); // one message for the real problem, none for the recovery noise
    const probes = db.raw.prepare(`SELECT COUNT(*) AS n FROM ledger WHERE op LIKE 'probe%' AND status = 'charged'`).get() as { n: number };
    expect(probes.n).toBe(1); // the paid probe is in the ledger, the refused one cost nothing
    vi.unstubAllGlobals();
  });
  it('Claude probe: an unknown error is not called «no credit»', async () => {
    vi.stubGlobal('fetch', reply(529, { error: { message: 'Overloaded' } }));
    expect(await probeAnthropic(d1(), async () => 'k')).toBe('error');
    vi.unstubAllGlobals();
  });
  it('Cloudflare from the server: a token without analytics rights is reported, not guessed', async () => {
    const db = d1();
    await (await import('../../worker/monitor')).ensureMon(db);
    vi.stubGlobal('fetch', reply(200, { data: null, errors: [{ message: 'not authorized' }] }));
    expect(await readCloudflare(db, 't')).toBe('no_access');
    vi.stubGlobal('fetch', reply(200, { data: { viewer: { accounts: [{ aiInferenceAdaptiveGroups: [{ sum: { totalNeurons: 12000 }, dimensions: { date: '2026-11-27' } }] }] } } }));
    expect(await readCloudflare(db, 't')).toBe('ok');
    expect((db.raw.prepare(`SELECT value FROM ai_recon WHERE metric = 'usd_billable'`).get() as { value: number }).value).toBeCloseTo(0.022, 6);
    vi.unstubAllGlobals();
  });
  it('a quiet healthy system sends no message', async () => {
    const db = d1();
    db.raw.exec(`CREATE TABLE IF NOT EXISTS ai_recon (provider TEXT NOT NULL, day TEXT NOT NULL, metric TEXT NOT NULL, value REAL NOT NULL, source TEXT NOT NULL, at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (provider, day, metric));
      INSERT INTO ai_recon VALUES ('anthropic', date('now'), 'usd_30d', 0, 'console-browser', datetime('now'));`);
    await confirmBalance(db, 'anthropic', 40, null, '', 'prepaid');
    await confirmBalance(db, 'gemini', 20, null, '', 'prepaid');
    const msgs: string[] = [];
    await monitor(db, async (t) => { msgs.push(t); });
    expect(msgs).toEqual([]);
  });
});

describe('Gemini free tier never receives client texts', () => {
  it('free tier → 501 (the browser speaks), nothing is sent to Google', async () => {
    const db = d1();
    await confirmBalance(db, 'gemini', 0, null, '', 'free_tier');
    const f = vi.fn(); vi.stubGlobal('fetch', f);
    const r = await handleTts(db, new Request('https://x/api/tts', { method: 'POST', body: JSON.stringify({ text: 'Привет' }) }), 'admin', true, 'env-key');
    expect(r.status).toBe(501); expect(f).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
  it('paid tier: the phrase is spoken and its cost comes from the response usage', async () => {
    const db = d1();
    await confirmBalance(db, 'gemini', 10, null, '', 'prepaid');
    const pcm = btoa(String.fromCharCode(...new Uint8Array(4800)));
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 50 }, candidates: [{ content: { parts: [{ inlineData: { data: pcm, mimeType: 'audio/L16;rate=24000' } }] } }] }), { status: 200 })));
    const r = await handleTts(db, new Request('https://x/api/tts', { method: 'POST', body: JSON.stringify({ text: 'Привет' }) }), 'admin', true, 'env-key');
    expect(r.status).toBe(200);
    const row = db.raw.prepare(`SELECT usd, payer FROM ledger WHERE provider = 'gemini'`).get() as { usd: number; payer: string };
    expect(row.usd).toBeCloseTo((20 * 0.5 + 50 * 6) / 1e6, 9); expect(row.payer).toBe('platform'); // 03.12: Gemini 3.8 Flash-Lite TTS, $6 / 1M audio tokens
    vi.unstubAllGlobals();
  });
});

describe('40% of what was really paid; money held by the MoR is not spendable', () => {
  const sub = (db: any, amount: number) => db.raw.exec(`INSERT INTO leads VALUES (1, 7, 'care', 'u@x.com');
    INSERT INTO invoices (lead_id, status, description, amount, currency, at, paid_at) VALUES (1, 'paid', 'Vaxo subscription', ${amount}, 'USD', datetime('now', '-20 days'), datetime('now', '-20 days'));`);
  it('a $0 «paid» subscription opens no AI limit for a client', async () => {
    const db = d1(); sub(db, 0);
    expect((await wsLimits(db, 7, 'care')).cap).toBe(0);
  });
  it('the owner\'s internal test account keeps its volume (platform cost)', async () => {
    const db = d1(); sub(db, 0); db.raw.exec(`INSERT INTO settings VALUES ('internal_client_ids', '2,7')`);
    expect((await wsLimits(db, 7, 'care')).cap).toBe(1425);
  });
  it('a Creem sale is «in transit», not cash, until the payout', async () => {
    const db = d1();
    db.raw.exec(`ALTER TABLE payments ADD COLUMN method TEXT; INSERT INTO payments (at, lead_id, amount, currency, rate, amount_uah, status, method) VALUES (date('now'), 1, 100, 'USD', 41, 4100, 'ok', 'creem'), (date('now'), 2, 50, 'USD', 41, 2050, 'ok', 'card');`);
    const r = await reserveReport(db);
    expect(r.cashReceived).toBe(50); expect(r.morPending).toBeCloseTo(100 - 0.4 - 3.9, 2);
  });
});

import { configureRouter, keyFor } from '../../worker/router';
describe('test key is separate from production', () => {
  it('only the owner\'s internal test accounts use the test key', () => {
    configureRouter('sk-ant-prod', { key: 'sk-ant-test', clients: [10] });
    expect(keyFor(10)).toBe('sk-ant-test'); expect(keyFor(77)).toBe('sk-ant-prod'); expect(keyFor(undefined)).toBe('sk-ant-prod');
    configureRouter('sk-ant-prod', { key: null, clients: [10] });
    expect(keyFor(10)).toBe('sk-ant-prod');
  });
});
