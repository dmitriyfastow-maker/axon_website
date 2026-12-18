import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { NET } from '../../worker/payouts';
import { cleanBook } from '../../worker/booking';
import { shapeReply } from '../../worker/workspace';
import { NET_SHARE, PARTNERS_TEXT, PAYOUT, RATES, payoutLine } from '../../src/data/partners';
import { PAY_LIVE, PROOF } from '../../src/data/home-proof';

describe('the public pages say only what is true', () => {
  it('partner sums use the same share as the ledger', () => expect(NET_SHARE).toBe(NET));
  it('rates stay 50 / 30, one level', () => expect([RATES.agencyOwn, RATES.agencyRenewal, RATES.team, RATES.viral]).toEqual([50, 30, 0, 0]));
  it('no payout method or provider is named until one is connected', () => {
    if (PAYOUT.provider) return;
    for (const l of ['en', 'ru', 'ua'] as const) expect(payoutLine(l)).not.toMatch(/payoneer|wise|merchant of record|whop|creem/i);
  });
  it('partner texts promise no lifetime income', () => {
    for (const l of ['en', 'ru', 'ua'] as const) expect(JSON.stringify(PARTNERS_TEXT[l])).not.toMatch(/for life|forever|навсегда|назавжди|start and earn/i);
  });
  it('the three languages carry the same blocks', () => {
    const shape = (o: unknown): unknown => (Array.isArray(o) ? o.map(shape) : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, shape(v)])) : typeof o);
    expect(shape(PROOF.ru)).toEqual(shape(PROOF.en)); expect(shape(PROOF.ua)).toEqual(shape(PROOF.en));
    expect(PAY_LIVE).toBe(false);
  });
  it('the home page does not name the retired made-up cases', () => expect(readFileSync('src/data/home-proof.ts', 'utf8')).not.toMatch(/Lumi|Nordvik|Halden|Sable|Meridian/));
});

describe('seen live on 18.12', () => {
  it('booking keeps the time zone of the owner', () => expect(cleanBook({ tz: 'Europe/Dublin' })?.tz).toBe('Europe/Dublin'));
  it('an APP marker without a page never reaches the chat', () => expect(shapeReply('Прибыль $2360.\n\n[[APP: Калькулятор]]\n\nГотово.', 'chat', 'посчитай', 'ru').reply).not.toContain('[['));
});
