// Team access to the HQ (CRM): the owner invites people by email and gives each a role and the sections they see.
// Sign-in by a one-time code sent to the email (no passwords to remember or lose). The ADMIN_TOKEN key still works as
// the owner's master key. Every /api/admin request is checked against the person's sections.
import type { DB } from './partner.js';
import { mailReady, sendMail } from './mail.js';
import { ipTag, overLimit } from './ratelimit.js';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const hex = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');
async function sha(s: string) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Google sign-in to the HQ (15.11): only an invited, active email gets a session; everybody else is turned away.
 *  10.12: with the second factor on, Google is the SECOND step, not a way in by itself (hq2fa.ts). */
export async function staffSessionByEmail(db: DB, email: string): Promise<string | null> {
  if (await (await import('./hq2fa.js')).twoFaOn(db)) return null;
  const s = await db.prepare('SELECT id, active FROM staff WHERE email = ?').bind(email.toLowerCase()).first<{ id: number; active: number }>();
  if (!s?.active) return null;
  const token = 's_' + hex(24);
  await db.prepare('INSERT INTO staff_sessions (token, staff_id) VALUES (?, ?)').bind(await sha(token), s.id).run();
  await db.prepare(`UPDATE staff SET last_login = datetime('now') WHERE id = ?`).bind(s.id).run();
  return token;
}

/** HQ sections (tabs). "team" (access management) is the owner's only. */
export const SECTIONS = ['today', 'plan', 'chats', 'leads', 'claude', 'work', 'stats', 'team', 'pay', 'fin', 'cartoon', 'auto', 'links'] as const;
export const SECTION_NAMES: Record<string, string> = { today: 'Обзор', plan: 'Планы и прогноз', chats: 'Переписки', leads: 'Заявки', claude: 'Claude', work: 'Работа Claude', stats: 'Аналитика', team: 'Партнёры и менеджеры', pay: 'Выплаты', fin: 'Финансы', cartoon: 'Мультик', auto: 'Автопилот', links: 'Ссылки' };
/** Ready-made roles: a role is just a set of sections; the owner can tick sections by hand too. */
export const ROLES: Record<string, { name: string; sections: string[]; write: boolean }> = {
  owner: { name: 'Владелец', sections: [...SECTIONS, 'access'], write: true },
  admin: { name: 'Администратор', sections: [...SECTIONS], write: true },
  manager: { name: 'Менеджер по клиентам', sections: ['today', 'plan', 'chats', 'leads', 'work'], write: true },
  finance: { name: 'Финансы / бухгалтер', sections: ['today', 'fin', 'pay'], write: true },
  marketing: { name: 'Маркетинг и соцсети', sections: ['today', 'plan', 'stats', 'work', 'cartoon', 'links'], write: true },
  viewer: { name: 'Только просмотр', sections: ['today', 'plan', 'stats'], write: false },
};

export type Me = { id: number | null; email: string; name: string; role: string; sections: string[]; write: boolean };
export const OWNER_KEY: Me = { id: null, email: '', name: 'Владелец (ключ)', role: 'owner', sections: ROLES.owner.sections, write: true };

type Row = { id: number; email: string; name: string | null; role: string; sections: string | null; can_write: number; active: number };
const toMe = (r: Row): Me => {
  let sections = (ROLES[r.role] || ROLES.viewer).sections;
  try { if (r.sections) sections = (JSON.parse(r.sections) as string[]).filter((s) => (SECTIONS as readonly string[]).includes(s)); } catch {}
  if (!sections.includes('today')) sections = ['today', ...sections];
  if (r.role === 'owner') sections = ROLES.owner.sections;
  return { id: r.id, email: r.email, name: r.name || r.email, role: r.role, sections, write: r.role === 'owner' || !!r.can_write };
};

/** Bearer value → the signed-in person (a staff session), or null. */
export async function staffFromToken(db: DB, bearer: string): Promise<Me | null> {
  if (!/^s_[a-f0-9]{48}$/.test(bearer)) return null;
  // A sign-in lasts a year and is renewed on every visit (at most once a day): people stay signed in on their devices.
  const h = await sha(bearer);
  const r = await db.prepare(`SELECT s.id, s.email, s.name, s.role, s.sections, s.can_write, s.active, x.created_at < datetime('now', '-1 day') AS old FROM staff_sessions x JOIN staff s ON s.id = x.staff_id
    WHERE x.token = ? AND s.active = 1 AND x.created_at > datetime('now', '-365 days')`).bind(h).first<Row & { old: number }>();
  if (r?.old) await db.prepare(`UPDATE staff_sessions SET created_at = datetime('now') WHERE token = ?`).bind(h).run();
  return r ? toMe(r) : null;
}

/** Which section an /api/admin path belongs to ('' = the overview everyone sees). */
export function sectionOf(path: string): string {
  const p = path.split('/')[0];
  const map: Record<string, string> = {
    '': 'today', pulse: 'today', me: 'today', assist: 'today', plan: 'plan', analytics: 'stats', autopilot: 'auto', 'test-lead': 'auto', digest: 'auto', 'terms-notice': 'auto',
    work: 'work', outbox: 'work', claude: 'claude', invoice: 'fin', finance: 'fin', economics: 'fin', payout: 'pay', lead: 'leads', partner: 'team', staff: 'access', factory: 'work', 'test-client': 'access',
  };
  return map[p] ?? 'access';
}

/** Public: POST /api/staff/code {email} → a 6-digit code by email; POST /api/staff/login {email, code} → {token}. */
export async function handleStaffLogin(db: DB, request: Request, path: string, notify?: (text: string) => Promise<void>, ownerKey?: string): Promise<Response> {
  if (request.method !== 'POST') return json(405, { ok: false });
  const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const email = typeof b.email === 'string' ? b.email.trim().toLowerCase().slice(0, 200) : '';
  if (!['key', 'f2', 'recover'].includes(path) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json(400, { ok: false, error: 'email' });
  const staff = await db.prepare('SELECT id, active FROM staff WHERE email = ?').bind(email).first<{ id: number; active: number }>();
  if (path === 'code') {
    // 09.12 security audit (X3): one network may ask for at most 10 codes in 10 minutes (letters and owner pings alike).
    // The answer stays the same «ok», so the limit tells nothing about who has access.
    if (await overLimit(db, `staff:ip:${await ipTag(request)}`, 10, 10)) return json(200, { ok: true, mail: mailReady() });
    // Same answer whether or not the email is invited: nobody can probe who has access.
    if (staff?.active && mailReady()) {
      const recent = await db.prepare(`SELECT 1 FROM staff_codes WHERE email = ? AND (sent_at > datetime('now', '-60 seconds') OR (tries >= 5 AND expires_at > datetime('now')))`).bind(email).first();
      // X2/X3: at most 5 code letters an hour per address; a new code keeps the wrong tries of a still-fresh one.
      if (!recent && !(await overLimit(db, `staff:em:${email}`, 5, 60))) {
        const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
        await db.prepare(`INSERT INTO staff_codes (email, code_hash, expires_at, tries, sent_at) VALUES (?, ?, datetime('now', '+15 minutes'), 0, datetime('now'))
          ON CONFLICT (email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, sent_at = excluded.sent_at,
            tries = CASE WHEN staff_codes.expires_at > datetime('now') THEN staff_codes.tries ELSE 0 END`).bind(email, await sha(`vaxo-hq:${email}:${code}`)).run();
        const sent = await sendMail(email, `Vaxo CRM: код для входа ${code}`, `Ваш код для входа в Vaxo CRM: ${code}\n\nОн действует 15 минут. Если вы не входили — просто проигнорируйте это письмо.`);
        if (!sent) { console.error('[staff] code email was not sent (Resend)'); await notify?.(`⚠️ Код входа в CRM для ${email} не отправился (Resend). Войдите ключом владельца.`); }
      }
    } else if (!staff?.active) {
      // The visitor sees the same answer; the owner learns that someone tried a not-invited address (often a typo or a second email).
      const seen = await db.prepare(`SELECT 1 FROM staff_codes WHERE email = ? AND sent_at > datetime('now', '-10 minutes')`).bind(email).first();
      // X3: the owner gets at most 20 such pings an hour in total, however many addresses are tried.
      if (!seen && !(await overLimit(db, 'staff:uninvited', 20, 60))) {
        await db.prepare(`INSERT INTO staff_codes (email, code_hash, expires_at, tries, sent_at) VALUES (?, '-', datetime('now'), 5, datetime('now'))
          ON CONFLICT (email) DO UPDATE SET sent_at = excluded.sent_at`).bind(email).run();
        await notify?.(`🔐 Попытка входа в CRM с почты ${email} — её нет в «Доступах», код не отправлен. Если это вы или ваш человек — добавьте почту в CRM → Партнёры и менеджеры → Доступы.`);
      }
    }
    return json(200, { ok: true, mail: mailReady() });
  }
  if (path === 'key') {
    // the owner key opens an owner session (first factor); the same limits as codes
    if (await overLimit(db, `staffkey:ip:${await ipTag(request)}`, 10, 15)) return json(429, { ok: false });
    const k = typeof b.key === 'string' ? b.key : '';
    if (!ownerKey || ownerKey.length < 32 || k.length !== ownerKey.length) return json(401, { ok: false });
    let d = 0;
    for (let i = 0; i < k.length; i++) d |= k.charCodeAt(i) ^ ownerKey.charCodeAt(i);
    if (d) return json(401, { ok: false });
    const F = await import('./hq2fa.js');
    const token = await F.keySession(db);
    await notify?.('🔐 Вход в Штаб по ключу владельца (новый сеанс).');
    return json(200, { ok: true, token, need2fa: await F.twoFaOn(db) });
  }
  if (path === 'f2' || path === 'recover') {
    const bearer = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (!/^[sk]_[a-f0-9]{48}$/.test(bearer)) return json(401, { ok: false });
    const F = await import('./hq2fa.js');
    if (path === 'f2') { const n = await F.f2Start(db, bearer); return n ? json(200, { ok: true, url: `/api/me/google?for=f2&n=${n}` }) : json(401, { ok: false }); }
    if (await overLimit(db, `staffrc:ip:${await ipTag(request)}`, 5, 15)) return json(429, { ok: false });
    const ok = await F.f2Recover(db, bearer, typeof b.code === 'string' ? b.code : '');
    if (ok) await notify?.(`🔐 Штаб: вход по резервному коду. Осталось кодов: ${await F.codesLeft(db)}.`);
    return json(ok ? 200 : 401, { ok });
  }
  if (path === 'login') {
    const code = typeof b.code === 'string' ? b.code.replace(/\D/g, '') : '';
    // 09.12 security audit (X2): the try is taken atomically together with the «fewer than 5» check, so parallel
    // guesses cannot exceed 5 per code; plus 30 tries per network in 15 minutes.
    if (await overLimit(db, `staffverify:ip:${await ipTag(request)}`, 30, 15)) return json(429, { ok: false });
    if (!staff?.active) return json(401, { ok: false });
    const row = await db.prepare(`UPDATE staff_codes SET tries = tries + 1 WHERE email = ? AND tries < 5 AND expires_at > datetime('now') RETURNING code_hash`).bind(email).first<{ code_hash: string }>();
    if (!row || (await sha(`vaxo-hq:${email}:${code}`)) !== row.code_hash) return json(401, { ok: false });
    await db.prepare('DELETE FROM staff_codes WHERE email = ?').bind(email).run();
    const token = 's_' + hex(24);
    await db.prepare('INSERT INTO staff_sessions (token, staff_id) VALUES (?, ?)').bind(await sha(token), staff.id).run();
    await db.prepare(`UPDATE staff SET last_login = datetime('now') WHERE id = ?`).bind(staff.id).run();
    return json(200, { ok: true, token });
  }
  return json(404, { ok: false });
}

/** Owner only: GET /api/admin/staff → people + roles; POST staff {email, name, role, sections, write} → invite / update;
 * POST staff/<id>/off → revoke access (sessions end). */
export async function handleStaffAdmin(db: DB, request: Request, path: string, me: Me, origin: string): Promise<Response> {
  if (me.role !== 'owner') return json(403, { ok: false });
  if (request.method === 'GET') {
    const { results } = await db.prepare('SELECT id, email, name, role, sections, can_write, active, created_at, last_login FROM staff ORDER BY active DESC, id').all();
    return json(200, { ok: true, staff: results, roles: ROLES, sections: SECTIONS, names: SECTION_NAMES, mail: mailReady() });
  }
  const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const mail = path.match(/^(\d+)\/email$/);
  if (mail) {
    // Change a person's sign-in email (the owner's own too). Their sessions stay; the next code goes to the new address.
    const to = typeof b.email === 'string' ? b.email.trim().toLowerCase().slice(0, 200) : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return json(400, { ok: false, error: 'email' });
    const r = (await db.prepare('UPDATE OR IGNORE staff SET email = ? WHERE id = ?').bind(to, Number(mail[1])).run()) as { meta?: { changes?: number } };
    return json(r.meta?.changes ? 200 : 400, { ok: !!r.meta?.changes, error: r.meta?.changes ? undefined : 'taken' });
  }
  const off = path.match(/^(\d+)\/off$/);
  if (off) {
    const id = Number(off[1]);
    const t = await db.prepare('SELECT role FROM staff WHERE id = ?').bind(id).first<{ role: string }>();
    if (!t || (t.role === 'owner' && me.id === id)) return json(400, { ok: false, error: 'self' });
    await db.prepare('UPDATE staff SET active = 0 WHERE id = ?').bind(id).run();
    await db.prepare('DELETE FROM staff_sessions WHERE staff_id = ?').bind(id).run();
    return json(200, { ok: true });
  }
  const email = typeof b.email === 'string' ? b.email.trim().toLowerCase().slice(0, 200) : '';
  const role = typeof b.role === 'string' && ROLES[b.role] ? b.role : 'viewer';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json(400, { ok: false, error: 'email' });
  const sections = Array.isArray(b.sections) ? (b.sections as unknown[]).map(String).filter((s) => (SECTIONS as readonly string[]).includes(s)) : ROLES[role].sections;
  const name = typeof b.name === 'string' ? b.name.trim().slice(0, 100) : '';
  await db.prepare(`INSERT INTO staff (email, name, role, sections, can_write, active, invited_by) VALUES (?, ?, ?, ?, ?, 1, ?)
    ON CONFLICT (email) DO UPDATE SET name = excluded.name, role = excluded.role, sections = excluded.sections, can_write = excluded.can_write, active = 1`)
    .bind(email, name || null, role, JSON.stringify(sections), b.write === false ? 0 : 1, me.email || 'owner').run();
  if (b.notify !== false && mailReady()) {
    await sendMail(email, 'Вас пригласили в Vaxo CRM', `Здравствуйте${name ? ', ' + name : ''}!\n\nВам открыт доступ к Vaxo CRM (роль: ${ROLES[role].name}).\nВход: ${origin}/admin/ → «Войти по почте» → введите этот адрес, на него придёт код.\n\nПароль не нужен.`);
  }
  return json(200, { ok: true });
}
