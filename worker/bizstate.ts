// The Eye (27.11, Dmitry): buildings from the real business objects of a project and honest states.
//  ok   — works (a live site, booking on, requests answered)
//  warn — needs you (a request waiting more than 2 hours, a review waiting for approval)
//  err  — something broke (payments set up but the last ones failed)
//  idle — nothing happened for 30 days
// Something that is simply not set up (no payments, booking off) is NOT shown as an error: it is not shown at all,
// unless the person asked for it. Every object says what to do and opens the right tab of the project.
import type { DB } from './partner.js';

export type BizObj = { kind: 'site' | 'crm' | 'book' | 'rev' | 'partner' | 'pay'; st: 'ok' | 'warn' | 'err' | 'idle'; label: string; tab: string; n?: number };
// The Eye п.5 (29.11): growth for verified achievements, not for messages — a live site (+floor), the first request (a sign),
// the first real payment (a golden roof), a finished task in the project (an antenna).
export type BizAch = { site: boolean; lead: boolean; paid: boolean; auto: boolean };
export type BizCity = { project: number; biz: number; name: string; objs: BizObj[]; links: [string, string, number][]; ach?: BizAch };

const ago = (s: string | null | undefined) => (s ? Date.now() - Date.parse(String(s).replace(' ', 'T') + 'Z') : Infinity);

// Labels in the person's language (28.11: they were Russian for everyone).
const LB: Record<string, Record<string, string>> = {
  ru: { site: 'Сайт работает', leadsW: 'Заявки: {n} ждут ответа', leads: 'Заявки: {n}', book: 'Запись: {n} впереди', revW: 'Отзывы: {n} ждут одобрения', rev: 'Отзывы: {n}', partner: 'Партнёры: {n}', payErr: 'Оплаты: последние не прошли', pay: 'Оплаты подключены' },
  ua: { site: 'Сайт працює', leadsW: 'Заявки: {n} чекають відповіді', leads: 'Заявки: {n}', book: 'Запис: {n} попереду', revW: 'Відгуки: {n} чекають схвалення', rev: 'Відгуки: {n}', partner: 'Партнери: {n}', payErr: 'Оплати: останні не пройшли', pay: 'Оплати підключені' },
  en: { site: 'Site is live', leadsW: 'Requests: {n} waiting for a reply', leads: 'Requests: {n}', book: 'Bookings: {n} ahead', revW: 'Reviews: {n} waiting for approval', rev: 'Reviews: {n}', partner: 'Partners: {n}', payErr: 'Payments: the last ones failed', pay: 'Payments connected' },
};

export async function bizCity(db: DB, clientId: number, lang = 'ru'): Promise<BizCity[]> {
  const L = LB[lang] || LB.en, f = (k: string, n?: number | null) => L[k].replace('{n}', String(n || 0));
  const projects = (await db.prepare('SELECT p.id, p.name, p.biz_id FROM ws_projects p JOIN biz b ON b.id = p.biz_id AND b.owner_id = ? WHERE p.client_id = ? ORDER BY p.id DESC LIMIT 8').bind(clientId, clientId).all<{ id: number; name: string; biz_id: number }>().catch(() => ({ results: [] as { id: number; name: string; biz_id: number }[] }))).results || [];
  // 05.12: the projects were read one after another (~9 reads each, 70+ round trips — the Eye opened 2 s late); now together
  const one = async (p: (typeof projects)[number]): Promise<BizCity> => {
    const bz = p.biz_id, objs: BizObj[] = [];
    const page = await db.prepare('SELECT slug, data FROM biz_pages WHERE biz_id = ? AND kind = ?').bind(bz, 'site').first<{ slug: string; data: string }>().catch(() => null);
    const leads = await db.prepare(`SELECT COUNT(*) AS n, SUM(status = 'new' AND at < datetime('now', '-2 hours')) AS waiting, MAX(at) AS last FROM biz_leads WHERE biz_id = ?`).bind(bz).first<{ n: number; waiting: number | null; last: string | null }>().catch(() => null);
    const book = page ? (JSON.parse(page.data || '{}').book?.on ? await db.prepare(`SELECT COUNT(*) AS n FROM biz_bookings WHERE biz_id = ? AND status != 'cancelled' AND at >= date('now')`).bind(bz).first<{ n: number }>().catch(() => ({ n: 0 })) : null) : null;
    const rev = await db.prepare(`SELECT SUM(status = 'new') AS waiting, COUNT(*) AS n FROM biz_reviews WHERE biz_id = ?`).bind(bz).first<{ waiting: number | null; n: number }>().catch(() => null);
    const refs = await db.prepare('SELECT COUNT(*) AS n FROM biz_refs WHERE biz_id = ?').bind(bz).first<{ n: number }>().catch(() => null);
    const payKeys = await db.prepare('SELECT 1 FROM settings WHERE key = ?').bind('sitepay_' + bz).first().catch(() => null);
    const pays = payKeys ? ((await db.prepare('SELECT value FROM settings WHERE key LIKE ? ORDER BY rowid DESC LIMIT 5').bind(`sp_${bz}_%`).all<{ value: string }>().catch(() => ({ results: [] as { value: string }[] }))).results || []).map((r) => { try { return JSON.parse(r.value) as { status?: string }; } catch { return {}; } }) : [];

    if (page) objs.push({ kind: 'site', st: 'ok', label: f('site'), tab: 'site' }); // a live page works; «no requests» belongs to the CRM
    objs.push({ kind: 'crm', st: (leads?.waiting || 0) > 0 ? 'warn' : !leads?.n || ago(leads.last) > 30 * 864e5 ? 'idle' : 'ok', label: (leads?.waiting || 0) > 0 ? f('leadsW', leads!.waiting) : f('leads', leads?.n), tab: 'crm', n: leads?.n || 0 });
    if (book) objs.push({ kind: 'book', st: 'ok', label: f('book', book.n), tab: 'book', n: book.n });
    if (rev?.n) objs.push({ kind: 'rev', st: (rev.waiting || 0) > 0 ? 'warn' : 'ok', label: (rev.waiting || 0) > 0 ? f('revW', rev.waiting) : f('rev', rev.n), tab: 'rev' });
    if (refs?.n) objs.push({ kind: 'partner', st: 'ok', label: f('partner', refs.n), tab: 'partner', n: refs.n });
    // Payments only when the owner set them up; an error only when real payments failed.
    if (payKeys) { const failed = pays.length >= 2 && pays.slice(0, 2).every((x) => x.status === 'failed'); objs.push({ kind: 'pay', st: failed ? 'err' : 'ok', label: failed ? f('payErr') : f('pay'), tab: 'pay' }); }
    // Real links of the business flow, with how many things went that way.
    const links: [string, string, number][] = [];
    if (page) links.push(['site', 'crm', leads?.n || 0]);
    if (book) links.push(['crm', 'book', book.n]);
    if (payKeys) links.push([book ? 'book' : 'crm', 'pay', pays.length]);
    if (refs?.n) links.push(['partner', 'site', refs.n]);
    const paidOne = await db.prepare('SELECT 1 FROM settings WHERE key LIKE ? AND value LIKE ? LIMIT 1').bind(`sp_${bz}_%`, '%"st":"paid"%').first().catch(() => null);
    const auto = await db.prepare('SELECT 1 FROM tasks WHERE project_id = ? AND client_id = ? AND ok = 1 LIMIT 1').bind(p.id, clientId).first().catch(() => null);
    const ach: BizAch = { site: !!page, lead: (leads?.n || 0) > 0, paid: !!paidOne, auto: !!auto };
    return { project: p.id, biz: bz, name: p.name, objs, links, ach };
  };
  return Promise.all(projects.map(one));
}
