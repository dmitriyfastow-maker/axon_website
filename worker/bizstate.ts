// The Eye (27.11, Dmitry): buildings from the real business objects of a project and honest states.
//  ok   — works (a live site, booking on, requests answered)
//  warn — needs you (a request waiting more than 2 hours, a review waiting for approval)
//  err  — something broke (payments set up but the last ones failed)
//  idle — nothing happened for 30 days
// Something that is simply not set up (no payments, booking off) is NOT shown as an error: it is not shown at all,
// unless the person asked for it. Every object says what to do and opens the right tab of the project.
import type { DB } from './partner.js';

export type BizObj = { kind: 'site' | 'crm' | 'book' | 'rev' | 'partner' | 'pay'; st: 'ok' | 'warn' | 'err' | 'idle'; label: string; tab: string; n?: number };
export type BizCity = { project: number; biz: number; name: string; objs: BizObj[]; links: [string, string, number][] };

const ago = (s: string | null | undefined) => (s ? Date.now() - Date.parse(String(s).replace(' ', 'T') + 'Z') : Infinity);

export async function bizCity(db: DB, clientId: number): Promise<BizCity[]> {
  const projects = (await db.prepare('SELECT p.id, p.name, p.biz_id FROM ws_projects p JOIN biz b ON b.id = p.biz_id AND b.owner_id = ? WHERE p.client_id = ? ORDER BY p.id DESC LIMIT 8').bind(clientId, clientId).all<{ id: number; name: string; biz_id: number }>().catch(() => ({ results: [] as { id: number; name: string; biz_id: number }[] }))).results || [];
  const out: BizCity[] = [];
  for (const p of projects) {
    const bz = p.biz_id, objs: BizObj[] = [];
    const page = await db.prepare('SELECT slug, data FROM biz_pages WHERE biz_id = ? AND kind = ?').bind(bz, 'site').first<{ slug: string; data: string }>().catch(() => null);
    const leads = await db.prepare(`SELECT COUNT(*) AS n, SUM(status = 'new' AND at < datetime('now', '-2 hours')) AS waiting, MAX(at) AS last FROM biz_leads WHERE biz_id = ?`).bind(bz).first<{ n: number; waiting: number | null; last: string | null }>().catch(() => null);
    const book = page ? (JSON.parse(page.data || '{}').book?.on ? await db.prepare(`SELECT COUNT(*) AS n FROM biz_bookings WHERE biz_id = ? AND status != 'cancelled' AND at >= date('now')`).bind(bz).first<{ n: number }>().catch(() => ({ n: 0 })) : null) : null;
    const rev = await db.prepare(`SELECT SUM(status = 'new') AS waiting, COUNT(*) AS n FROM biz_reviews WHERE biz_id = ?`).bind(bz).first<{ waiting: number | null; n: number }>().catch(() => null);
    const refs = await db.prepare('SELECT COUNT(*) AS n FROM biz_refs WHERE biz_id = ?').bind(bz).first<{ n: number }>().catch(() => null);
    const payKeys = await db.prepare('SELECT 1 FROM settings WHERE key = ?').bind('sitepay_' + bz).first().catch(() => null);
    const pays = payKeys ? ((await db.prepare('SELECT value FROM settings WHERE key LIKE ? ORDER BY rowid DESC LIMIT 5').bind(`sp_${bz}_%`).all<{ value: string }>().catch(() => ({ results: [] as { value: string }[] }))).results || []).map((r) => { try { return JSON.parse(r.value) as { status?: string }; } catch { return {}; } }) : [];

    if (page) objs.push({ kind: 'site', st: 'ok', label: 'Сайт работает', tab: 'site' }); // a live page works; «no requests» belongs to the CRM
    objs.push({ kind: 'crm', st: (leads?.waiting || 0) > 0 ? 'warn' : !leads?.n || ago(leads.last) > 30 * 864e5 ? 'idle' : 'ok', label: (leads?.waiting || 0) > 0 ? `Заявки: ${leads!.waiting} ждут ответа` : `Заявки: ${leads?.n || 0}`, tab: 'crm', n: leads?.n || 0 });
    if (book) objs.push({ kind: 'book', st: 'ok', label: `Запись: ${book.n} впереди`, tab: 'book', n: book.n });
    if (rev?.n) objs.push({ kind: 'rev', st: (rev.waiting || 0) > 0 ? 'warn' : 'ok', label: (rev.waiting || 0) > 0 ? `Отзывы: ${rev.waiting} ждут одобрения` : `Отзывы: ${rev.n}`, tab: 'rev' });
    if (refs?.n) objs.push({ kind: 'partner', st: 'ok', label: `Партнёры: ${refs.n}`, tab: 'partner', n: refs.n });
    // Payments only when the owner set them up; an error only when real payments failed.
    if (payKeys) { const failed = pays.length >= 2 && pays.slice(0, 2).every((x) => x.status === 'failed'); objs.push({ kind: 'pay', st: failed ? 'err' : 'ok', label: failed ? 'Оплаты: последние не прошли' : 'Оплаты подключены', tab: 'pay' }); }
    // Real links of the business flow, with how many things went that way.
    const links: [string, string, number][] = [];
    if (page) links.push(['site', 'crm', leads?.n || 0]);
    if (book) links.push(['crm', 'book', book.n]);
    if (payKeys) links.push([book ? 'book' : 'crm', 'pay', pays.length]);
    if (refs?.n) links.push(['partner', 'site', refs.n]);
    out.push({ project: p.id, biz: bz, name: p.name, objs, links });
  }
  return out;
}
