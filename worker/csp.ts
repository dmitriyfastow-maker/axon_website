// 10.12.2026: CSP violation reports (Report-Only now; enforcing later, page by page, once reports are clean).
// Browsers send either the old `report-uri` JSON ({"csp-report": {...}}) or the Reporting API list
// ([{type:"csp-violation", body:{...}}]). We keep only aggregates — directive, blocked origin, page path, count — never
// query strings, IPs or user data, and every network is rate-limited so the endpoint can't be used to fill the database.
import type { DB } from './partner.js';
import { ipTag, overLimit } from './ratelimit.js';

export type Viol = { directive: string; blocked: string; page: string };

/** Origin only (no path/query); inline/eval/data/blob keep their keyword. */
export function cleanUri(u: unknown): string {
  const s = String(u ?? '').trim().slice(0, 300);
  if (!s) return '';
  if (/^(inline|eval|data|blob|self|wasm-eval|trusted-types-sink)$/i.test(s)) return s.toLowerCase();
  try { const x = new URL(s); return x.protocol === 'data:' || x.protocol === 'blob:' ? x.protocol.slice(0, -1) : x.origin; } catch { return s.split(/[?#]/)[0].slice(0, 120); }
}
export const cleanPage = (u: unknown) => { try { return new URL(String(u)).pathname.slice(0, 120); } catch { return ''; } };

/** Both report formats → a list of clean violations (at most 20 per request). */
export function parseReports(body: unknown): Viol[] {
  const out: Viol[] = [];
  const one = (r: Record<string, unknown> | undefined) => {
    if (!r || typeof r !== 'object') return;
    const directive = String(r['effective-directive'] ?? r.effectiveDirective ?? r['violated-directive'] ?? '').split(' ')[0].slice(0, 40);
    const blocked = cleanUri(r['blocked-uri'] ?? r.blockedURL);
    const page = cleanPage(r['document-uri'] ?? r.documentURL);
    if (directive) out.push({ directive, blocked, page });
  };
  if (Array.isArray(body)) for (const x of body.slice(0, 20)) one((x as { body?: Record<string, unknown> })?.body);
  else one((body as { 'csp-report'?: Record<string, unknown> })?.['csp-report']);
  return out.slice(0, 20);
}

export async function handleCsp(db: DB, request: Request): Promise<Response> {
  const ok = new Response(null, { status: 204 });
  if (request.method !== 'POST') return new Response(null, { status: 405 });
  if (Number(request.headers.get('content-length') || 0) > 16_000) return ok;
  if (await overLimit(db, 'csp:' + (await ipTag(request, 'csp')), 60, 60)) return ok; // silent: a browser never retries
  const list = parseReports(await request.json().catch(() => null));
  if (!list.length) return ok;
  await db.prepare(`CREATE TABLE IF NOT EXISTS csp_reports (directive TEXT NOT NULL, blocked TEXT NOT NULL, page TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0,
    first TEXT NOT NULL DEFAULT (datetime('now')), last TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (directive, blocked, page))`).run().catch(() => {});
  for (const v of list) {
    await db.prepare(`INSERT INTO csp_reports (directive, blocked, page, n) VALUES (?, ?, ?, 1)
      ON CONFLICT (directive, blocked, page) DO UPDATE SET n = n + 1, last = datetime('now')`).bind(v.directive, v.blocked, v.page).run().catch(() => {});
  }
  return ok;
}
