// Where VAXO sells (Dmitry 28.11). Russia is not a market: no sales, no marketing, no Russian payment instruments. Sanctioned
// territories are closed too. The decision never rests on the IP address alone (VPNs exist), and never on citizenship:
// several signals are combined — the country the person declared, the IP country, the card's country (from the payment
// provider, when it tells us), the browser time zone. A clear blocked signal stops the payment; a mixed picture (a Moscow
// time zone behind a foreign IP) does not block by itself but holds partner payouts and asks the owner to look.
import type { DB } from './partner.js';

/** Russia, Belarus (Ukrainian and EU restrictions), and comprehensively sanctioned countries. Legal review in VAXO_COMPLIANCE_MATRIX.md. */
export const BLOCKED: ReadonlySet<string> = new Set(['RU', 'BY', 'KP', 'IR', 'SY', 'CU']);
/** Occupied Crimea and Sevastopol (ISO 3166-2 UA-43, UA-40), as Cloudflare reports them. */
const BLOCKED_REGIONS = new Set(['UA-43', 'UA-40', '43', '40']);
const RU_TZ = /^(Europe\/(Moscow|Kirov|Volgograd|Astrakhan|Saratov|Ulyanovsk|Samara|Kaliningrad|Minsk|Simferopol)|Asia\/(Yekaterinburg|Omsk|Novosibirsk|Barnaul|Tomsk|Novokuznetsk|Krasnoyarsk|Irkutsk|Chita|Yakutsk|Khandyga|Vladivostok|Ust-Nera|Magadan|Sakhalin|Srednekolymsk|Kamchatka|Anadyr))$/;

export type Signals = { ip?: string | null; region?: string | null; declared?: string | null; card?: string | null; tz?: string | null; past?: string | null };
export type Verdict = { ok: boolean; review: boolean; reason: string };

/** Pure: the same answer for the same signals, so it is testable. */
export function saleVerdict(s: Signals): Verdict {
  const up = (x?: string | null) => (x || '').trim().toUpperCase();
  for (const [k, v] of [['declared', up(s.declared)], ['card', up(s.card)], ['ip', up(s.ip)], ['lead_ip', up(s.past)]] as const) if (v && BLOCKED.has(v)) return { ok: false, review: false, reason: `${k}:${v}` };
  if (s.region && BLOCKED_REGIONS.has(up(s.region))) return { ok: false, review: false, reason: `region:${up(s.region)}` };
  if (s.region && PROVIDER_REVIEW.has(up(s.region))) return { ok: true, review: true, reason: `provider_region:${up(s.region)}` };
  if (s.tz && RU_TZ.test(s.tz)) return { ok: true, review: true, reason: `tz:${s.tz}` }; // may be a VPN; never blocked on this alone
  if (up(s.ip) === 'T1') return { ok: true, review: true, reason: 'ip:tor' };
  return { ok: true, review: false, reason: '' };
}

/** Sales open only where the tax, consumer and payment conditions are checked (VAXO_COMPLIANCE_MATRIX.md, 28.11):
 *  Ukraine; markets with a VAT/GST threshold not yet reached (registration needed only past it). The EU, the UK, India,
 *  Turkey, Kazakhstan and others require VAT registration from the first sale to a consumer — closed until VAXO registers
 *  or sells through a merchant of record. The owner can change the list (setting `sales_open`, comma-separated). */
export const SALES_OPEN_DEFAULT = ['UA', 'US', 'CA', 'AU', 'CH', 'NO'];
/** Regions Anthropic does not serve (supported-countries list): Donetsk, Luhansk, Zaporizhzhia, Kherson. Not blocked by
 *  itself (part of these regions is free Ukraine) — held for the owner's review. */
const PROVIDER_REVIEW = new Set(['UA-14', 'UA-09', 'UA-23', 'UA-65', '14', '09', '23', '65']);
export function marketVerdict(country: string | null | undefined, open: string[] = SALES_OPEN_DEFAULT): Verdict {
  const c = (country || '').toUpperCase();
  if (!c || c === 'XX') return { ok: true, review: true, reason: 'country:unknown' };
  return open.includes(c) ? { ok: true, review: false, reason: '' } : { ok: false, review: false, reason: `market:${c}` };
}
export const salesOpen = async (db: DB) => {
  const v = (await db.prepare("SELECT value FROM settings WHERE key = 'sales_open'").first<{ value: string }>().catch(() => null))?.value;
  return v ? v.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean) : SALES_OPEN_DEFAULT;
};

export const signalsOf = (request: Request): Signals => {
  const cf = (request as Request & { cf?: { country?: string; regionCode?: string } }).cf;
  return { ip: cf?.country ?? null, region: cf?.country === 'UA' ? cf?.regionCode ?? null : null };
};

/** Journal of decisions (events table) and the review flag that holds partner payouts of this lead. */
export async function recordVerdict(db: DB, leadId: number | null, v: Verdict, where: string) {
  if (v.ok && !v.review) return;
  await db.prepare(`INSERT INTO events (kind, path, country) VALUES (?, ?, ?)`).bind(v.ok ? 'geo_review' : 'geo_block', `${where}:${leadId ?? 0}:${v.reason}`.slice(0, 200), v.reason.split(':')[1]?.slice(0, 8) ?? null).run().catch(() => {});
  if (leadId) await db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind('geo_hold_' + leadId, JSON.stringify({ at: new Date().toISOString(), ...v })).run().catch(() => {});
}
export const geoHold = async (db: DB, leadId: number) => !!(await db.prepare('SELECT 1 FROM settings WHERE key = ?').bind('geo_hold_' + leadId).first().catch(() => null));

/** The card's country from the payment provider's answer, if it gives one (field names vary; unknown stays unknown). */
export function cardCountry(d: unknown): string | null {
  const p = (d as { paymentInfo?: Record<string, unknown> } | null)?.paymentInfo;
  const v = p && (p.country || p.cardCountry || p.issuerCountry || p.bankCountry);
  return typeof v === 'string' && /^[A-Za-z]{2,3}$/.test(v) ? v.slice(0, 2).toUpperCase() : null;
}

/** EU + EEA + UK + CH: VAT/GST charged on top of the shown price when VAXO sells there through a merchant of record
 *  (Dmitry 29.11: «показывать цены для ЕС без НДС, налог добавляется при оплате»). */
const VAT_ON_TOP = new Set('AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO GB CH'.split(' '));
export type CountryRules = { sell: boolean; route: 'mono' | 'mor' | 'closed'; priceTax: 'none' | 'on_top'; reason: string };
/** One place that says how a buyer from a country pays: blocked, closed until registration, our card acquiring (Ukraine
 *  and threshold markets), or a merchant of record (when connected: setting `mor_countries`). Pure, so it is testable. */
export function countryRules(cc: string | null | undefined, open: string[] = SALES_OPEN_DEFAULT, mor: string[] = []): CountryRules {
  const c = (cc || '').toUpperCase();
  if (BLOCKED.has(c)) return { sell: false, route: 'closed', priceTax: 'none', reason: 'sanctions' };
  if (mor.includes(c) || (mor.includes('*') && !open.includes(c))) return { sell: true, route: 'mor', priceTax: VAT_ON_TOP.has(c) ? 'on_top' : 'none', reason: 'mor' };
  if (!c || c === 'XX' || open.includes(c)) return { sell: true, route: 'mono', priceTax: 'none', reason: c ? 'open' : 'unknown' };
  return { sell: false, route: 'closed', priceTax: VAT_ON_TOP.has(c) ? 'on_top' : 'none', reason: 'vat_registration' };
}
