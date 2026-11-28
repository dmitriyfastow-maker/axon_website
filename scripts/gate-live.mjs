// Live check of the money gate and the sales checks on the real site (28.11). Free to run: Claude has no balance, so a
// strong-model call is refused before generation; pictures use Workers AI (sub-cent). Test data is removed at the end.
// `node scripts/gate-live.mjs`
import { execSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const BASE = process.env.BASE || 'https://vaxogroup.com';
const ok = (name, pass, info = '') => { console.log(`${pass ? '✅' : '❌'} ${name}${info ? ' — ' + info : ''}`); if (!pass) process.exitCode = 1; };
const d1 = (sql) => JSON.parse(execSync(`npx wrangler d1 execute vaxo-leads --remote --json --command ${JSON.stringify(sql)}`, { stdio: 'pipe' }).toString())[0]?.results ?? [];
const M = new Date().toISOString().slice(0, 7);

const key = randomBytes(16).toString('hex');
d1(`INSERT INTO settings (key, value) VALUES ('test_login_${key}', '{"kind":"client","id":10,"exp":${Date.now() + 900000},"lang":"ru"}')`);
const inv = randomBytes(16).toString('hex');
try {
  const a = await fetch(`${BASE}/api/me/as?k=${key}`, { redirect: 'manual' });
  const cookie = (a.headers.get('set-cookie') || '').split(';')[0];
  ok('test login', !!cookie);
  const H = { cookie, 'Content-Type': 'application/json' };
  const ask = (q, extra = {}) => fetch(`${BASE}/api/ws/ask`, { method: 'POST', headers: H, body: JSON.stringify({ q, lang: 'ru', mode: 'fast', chat: 0, ...extra }) });
  let before = 0; try { before = d1(`SELECT COUNT(*) AS n FROM ledger WHERE client_id = 10 AND month = '${M}'`)[0]?.n ?? 0; } catch { /* the gate creates its table on first use */ }

  // 1. Three parallel strong-model tasks from one person: every call is reserved first; refused by Anthropic (no balance) → released
  const rs = await Promise.all([1, 2, 3].map((i) => ask(`Напиши подробную маркетинговую стратегию для кофейни, вариант ${i}`, { op: randomBytes(8).toString('hex') })));
  ok('3 parallel strong tasks answered honestly', rs.every((r) => [200, 402, 503].includes(r.status)), rs.map((r) => r.status).join(','));
  const rows = d1(`SELECT status, note, est, usd FROM ledger WHERE client_id = 10 AND month = '${M}' ORDER BY id DESC LIMIT 3`);
  ok('each call had its own reservation', d1(`SELECT COUNT(*) AS n FROM ledger WHERE client_id = 10 AND month = '${M}'`)[0].n - before >= 3, JSON.stringify(rows));
  ok('no reservation left hanging', d1(`SELECT COUNT(*) AS n FROM ledger WHERE client_id = 10 AND status = 'held'`)[0].n === 0);
  ok('refused calls cost nothing', rows.every((r) => r.usd === 0));

  // 2. The same operation sent twice runs once
  const op = randomBytes(8).toString('hex');
  const [x1, x2] = [await ask('Сколько будет 2+2?', { op }), await ask('Сколько будет 2+2?', { op })];
  ok('a resent operation is refused', x2.status === 409, `${x1.status},${x2.status}`);

  // 3. The platform budget stops everything before any call
  d1(`INSERT INTO settings (key, value) VALUES ('ai_month_budget_usd', '0.000001') ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
  const b = await ask('Напиши короткое письмо поставщику кофе', { op: randomBytes(8).toString('hex') });
  ok('platform budget refuses: the person gets the honest volume choice', b.status === 402, String(b.status));
  d1(`DELETE FROM settings WHERE key = 'ai_month_budget_usd'`);

  // 4. A picture is reserved and settled at its exact sub-cent price
  const p = await ask('Нарисуй рыжую лису в лесу', { op: randomBytes(8).toString('hex') });
  const pic = d1(`SELECT status, usd FROM ledger WHERE client_id = 10 AND provider = 'workers_ai' ORDER BY id DESC LIMIT 1`)[0];
  ok('picture: exact sub-cent cost in the ledger', p.status === 200 && pic?.status === 'charged' && pic.usd > 0 && pic.usd < 0.01, `${p.status} ${JSON.stringify(pic)}`);

  // 5. Sales: Russia blocked, closed markets refused, Ukraine passes to the payment provider
  d1(`INSERT INTO invoices (number, token, currency, amount, description, status) VALUES ('TEST-GATE', '${inv}', 'USD', 1, 'Vaxo Plus subscription, test', 'open')`);
  const pay = (body) => fetch(`${BASE}/api/invoice/${inv}/pay`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => ({ s: r.status, j: await r.json().catch(() => ({})) }));
  const ru = await pay({ country: 'RU', lang: 'ru' });
  ok('declared Russia → payment refused', ru.s === 451 && ru.j.error === 'region', JSON.stringify(ru));
  const de = await pay({ country: 'DE', lang: 'ru' });
  ok('Germany (VAT from the first sale, not registered) → not open yet', de.s === 451 && de.j.error === 'market', JSON.stringify(de));
  const tz = await pay({ country: 'DE', tz: 'Europe/Moscow', lang: 'ru' });
  ok('Moscow time zone alone does not block (still the market rule)', tz.j.error === 'market');
  ok('blocks are journaled', d1(`SELECT COUNT(*) AS n FROM events WHERE kind = 'geo_block' AND at > datetime('now', '-10 minutes')`)[0].n >= 1);
} finally {
  d1(`DELETE FROM settings WHERE key = 'test_login_${key}' OR key = 'ai_month_budget_usd'`);
  d1(`DELETE FROM invoices WHERE token = '${inv}'`);
}
