// Client cabinets (Decision 16): vaxogroup.com/me/. Sign-in without passwords — a one-time code by email (Resend) or
// Google. All the client's projects in one place: progress %, revision counter, confirmed brief, payments, the
// strategy document, bonuses (5% cashback, tasks), level and the next step. Without signing in, the personal project
// link (/me/?t=<room>) shows that one project, like the project chat does.
import { tokKey, tokPair } from './sesstok.js';
import { buildTool, toolMarker, toolsIn } from './tools.js';
import type { AiBinding } from './chat.js';
import { allowance } from './allowance.js';
import type { DB } from './partner.js';
import type { Notify } from './deals.js';
import { mailReady, sendMail } from './mail.js';
import { clientInvite } from './referrals.js';
import { ipTag, overAny, overLimit } from './ratelimit.js';

export interface CabinetEnv { GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string; FILES?: unknown }

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });
const hex = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');
async function sha(s: string) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function pbkdf2(password: string, saltHex: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = new Uint8Array(saltHex.match(/../g)!.map((h) => parseInt(h, 16)));
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256);
  return Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, '0')).join('');
}
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i;
const ROOM_RE = /^[a-f0-9]{24}$/;
const COOKIE = 'vaxo_me';
const cookie = (req: Request, name: string) => (req.headers.get('Cookie') || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`))?.[1] || '';
const setCookie = (name: string, value: string, maxAge: number) => `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;

/** X8: absolute lifetime of a client session, in days (server check + cookie). */
export const SESSION_DAYS = 90;

export const LEVELS = [{ id: 'start', from: 0 }, { id: 'pro', from: 1000 }, { id: 'vip', from: 5000 }];
export const BONUS = { cashback: 0.05, profile: 5, review: 10, maxShare: 0.2, months: 12 };

const DISPOSABLE = /^(mailinator\.com|guerrillamail\.(com|net|org|biz|de)|sharklasers\.com|grr\.la|10minutemail\.(com|net)|temp-mail\.(org|io)|tempmail\.(com|net|dev|plus)|tempmailo\.com|tmpmail\.(org|net)|yopmail\.(com|fr|net)|trashmail\.(com|de|net)|getnada\.com|nada\.email|dispostable\.com|maildrop\.cc|mohmal\.com|emailondeck\.com|fakeinbox\.com|throwawaymail\.com|mintemail\.com|mytemp\.email|tempr\.email|discard\.email|spamgourmet\.com|moakt\.com|burnermail\.io|mail\.tm|mail\.gw|1secmail\.(com|net|org)|emailfake\.com|inboxkitten\.com|tempinbox\.com|minuteinbox\.com|dropmail\.me|10mail\.org|byom\.de|crazymailing\.com|tempail\.com|luxusmail\.org|wegwerfmail\.de|spambox\.us)$/i;

export async function sessionClient(db: DB, req: Request): Promise<{ id: number; email: string | null; name: string | null; profile: string | null; marketing: number; email_verified_at: string | null } | null> {
  // 13.12: Vax for Chrome sends the same session in X-Vax-Session (read with chrome.cookies) when Chrome does not
  // attach the cookie to side-panel requests. A custom header cannot be sent cross-site without CORS, so no CSRF.
  const t = cookie(req, COOKIE) || req.headers.get('X-Vax-Session') || '';
  if (!/^[a-f0-9]{64}$/.test(t)) return null;
  // 09.12 security audit (X8): a session lives at most SESSION_DAYS from sign-in on the server too (a stolen cookie
  // no longer works forever). client_sessions.created_at exists since migration 0021.
  return db.prepare(`SELECT c.id, c.email, c.name, c.profile, c.marketing, c.email_verified_at FROM client_sessions s JOIN clients c ON c.id = s.client_id WHERE s.token IN (?, ?) AND s.created_at > datetime('now', '-${SESSION_DAYS} days')`).bind(...(await tokPair(t))).first();
}

/** Bonus balance in USD: everything earned in the last 12 months minus everything spent. */
export async function bonusBalance(db: DB, clientId: number | null, leadIds: number[]): Promise<number> {
  const ids = leadIds.length ? leadIds : [0];
  const r = await db
    .prepare(`SELECT COALESCE(SUM(amount_usd), 0) AS n FROM bonuses WHERE (client_id = ? OR lead_id IN (${ids.map(() => '?').join(',')}))
              AND (amount_usd < 0 OR at > datetime('now', '-${BONUS.months} months'))`)
    .bind(clientId ?? -1, ...ids)
    .first<{ n: number }>();
  return Math.max(0, Math.round((r?.n ?? 0) * 100) / 100);
}

/** 5% of a payment back as bonuses (called when the owner records a payment). */
export async function cashback(db: DB, leadId: number, usd: number, paymentId: number | null) {
  const amt = Math.round(usd * BONUS.cashback * 100) / 100;
  if (!(amt > 0)) return;
  const l = await db.prepare('SELECT client_id FROM leads WHERE id = ?').bind(leadId).first<{ client_id: number | null }>();
  await db.prepare(`INSERT INTO bonuses (client_id, lead_id, kind, amount_usd, note) VALUES (?, ?, 'cashback', ?, ?)`).bind(l?.client_id ?? null, leadId, amt, paymentId ? `payment:${paymentId}` : null).run();
}

async function projects(db: DB, where: string, ...args: unknown[]) {
  const leads = (await db
    .prepare(`SELECT id, created_at, name, COALESCE(service, interest, '') AS what, status, stage, progress, stage_due, room, promo, lang,
                     revisions_used, revisions_total, brief_confirmed_at, strategy_url, value_usd
              FROM leads WHERE ${where} AND status != 'archived' ORDER BY id DESC LIMIT 50`)
    .bind(...args)
    .all<Record<string, any>>()).results;
  for (const l of leads) {
    l.revisions_total = l.revisions_total ?? (l.promo ? 5 : 2);
    l.payments = (await db.prepare(`SELECT at, amount, currency, part FROM payments WHERE lead_id = ? AND status = 'ok' ORDER BY at`).bind(l.id).all()).results;
    l.reviewed = !!(await db.prepare('SELECT 1 FROM reviews WHERE lead_id = ?').bind(l.id).first());
    delete l.promo;
  }
  return leads;
}

async function paidUsd(db: DB, leadIds: number[]): Promise<number> {
  if (!leadIds.length) return 0;
  const rows = (await db.prepare(`SELECT amount, currency, rate, amount_uah FROM payments WHERE status = 'ok' AND lead_id IN (${leadIds.map(() => '?').join(',')})`).bind(...leadIds).all<{ amount: number; currency: string; rate: number; amount_uah: number }>()).results;
  const usdRate = (await db.prepare(`SELECT rate FROM payments WHERE currency = 'USD' ORDER BY id DESC LIMIT 1`).first<{ rate: number }>())?.rate || 41.5;
  return Math.round(rows.reduce((s, p) => s + (p.currency === 'USD' ? p.amount : p.amount_uah / usdRate), 0));
}

/** Ecosystem facts for the cabinet's checklist and badges: connected sites, requests they brought, friends referred.
 *  Every part is optional — a missing table (migration not applied yet) just leaves zeros. */
async function ecosystem(db: DB, me: { id: number; email: string | null; email_verified_at: string | null }) {
  const eco = { sites: 0, bizLeads: 0, partner: false, friends: 0 };
  try {
    eco.sites = (await db.prepare('SELECT COUNT(*) AS n FROM biz WHERE owner_id = ?').bind(me.id).first<{ n: number }>())?.n ?? 0;
    if (me.email && me.email_verified_at) eco.sites += (await db.prepare('SELECT COUNT(*) AS n FROM biz_members WHERE email = ?').bind(me.email.toLowerCase()).first<{ n: number }>())?.n ?? 0;
    eco.bizLeads = (await db.prepare('SELECT COUNT(*) AS n FROM biz_leads WHERE biz_id IN (SELECT id FROM biz WHERE owner_id = ?)').bind(me.id).first<{ n: number }>())?.n ?? 0;
  } catch { /* biz tables not migrated yet */ }
  try {
    if (me.email && me.email_verified_at) {
      const p = await db.prepare('SELECT id FROM partners WHERE lower(email) = ?').bind(me.email.toLowerCase()).first<{ id: number }>();
      if (p) {
        eco.partner = true;
        eco.friends = (await db.prepare(`SELECT COUNT(*) AS n FROM leads d JOIN links r ON r.slug = d.ref WHERE r.partner_id = ? AND lower(trim(COALESCE(d.contact, ''))) != ?`).bind(p.id, me.email.toLowerCase()).first<{ n: number }>())?.n ?? 0;
      }
    }
  } catch { /* partner tables differ — no referral facts */ }
  return eco;
}

async function linkLeads(db: DB, clientId: number, email: string | null, room: string | null) {
  if (email) await db.prepare(`UPDATE leads SET client_id = ? WHERE client_id IS NULL AND (lower(email_addr) = ? OR lower(trim(contact)) = ?)`).bind(clientId, email, email).run();
  if (room && ROOM_RE.test(room)) await db.prepare('UPDATE leads SET client_id = ? WHERE room = ? AND client_id IS NULL').bind(clientId, room).run();
  await db.prepare(`UPDATE bonuses SET client_id = ? WHERE client_id IS NULL AND lead_id IN (SELECT id FROM leads WHERE client_id = ?)`).bind(clientId, clientId).run();
}

/** 09.12 security audit (A1, account pre-hijack): someone may register a password on an e-mail that is not theirs. When
 *  the real owner first proves the e-mail (code or Google), that unproven password and every session opened with it go. */
export async function dropUnprovenPassword(db: DB, email: string, request?: Request) {
  const c = await db.prepare('SELECT id FROM clients WHERE email = ? AND email_verified_at IS NULL AND pass_hash IS NOT NULL').bind(email).first<{ id: number }>().catch(() => null);
  if (!c) return false;
  // The same person confirming from the session the password opened keeps it (the normal «register, then confirm» path).
  if (request && (await sessionClient(db, request).catch(() => null))?.id === c.id) return false;
  await db.prepare('UPDATE clients SET pass_hash = NULL, pass_salt = NULL WHERE id = ?').bind(c.id).run();
  await db.prepare('DELETE FROM client_sessions WHERE client_id = ?').bind(c.id).run();
  return true;
}
async function startSession(db: DB, clientId: number) {
  const token = hex(32);
  await db.prepare('INSERT INTO client_sessions (token, client_id) VALUES (?, ?)').bind(await tokKey(token), clientId).run();
  // X8: old sessions of this person are cleaned up now and then (expired ones only).
  await db.prepare(`DELETE FROM client_sessions WHERE client_id = ? AND created_at <= datetime('now', '-${SESSION_DAYS} days')`).bind(clientId).run().catch(() => {});
  return setCookie(COOKIE, token, 60 * 60 * 24 * SESSION_DAYS);
}

const CODE_MAIL: Record<string, [string, string]> = {
  en: ['Your Vaxo sign-in link', 'Sign in with one tap:\n{link}\n\nOr enter the code: {code}\n\nBoth work for 15 minutes. If you did not ask for this, just ignore this letter.\n\n— Vax, Vaxo'],
  ru: ['Ссылка для входа в Vaxo', 'Войти в одно касание:\n{link}\n\nИли введите код: {code}\n\nОбе работают 15 минут. Если вы этого не запрашивали, просто проигнорируйте письмо.\n\n— Vax, Vaxo'],
  ua: ['Посилання для входу у Vaxo', 'Увійти одним дотиком:\n{link}\n\nАбо введіть код: {code}\n\nОбидва працюють 15 хвилин. Якщо ви цього не запитували, просто проігноруйте лист.\n\n— Vax, Vaxo'],
};

/** The subscription invoice waiting to be paid, for the "pay" button in the cabinet. */
async function openInvoice(db: DB, ids: number[]) {
  if (!ids.length) return null;
  const r = await db.prepare(`SELECT token FROM invoices WHERE lead_id IN (${ids.map(() => '?').join(',')}) AND status = 'open' AND description LIKE 'Vaxo %' ORDER BY id DESC LIMIT 1`).bind(...ids).first<{ token: string }>().catch(() => null);
  return r ? `/invoice/?t=${r.token}` : null;
}

/** /api/me and /api/me/<action>. */
async function myTools(db: DB, ids: number[]) {
  if (!ids.length) return [];
  const { results } = await db.prepare(`SELECT text FROM messages WHERE lead_id IN (${ids.map(() => '?').join(',')}) AND sender = 'ai' AND text LIKE '%[[TOOL:%' ORDER BY id DESC LIMIT 12`).bind(...ids).all<{ text: string }>();
  return results.map((r) => toolsIn(r.text)).filter(Boolean);
}

export async function handleCabinet(db: DB, env: CabinetEnv, request: Request, path: string, notify: Notify, ai?: AiBinding): Promise<Response> {
  const url = new URL(request.url);
  const b = request.method === 'POST' ? ((await request.json().catch(() => ({}))) as Record<string, unknown>) : {};
  const str = (k: string, max: number) => (typeof b[k] === 'string' ? (b[k] as string).trim().slice(0, max) : '');

  if (path === '' && request.method === 'GET') {
    const me = await sessionClient(db, request);
    const room = url.searchParams.get('t') || '';
    const ways = { email: mailReady(), google: !!env.GOOGLE_CLIENT_ID };
    if (me) {
      if (ROOM_RE.test(room)) await linkLeads(db, me.id, null, room);
      const list = await projects(db, 'client_id = ?', me.id);
      const ids = list.map((l) => l.id);
      const paid = await paidUsd(db, ids);
      const history = (await db.prepare(`SELECT at, kind, amount_usd FROM bonuses WHERE client_id = ? OR lead_id IN (${(ids.length ? ids : [0]).join(',')}) ORDER BY id DESC LIMIT 30`).bind(me.id).all()).results;
      // 04.12: «cancel any time» — the profile shows a one-tap switch for the subscription's autopay (the same one as in the letters).
      const subInvoice = ids.length ? (await db.prepare(`SELECT token FROM invoices WHERE lead_id IN (${ids.join(',')}) AND status = 'paid' AND description LIKE 'Vaxo % subscription%' ORDER BY id DESC LIMIT 1`).first<{ token: string }>().catch(() => null))?.token ?? null : null;
      return json(200, { ok: true, signedIn: true, tools: await myTools(db, ids), ways, me: { email: me.email, name: me.name, profile: me.profile ? JSON.parse(me.profile) : null, marketing: !!me.marketing, verified: !!me.email_verified_at }, projects: list, paidUsd: paid, level: [...LEVELS].reverse().find((x) => paid >= x.from)!.id, bonus: await bonusBalance(db, me.id, ids), bonusHistory: history, rules: BONUS, levels: LEVELS, eco: await ecosystem(db, me), invite: await clientInvite(db, me.id), allowance: await allowance(db, ids).catch(() => null), payUrl: await openInvoice(db, ids), subInvoice });
    }
    if (ROOM_RE.test(room)) {
      const list = await projects(db, 'room = ?', room);
      if (!list.length) return json(404, { ok: false });
      return json(200, { ok: true, signedIn: false, ways, projects: list, bonus: await bonusBalance(db, null, list.map((l) => l.id)), rules: BONUS });
    }
    return json(200, { ok: true, signedIn: false, ways, projects: [] });
  }

  // Execution engine (Decision 38): a wish typed in the cabinet becomes a tool, saved in the latest project chat.
  if (path === 'tool' && request.method === 'POST') {
    const me = await sessionClient(db, request);
    if (!me) return json(401, { ok: false });
    const wish = str('q', 500), lang = ['en', 'ru', 'ua'].includes(str('lang', 2)) ? str('lang', 2) : 'en';
    const list = await projects(db, 'client_id = ?', me.id);
    const ids = list.map((l) => l.id);
    if (!wish || !ids.length) return json(400, { ok: false, error: 'project' });
    const al = await allowance(db, ids).catch(() => null);
    if (al?.blocked) return json(429, { ok: false, error: 'limit' });
    const tool = await buildTool(ai, wish, lang);
    if (!tool) return json(200, { ok: false, error: 'none' });
    await db.prepare(`INSERT INTO messages (lead_id, sender, kind, text) VALUES (?, 'ai', 'text', ?)`).bind(Math.max(...ids), toolMarker(tool)).run();
    return json(200, { ok: true, tool });
  }

  if (path === 'code' && request.method === 'POST') {
    const email = str('email', 254).toLowerCase();
    if (!EMAIL.test(email)) return json(400, { ok: false, error: 'email' });
    // Decision 50: throwaway mailboxes are how one person makes many free accounts.
    if (DISPOSABLE.test(email.split('@')[1] || '')) return json(400, { ok: false, error: 'email' });
    if (!mailReady()) return json(503, { ok: false, error: 'mail_off' });
    const last = await db.prepare(`SELECT sent_at > datetime('now', '-1 minute') AS recent, tries >= 5 AND expires_at > datetime('now') AS locked FROM client_codes WHERE email = ?`).bind(email).first<{ recent: number; locked: number }>();
    if (last?.recent || last?.locked) return json(429, { ok: false, error: 'wait' });
    // 09.12 security audit (X2/X3): at most 5 code letters per address an hour and 10 per network in 10 minutes —
    // the mail quota and sign-in mail for everyone else stay safe, and re-sending cannot buy more guesses.
    if (await overAny(db, [[`code:em:${email}`, 5, 60], [`code:ip:${await ipTag(request)}`, 10, 10]])) return json(429, { ok: false, error: 'wait' });
    const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
    // A new code keeps the wrong tries of a code that is still fresh (X2): only an expired code starts again from zero.
    await db.prepare(`INSERT INTO client_codes (email, code_hash, expires_at, tries, sent_at) VALUES (?, ?, datetime('now', '+15 minutes'), 0, datetime('now'))
                      ON CONFLICT (email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, sent_at = excluded.sent_at,
                        tries = CASE WHEN client_codes.expires_at > datetime('now') THEN client_codes.tries ELSE 0 END`)
      .bind(email, await sha(`vaxo-me:${email}:${code}`)).run();
    const [subj, body] = CODE_MAIL[str('lang', 2)] || CODE_MAIL.en;
    // Magic link: everything after # stays in the browser, and only the page's script signs in, so mail scanners
    // that open links cannot use the code up. The six digits stay in the letter as a second way.
    const l = str('lang', 2), base = l === 'ru' || l === 'ua' ? `/${l}/app/` : '/app/';
    const link = `${url.origin}${base}#in=${btoa(email)}.${code}`;
    return (await sendMail(email, subj, body.replace('{link}', link).replace('{code}', code))) ? json(200, { ok: true }) : json(502, { ok: false, error: 'send' });
  }

  if (path === 'verify' && request.method === 'POST') {
    const email = str('email', 254).toLowerCase(), code = str('code', 10).replace(/\D/g, '');
    // 09.12 security audit (X2): the try is taken in the same statement that checks the limit, so parallel guesses
    // cannot all read «tries < 5» — at most 5 comparisons per code, however many requests arrive at once.
    if (await overLimit(db, `verify:ip:${await ipTag(request)}`, 30, 15)) return json(429, { ok: false, error: 'wait' });
    const row = await db.prepare(`UPDATE client_codes SET tries = tries + 1 WHERE email = ? AND tries < 5 AND expires_at > datetime('now') RETURNING code_hash`).bind(email).first<{ code_hash: string }>();
    if (!row) return json(400, { ok: false, error: 'expired' });
    if ((await sha(`vaxo-me:${email}:${code}`)) !== row.code_hash) return json(400, { ok: false, error: 'code' });
    await db.prepare('DELETE FROM client_codes WHERE email = ?').bind(email).run();
    await dropUnprovenPassword(db, email, request);
    const fresh = !(await db.prepare('SELECT 1 FROM clients WHERE email = ?').bind(email).first());
    await db.prepare(`INSERT INTO clients (email, lang, email_verified_at) VALUES (?, ?, datetime('now')) ON CONFLICT (email) DO UPDATE SET email_verified_at = COALESCE(clients.email_verified_at, datetime('now'))`).bind(email, str('lang', 2) || null).run();
    const c = await db.prepare('SELECT id FROM clients WHERE email = ?').bind(email).first<{ id: number }>();
    await linkLeads(db, c!.id, email, str('room', 24) || null);
    if (fresh) await notify(`👤 Новый человек в Workspace: ${email}`);
    return json(200, { ok: true }, { 'Set-Cookie': await startSession(db, c!.id) });
  }


  // Sign-up by hand: name, email, password (+ phone). Consent to the terms and the privacy policy is required; news only
  // with a separate tick. Until the email is confirmed (code or Google), only the project from the link is attached.
  if (path === 'register' && request.method === 'POST') {
    const email = str('email', 254).toLowerCase(), pass = typeof b.password === 'string' ? b.password : '', name = str('name', 80);
    if (!EMAIL.test(email)) return json(400, { ok: false, error: 'email' });
    if (pass.length < 8 || pass.length > 200) return json(400, { ok: false, error: 'password' });
    if (!b.consent) return json(400, { ok: false, error: 'consent' });
    if (await db.prepare('SELECT 1 FROM clients WHERE email = ?').bind(email).first()) return json(409, { ok: false, error: 'exists' });
    const salt = hex(16);
    await db.prepare(`INSERT INTO clients (email, name, phone, lang, pass_hash, pass_salt, consent_at, marketing) VALUES (?, ?, ?, ?, ?, ?, datetime('now'), ?)`)
      .bind(email, name || null, str('phone', 40) || null, str('lang', 2) || null, await pbkdf2(pass, salt), salt, b.marketing ? 1 : 0).run();
    const c = await db.prepare('SELECT id FROM clients WHERE email = ?').bind(email).first<{ id: number }>();
    await linkLeads(db, c!.id, null, str('room', 24) || null);
    await notify(`👤 Новый кабинет клиента: ${name || '—'} ${email}`);
    return json(200, { ok: true }, { 'Set-Cookie': await startSession(db, c!.id) });
  }

  if (path === 'login' && request.method === 'POST') {
    const email = str('email', 254).toLowerCase(), pass = typeof b.password === 'string' ? b.password : '';
    const fails = await db.prepare(`SELECT COUNT(*) AS n FROM login_fails WHERE email = ? AND at > datetime('now', '-15 minutes')`).bind(email).first<{ n: number }>();
    if ((fails?.n ?? 0) >= 8) return json(429, { ok: false, error: 'wait' });
    const c = await db.prepare('SELECT id, pass_hash, pass_salt, email_verified_at FROM clients WHERE email = ?').bind(email).first<{ id: number; pass_hash: string | null; pass_salt: string | null; email_verified_at: string | null }>();
    if (!c?.pass_hash || !c.pass_salt || (await pbkdf2(pass, c.pass_salt)) !== c.pass_hash) {
      await db.prepare('INSERT INTO login_fails (email) VALUES (?)').bind(email).run();
      return json(400, { ok: false, error: c && !c.pass_hash ? 'no_password' : 'wrong' });
    }
    await db.prepare('DELETE FROM login_fails WHERE email = ?').bind(email).run();
    await linkLeads(db, c.id, c.email_verified_at ? email : null, str('room', 24) || null);
    return json(200, { ok: true }, { 'Set-Cookie': await startSession(db, c.id) });
  }

  // The owner tests the client side: a one-time link from the HQ signs in as the test client (keys live 10 minutes).
  if (path === 'as' && request.method === 'GET') {
    const k = url.searchParams.get('k') || '';
    const row = /^[a-f0-9]{32}$/.test(k) ? await db.prepare("SELECT value FROM settings WHERE key = ?").bind('test_login_' + k).first<{ value: string }>() : null;
    await db.prepare("DELETE FROM settings WHERE key = ? OR (key LIKE 'test_login_%' AND CAST(json_extract(value, '$.exp') AS INTEGER) < ?)").bind('test_login_' + k, Date.now()).run();
    const v = row ? (JSON.parse(row.value) as { id: number; exp: number; lang?: string; kind?: string }) : null;
    if (!v || v.exp < Date.now()) return new Response('Link expired — open it again from the HQ.', { status: 410 });
    const pre = v.lang === 'en' ? '' : `/${v.lang || 'ru'}`;
    if (v.kind === 'partner') {
      const tok = hex(32);
      await db.prepare("INSERT INTO sessions (token, partner_id, expires_at) VALUES (?, ?, datetime('now', '+1 day'))").bind(await tokKey(tok), v.id).run();
      return new Response(null, { status: 302, headers: { Location: `${pre}/partner/`, 'Set-Cookie': `vaxo_session=${tok}; Max-Age=86400; Path=/; HttpOnly; Secure; SameSite=Lax` } });
    }
    return new Response(null, { status: 302, headers: { Location: `${pre}/app/`, 'Set-Cookie': await startSession(db, v.id) } });
  }
  // Google: /api/me/google?back=<room> → Google → /api/me/google/callback → /me/
  if (path === 'google' && request.method === 'GET') {
    if (!env.GOOGLE_CLIENT_ID) return Response.redirect(new URL('/app/?err=google_off#signin', url).toString(), 302);
    // 20.11: partners sign in with Google too (state «partner-<lang>»; a new partner has ticked 18+ and the rules first).
    const forP = url.searchParams.get('for') === 'partner' ? `partner-${['en', 'ua', 'ru'].includes(url.searchParams.get('lang') || '') ? url.searchParams.get('lang') : 'ru'}${url.searchParams.get('agree') === '1' ? '-ok' : ''}` : '';
    // 10.12: «f2-<nonce>» = the HQ second factor (hq2fa.ts); max_age makes Google re-check the person (2-step / passkey)
    const f2 = url.searchParams.get('for') === 'f2' && /^[a-f0-9]{32}$/.test(url.searchParams.get('n') || '') ? 'f2-' + url.searchParams.get('n') : '';
    const state = hex(16) + '.' + (f2 || forP || (url.searchParams.get('for') === 'hq' ? 'hq' : ROOM_RE.test(url.searchParams.get('back') || '') ? url.searchParams.get('back') : ''));
    const go = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    go.search = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: `${url.origin}/api/me/google/callback`, response_type: 'code', scope: 'openid email profile', state, prompt: 'select_account', ...(f2 ? { max_age: '900' } : {}) }).toString();
    return new Response(null, { status: 302, headers: { Location: go.toString(), 'Set-Cookie': setCookie('vaxo_gst', state, 600) } });
  }
  if (path === 'google/callback' && request.method === 'GET') {
    const state = url.searchParams.get('state') || '';
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !state || state !== cookie(request, 'vaxo_gst')) return Response.redirect(new URL('/app/?err=google#signin', url).toString(), 302);
    const tok = (await (await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code: url.searchParams.get('code') || '', client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: `${url.origin}/api/me/google/callback`, grant_type: 'authorization_code' }),
    }).catch(() => null))?.json().catch(() => null)) as { id_token?: string } | null;
    // The id_token comes straight from Google over TLS, so its payload can be read without a signature check.
    const p = tok?.id_token ? JSON.parse(atob(tok.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) : null;
    if (!p?.sub || p.aud !== env.GOOGLE_CLIENT_ID || !/accounts\.google\.com$/.test(p.iss || '') || !p.email_verified) return Response.redirect(new URL('/app/?err=google#signin', url).toString(), 302);
    const email = String(p.email).toLowerCase();
    // HQ second factor (10.12): the session that asked is marked as passed; nothing else is signed in here.
    const f2m = state.split('.')[1]?.match(/^f2-([a-f0-9]{32})$/);
    if (f2m) {
      const r = await (await import('./hq2fa.js')).f2Google(db, f2m[1], email, typeof p.auth_time === 'number' ? p.auth_time : undefined);
      const h = new Headers({ Location: new URL(`/admin/?f2=${r}`, url).toString() });
      h.append('Set-Cookie', setCookie('vaxo_gst', '', 0));
      return new Response(null, { status: 302, headers: h });
    }
    // HQ (Vaxo CRM) sign-in: only people in «Доступы»; the token goes back in the hash, the page stores it and wipes the hash.
    if (state.endsWith('.hq')) {
      const { staffSessionByEmail } = await import('./staff.js');
      const t = await staffSessionByEmail(db, email);
      const first = !t && (await (await import('./hq2fa.js')).twoFaOn(db));
      const h = new Headers({ Location: new URL(t ? `/admin/#hq=${t}` : first ? '/admin/?err=2fa_first' : `/admin/?err=denied&e=${encodeURIComponent(email)}`, url).toString() });
      h.append('Set-Cookie', setCookie('vaxo_gst', '', 0));
      return new Response(null, { status: 302, headers: h });
    }
    const pm = state.split('.')[1]?.match(/^partner-(en|ua|ru)(-ok)?$/);
    if (pm) {
      const pre = pm[1] === 'en' ? '' : `/${pm[1]}`;
      const { createLink, randomId } = await import('./partner.js');
      let pt = await db.prepare('SELECT id FROM partners WHERE email = ?').bind(email).first<{ id: number }>();
      if (!pt) {
        if (!pm[2]) { const h0 = new Headers({ Location: new URL(`${pre}/partner/?err=google_new`, url).toString() }); h0.append('Set-Cookie', setCookie('vaxo_gst', '', 0)); return new Response(null, { status: 302, headers: h0 }); }
        await db.prepare('INSERT INTO partners (email, name, pass_hash, salt, code, parent_id, friend) VALUES (?, ?, ?, ?, ?, NULL, 0)').bind(email, String(p.name || email.split('@')[0]).slice(0, 80), 'google:' + hex(16), hex(16), randomId(8)).run();
        pt = await db.prepare('SELECT id FROM partners WHERE email = ?').bind(email).first<{ id: number }>();
        await createLink(db, pt!.id, 'Main link', '/start/');
      }
      const tk = hex(32);
      await db.prepare("INSERT INTO sessions (token, partner_id, expires_at) VALUES (?, ?, datetime('now', '+30 day'))").bind(await tokKey(tk), pt!.id).run();
      const h1 = new Headers({ Location: new URL(`${pre}/partner/`, url).toString() });
      h1.append('Set-Cookie', `vaxo_session=${tk}; Max-Age=2592000; Path=/; HttpOnly; Secure; SameSite=Lax`);
      h1.append('Set-Cookie', setCookie('vaxo_gst', '', 0));
      return new Response(null, { status: 302, headers: h1 });
    }
    await dropUnprovenPassword(db, email, request);
    let c = await db.prepare('SELECT id FROM clients WHERE google_sub = ? OR email = ?').bind(p.sub, email).first<{ id: number }>();
    if (!c) {
      await db.prepare(`INSERT INTO clients (email, google_sub, name, email_verified_at) VALUES (?, ?, ?, datetime('now'))`).bind(email, p.sub, p.name || null).run();
      c = await db.prepare('SELECT id FROM clients WHERE google_sub = ?').bind(p.sub).first<{ id: number }>();
    } else await db.prepare(`UPDATE clients SET google_sub = ?, name = COALESCE(name, ?), email_verified_at = COALESCE(email_verified_at, datetime('now')) WHERE id = ?`).bind(p.sub, p.name || null, c.id).run();
    await linkLeads(db, c!.id, email, state.split('.')[1] || null);
    const h = new Headers({ Location: new URL('/app/', url).toString() });
    h.append('Set-Cookie', await startSession(db, c!.id));
    h.append('Set-Cookie', setCookie('vaxo_gst', '', 0));
    return new Response(null, { status: 302, headers: h });
  }

  const me = await sessionClient(db, request);
  if (!me) return json(401, { ok: false });

  if (path === 'logout' && b.all !== true && request.method === 'POST') {
    await db.prepare('DELETE FROM client_sessions WHERE token IN (?, ?)').bind(...(await tokPair(cookie(request, COOKIE)))).run();
    return json(200, { ok: true }, { 'Set-Cookie': setCookie(COOKIE, '', 0) });
  }
  // X8: «sign out everywhere» — every session of this account ends (other browsers, phones, a stolen cookie).
  // POST /api/me/logout-all, or /api/me/logout with {"all": true}.
  if ((path === 'logout-all' || (path === 'logout' && b.all === true)) && request.method === 'POST') {
    await db.prepare('DELETE FROM client_sessions WHERE client_id = ?').bind(me.id).run();
    return json(200, { ok: true }, { 'Set-Cookie': setCookie(COOKIE, '', 0) });
  }


  // The client's rights: all their data as a file, and deleting the account (payment records stay for tax law).
  if (path === 'export' && request.method === 'GET') {
    const client = await db.prepare('SELECT id, created_at, email, name, phone, lang, profile, google_sub IS NOT NULL AS google, email_verified_at, consent_at, marketing FROM clients WHERE id = ?').bind(me.id).first();
    const leads = (await db.prepare(`SELECT id, created_at, name, contact, service, interest, status, stage, progress, brief_confirmed_at, brief_confirmed FROM leads WHERE client_id = ?`).bind(me.id).all<Record<string, any>>()).results;
    for (const l of leads) {
      l.messages = (await db.prepare(`SELECT at, sender, text FROM messages WHERE lead_id = ? AND kind != 'note' ORDER BY id`).bind(l.id).all()).results;
      l.payments = (await db.prepare(`SELECT at, amount, currency, part, status FROM payments WHERE lead_id = ?`).bind(l.id).all()).results;
    }
    const bonuses = (await db.prepare('SELECT at, kind, amount_usd FROM bonuses WHERE client_id = ?').bind(me.id).all()).results;
    const reviews = (await db.prepare('SELECT at, lead_id, stars, text, public FROM reviews WHERE client_id = ?').bind(me.id).all()).results;
    const memory = await db.prepare('SELECT niche, goals, project, limits FROM ws_memory WHERE client_id = ?').bind(me.id).first().catch(() => null);
    const chats = (await db.prepare('SELECT c.title, m.at, m.role, m.text FROM ws_msgs m JOIN ws_chats c ON c.id = m.chat_id WHERE c.client_id = ? ORDER BY m.id').bind(me.id).all().catch(() => ({ results: [] }))).results;
    // Everything else tied to the account (GDPR art. 15/20). Each table is optional: older databases may lack it.
    const all = async (sql: string) => (await db.prepare(sql).bind(me.id).all().catch(() => ({ results: [] }))).results;
    const workspace = {
      folders: await all('SELECT id, name, at FROM ws_projects WHERE client_id = ?'),
      tasks: await all('SELECT id, kind, title, goal, status, result, at FROM tasks WHERE client_id = ?'),
      sites: await all('SELECT slug, data, at FROM ws_sites WHERE client_id = ?'),
      published: await all('SELECT slug, title, body, created_at, updated_at FROM ws_pub WHERE client_id = ?'),
      versions: await all('SELECT kind, ref, data, at FROM ws_versions WHERE client_id = ?'),
      work: await all('SELECT at, work FROM ws_work WHERE client_id = ?'),
    };
    const businesses = await all('SELECT id, at, name, domain, about, email FROM biz WHERE owner_id = ?');
    const invites = { links: await all('SELECT slug, clicks, created_at FROM client_refs WHERE client_id = ?'), friends: await all('SELECT at, kind, status, friend_months, plan FROM referrals WHERE referrer_client_id = ?') };
    const invoices = await all('SELECT i.number, i.at, i.currency, i.amount, i.description, i.status FROM invoices i JOIN leads l ON l.id = i.lead_id WHERE l.client_id = ?');
    return new Response(JSON.stringify({ exported_at: new Date().toISOString(), client, projects: leads, bonuses, reviews, memory, chats, workspace, businesses, invites, invoices }, null, 2), {
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="vaxo-my-data.json"', 'Cache-Control': 'no-store' },
    });
  }
  // Withdrawal from the contract (EU Directive 2023/2673 «withdrawal function»; our 14-day guarantee): GET shows what would
  // come back and why, POST records it as evidence, tells the owner and confirms by email (a durable medium).
  if (path === 'withdraw') {
    const { withdrawal } = await import('./refunds.js');
    const lang = String(b.lang || new URL(request.url).searchParams.get('lang') || 'en').slice(0, 2);
    const country = (typeof b.country === 'string' && b.country.slice(0, 2)) || request.headers.get('cf-ipcountry');
    const r = await withdrawal(db, me.id, country, lang, request.method === 'POST', notify);
    if (request.method === 'POST' && r.ok && me.email && mailReady()) {
      const x = r as { contract: string; refund: number; currency: string; at: string; basis: string };
      const txt = lang === 'ru' ? `Мы получили ваш отказ от договора (счёт ${x.contract}) ${x.at.slice(0, 16).replace('T', ' ')} UTC.\nК возврату: ${x.refund} ${x.currency}. Основание: ${x.basis}\nДеньги вернутся тем же способом оплаты в течение 14 дней.`
        : lang === 'ua' ? `Ми отримали вашу відмову від договору (рахунок ${x.contract}) ${x.at.slice(0, 16).replace('T', ' ')} UTC.\nДо повернення: ${x.refund} ${x.currency}. Підстава: ${x.basis}\nГроші повернуться тим самим способом оплати протягом 14 днів.`
        : `We received your withdrawal from the contract (invoice ${x.contract}) on ${x.at.slice(0, 16).replace('T', ' ')} UTC.\nRefund: ${x.refund} ${x.currency}. Basis: ${x.basis}\nThe money goes back to the same payment method within 14 days.`;
      await sendMail(me.email, lang === 'ru' ? 'Vaxo: отказ от договора принят' : lang === 'ua' ? 'Vaxo: відмову від договору прийнято' : 'Vaxo: withdrawal received', txt).catch(() => false);
    }
    return json(r.ok ? 200 : 404, r);
  }
  if (path === 'marketing' && request.method === 'POST') {
    await db.prepare('UPDATE clients SET marketing = ? WHERE id = ?').bind(b.on ? 1 : 0, me.id).run();
    return json(200, { ok: true });
  }
  if (path === 'delete' && request.method === 'POST') {
    // 10.12: the person's uploaded files (/f/<id>, kept 2 years in KV) are deleted too — found by their links in the
    // person's chats and requests before those are erased.
    const kvDel = (env.FILES as { delete?: (k: string) => Promise<void> } | undefined)?.delete?.bind(env.FILES);
    if (kvDel) {
      const rows = [
        ...((await db.prepare(`SELECT text || ' ' || COALESCE(image, '') AS t FROM ws_msgs WHERE chat_id IN (SELECT id FROM ws_chats WHERE client_id = ?)`).bind(me.id).all<{ t: string }>().catch(() => ({ results: [] }))).results || []),
        ...((await db.prepare(`SELECT text AS t FROM messages WHERE lead_id IN (SELECT id FROM leads WHERE client_id = ?)`).bind(me.id).all<{ t: string }>().catch(() => ({ results: [] }))).results || []),
      ];
      const ids = new Set<string>();
      for (const r of rows) for (const m of String(r.t || '').matchAll(/\/f\/([a-f0-9]{20})\b/g)) ids.add(m[1]);
      for (const id of [...ids].slice(0, 500)) await kvDel(id).catch(() => {});
    }
    // 10.12 (GDPR art. 17 review): the person's requests keep only what tax records need (date, amount, status, via
    // payments/invoices/ledger without a name); their texts, contacts and the conversation are erased, not just unlinked.
    for (const sql of [
      'DELETE FROM messages WHERE lead_id IN (SELECT id FROM leads WHERE client_id = ?)',
      'DELETE FROM lead_events WHERE lead_id IN (SELECT id FROM leads WHERE client_id = ?)',
      `UPDATE leads SET name = '[deleted]', contact = NULL, email_addr = NULL, message = NULL, interest = NULL, brief = NULL, ai_summary = NULL,
         profile = NULL, tg_chat = NULL, plan_note = NULL, strategy_url = NULL, offer = NULL, budget = NULL, room = NULL, status = 'archived' WHERE client_id = ?`,
    ]) await db.prepare(sql).bind(me.id).run().catch(() => {});
    await db.prepare('UPDATE leads SET client_id = NULL WHERE client_id = ?').bind(me.id).run();
    await db.prepare('UPDATE bonuses SET client_id = NULL WHERE client_id = ?').bind(me.id).run();
    await db.prepare('UPDATE reviews SET client_id = NULL WHERE client_id = ?').bind(me.id).run();
    await db.prepare('DELETE FROM ws_msgs WHERE chat_id IN (SELECT id FROM ws_chats WHERE client_id = ?)').bind(me.id).run().catch(() => {});
    await db.prepare('DELETE FROM ws_chats WHERE client_id = ?').bind(me.id).run().catch(() => {});
    await db.prepare('DELETE FROM settings WHERE key = ?').bind(`agentrun_${me.id}`).run().catch(() => {});
    await db.prepare('DELETE FROM ws_memory WHERE client_id = ?').bind(me.id).run().catch(() => {});
    await db.prepare('DELETE FROM biz_pages WHERE biz_id IN (SELECT id FROM biz WHERE owner_id = ?)').bind(me.id).run().catch(() => {});
    // GDPR art. 17: the rest of the account. Payment/referral records stay (tax law) but lose the link to the person.
    for (const sql of [
      'DELETE FROM biz_leads WHERE biz_id IN (SELECT id FROM biz WHERE owner_id = ?)',
      // 10.12: everything else of the person's businesses (bookings of their visitors, members, events, domains, reviews, Telegram link)
      ...['biz_bookings', 'biz_members', 'biz_events', 'biz_refs', 'biz_domains', 'biz_reviews', 'biz_activity', 'biz_tg', 'biz_pages']
        .map((t) => `DELETE FROM ${t} WHERE biz_id IN (SELECT id FROM biz WHERE owner_id = ?)`),
      'UPDATE biz_ref_pay SET biz_id = NULL WHERE biz_id IN (SELECT id FROM biz WHERE owner_id = ?)',
      'DELETE FROM biz WHERE owner_id = ?',
      'DELETE FROM ws_tasks WHERE client_id = ?', 'DELETE FROM ws_mind WHERE client_id = ?', 'DELETE FROM ws_mind_view WHERE client_id = ?',
      'DELETE FROM bg_keys WHERE client_id = ?', 'DELETE FROM actions WHERE client_id = ?',
      "UPDATE videos SET prompt = '[deleted]', image = NULL, title = NULL WHERE client_id = ?",
      'DELETE FROM ws_sites WHERE client_id = ?', 'DELETE FROM ws_pub WHERE client_id = ?', 'DELETE FROM ws_versions WHERE client_id = ?',
      'DELETE FROM ws_work WHERE client_id = ?', 'DELETE FROM ws_projects WHERE client_id = ?', 'DELETE FROM ws_share WHERE client_id = ?',
      'DELETE FROM tasks WHERE client_id = ?', 'DELETE FROM client_refs WHERE client_id = ?',
      'UPDATE referrals SET referrer_client_id = NULL WHERE referrer_client_id = ?',
    ]) await db.prepare(sql).bind(me.id).run().catch(() => {});
    await db.prepare('DELETE FROM client_sessions WHERE client_id = ?').bind(me.id).run();
    await db.prepare('DELETE FROM clients WHERE id = ?').bind(me.id).run();
    await notify(`🗑 Клиент удалил кабинет: ${me.email || '#' + me.id}`);
    return json(200, { ok: true }, { 'Set-Cookie': setCookie(COOKIE, '', 0) });
  }

  // Task: fill in the business profile (+$5 once).
  if (path === 'password' && request.method === 'POST') {
    const pass = typeof b.password === 'string' ? b.password : '';
    if (pass.length < 8 || pass.length > 200) return json(400, { ok: false, error: 'password' });
    const salt = hex(16);
    await db.prepare('UPDATE clients SET pass_hash = ?, pass_salt = ? WHERE id = ?').bind(await pbkdf2(pass, salt), salt, me.id).run();
    // X8: a new password ends every other session of the account (this browser stays signed in).
    await db.prepare('DELETE FROM client_sessions WHERE client_id = ? AND token NOT IN (?, ?)').bind(me.id, ...(await tokPair(cookie(request, COOKIE)))).run();
    return json(200, { ok: true });
  }

  if (path === 'profile' && request.method === 'POST') {
    const profile = { business: str('business', 120), site: str('site', 200), niche: str('niche', 120), city: str('city', 120), goal: str('goal', 600) };
    const name = str('name', 80);
    const first = !(await db.prepare('SELECT profile_at FROM clients WHERE id = ?').bind(me.id).first<{ profile_at: string | null }>())?.profile_at;
    const full = profile.business && profile.niche && profile.goal.length >= 10;
    await db.prepare(`UPDATE clients SET profile = ?, name = COALESCE(NULLIF(?, ''), name)${full ? `, profile_at = COALESCE(profile_at, datetime('now'))` : ''} WHERE id = ?`).bind(JSON.stringify(profile), name, me.id).run();
    if (first && full) await db.prepare(`INSERT INTO bonuses (client_id, kind, amount_usd, note) VALUES (?, 'profile', ?, 'Business profile')`).bind(me.id, BONUS.profile).run();
    return json(200, { ok: true, bonus: first && full ? BONUS.profile : 0 });
  }

  // Task: an honest review after delivery (+$10 once per project).
  if (path === 'review' && request.method === 'POST') {
    const leadId = Number(b.lead_id), stars = Math.min(5, Math.max(1, Math.round(Number(b.stars)) || 5)), text = str('text', 2000);
    const l = await db.prepare(`SELECT id, name FROM leads WHERE id = ? AND client_id = ? AND stage = 'delivered'`).bind(leadId, me.id).first<{ id: number; name: string }>();
    if (!l || text.length < 20) return json(400, { ok: false });
    const res = await db.prepare('INSERT INTO reviews (lead_id, client_id, stars, text, public) VALUES (?, ?, ?, ?, ?) ON CONFLICT (lead_id) DO NOTHING').bind(leadId, me.id, stars, text, b.public ? 1 : 0).run() as { meta?: { changes?: number } };
    if (!res?.meta?.changes) return json(409, { ok: false, error: 'done' });
    await db.prepare(`INSERT INTO bonuses (client_id, lead_id, kind, amount_usd, note) VALUES (?, ?, 'review', ?, 'Review')`).bind(me.id, leadId, BONUS.review).run();
    await notify(`⭐ Отзыв ${'★'.repeat(stars)} от #${leadId} ${l.name}${b.public ? ' (можно показать на сайте)' : ''}: ${text.slice(0, 300)}`);
    return json(200, { ok: true, bonus: BONUS.review });
  }

  return json(404, { ok: false });
}
