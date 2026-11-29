import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { cardCountry, marketVerdict, saleVerdict } from '../../worker/geo';
import { clawback, holdDaysFor } from '../../worker/payouts';

describe('saleVerdict: several signals, never the IP alone', () => {
  it('blocks Russia by any hard signal', () => {
    expect(saleVerdict({ ip: 'RU' }).ok).toBe(false);
    expect(saleVerdict({ ip: 'DE', card: 'RU' }).ok).toBe(false);
    expect(saleVerdict({ ip: 'NL', declared: 'ru' }).ok).toBe(false);
    expect(saleVerdict({ ip: 'UA', region: 'UA-43' }).ok).toBe(false); // occupied Crimea
  });
  it('a Moscow time zone behind a foreign IP is held for review, not blocked (VPN or a person abroad)', () => {
    const v = saleVerdict({ ip: 'DE', tz: 'Europe/Moscow' });
    expect(v.ok).toBe(true); expect(v.review).toBe(true);
  });
  it('regions Anthropic does not serve go to review', () => expect(saleVerdict({ ip: 'UA', region: 'UA-23' }).review).toBe(true));
  it('an ordinary buyer passes', () => expect(saleVerdict({ ip: 'UA', tz: 'Europe/Kyiv' })).toEqual({ ok: true, review: false, reason: '' }));
  it('reads the card country when the provider gives it', () => {
    expect(cardCountry({ paymentInfo: { country: 'ru' } })).toBe('RU');
    expect(cardCountry({ paymentInfo: { maskedPan: '4444' } })).toBeNull();
  });
});

describe('marketVerdict: sales open only where conditions are checked', () => {
  it('Ukraine and threshold markets are open; VAT-from-first-sale markets are closed', () => {
    expect(marketVerdict('UA').ok).toBe(true);
    expect(marketVerdict('US').ok).toBe(true);
    expect(marketVerdict('DE').ok).toBe(false);
    expect(marketVerdict('GB').ok).toBe(false);
    expect(marketVerdict('DE', ['DE']).ok).toBe(true);
  });
});

describe('partner holds and clawback', () => {
  it('the hold is never shorter than our 14-day refund window', () => {
    expect(holdDaysFor('US')).toBe(14); expect(holdDaysFor('DE')).toBe(14); expect(holdDaysFor(null)).toBe(14);
  });
  it('a chargeback after payout offsets the paid commission once; unpaid commission is cancelled', async () => {
    const raw = new DatabaseSync(':memory:');
    raw.exec(`CREATE TABLE payouts (id INTEGER PRIMARY KEY AUTOINCREMENT, partner_id INTEGER, lead_id INTEGER, kind TEXT, rate INTEGER, base_usd REAL, amount_usd REAL, status TEXT DEFAULT 'due', created_at TEXT DEFAULT (datetime('now')), paid_at TEXT, UNIQUE (lead_id, kind));
      CREATE TABLE events (kind TEXT, path TEXT, country TEXT);
      INSERT INTO payouts (partner_id, lead_id, kind, rate, base_usd, amount_usd, status) VALUES (1, 9, 'referral', 50, 2683.45, 1341.73, 'paid'), (2, 9, 'team', 10, 2683.45, 268.35, 'due');`);
    const stmt = (sql: string, a: unknown[] = []): any => ({ bind: (...x: unknown[]) => stmt(sql, x), first: async () => raw.prepare(sql).get(...(a as never[])) ?? null, all: async () => ({ results: raw.prepare(sql).all(...(a as never[])) }), run: async () => { const r = raw.prepare(sql).run(...(a as never[])); return { meta: { changes: Number(r.changes) } }; } });
    const db = { prepare: (s: string) => stmt(s) } as never;
    expect(await clawback(db, 9, 'chargeback')).toEqual({ cancelled: 1, offset: 1 });
    expect(await clawback(db, 9, 'chargeback')).toEqual({ cancelled: 0, offset: 0 }); // idempotent
    const sum = raw.prepare(`SELECT SUM(amount_usd) AS s FROM payouts WHERE partner_id = 1 AND status != 'cancelled'`).get() as { s: number };
    expect(sum.s).toBeCloseTo(0, 6);
  });
});

import { countryRules } from '../../worker/geo';
describe('countryRules: one answer per buyer country', () => {
  it('sanctions closed, Ukraine on our acquiring, EU closed until a merchant of record, then VAT on top', () => {
    expect(countryRules('RU').sell).toBe(false);
    expect(countryRules('UA')).toMatchObject({ sell: true, route: 'mono', priceTax: 'none' });
    expect(countryRules('DE')).toMatchObject({ sell: false, reason: 'vat_registration' });
    expect(countryRules('DE', undefined, ['*'])).toMatchObject({ sell: true, route: 'mor', priceTax: 'on_top' });
    expect(countryRules('RU', undefined, ['*']).sell).toBe(false);
    expect(countryRules('US', undefined, ['*']).route).toBe('mono');
  });
});
