// Live check of the /app/ chat in three languages, every few days (queue item 17.12): mocks do not see lost or replaced text.
// Uses the free test account; the one-time login is written to D1 and removed after.
// Usage: node scripts/test-live-chat.mjs [out.json] [math]   («math» runs only the two calculations)
import { execSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
const B = 'https://vaxogroup.com', key = randomBytes(16).toString('hex');
const run = (sql) => JSON.parse(execSync(`npx wrangler d1 execute vaxo-leads --remote --json --command ${JSON.stringify(sql)}`, { stdio: 'pipe', env: { ...process.env, NODE_OPTIONS: '--dns-result-order=ipv4first' } }).toString())[0].results;
// the login key must never stay behind because of one lost connection: three tries
const d1 = (sql) => { for (let i = 1; ; i++) { try { return run(sql); } catch (e) { if (i === 3) throw e; } } };
const id = d1("SELECT id FROM clients WHERE email LIKE 'test-free%@vaxogroup.com'")[0]?.id;
if (!id) throw new Error('no free test account');
const T = [
  ['ru', 'Напиши 3 коротких сообщения клиентам барбершопа: напоминание о записи, просьба об отзыве, приглашение вернуться через месяц. Готовый текст прямо здесь.'],
  ['ua', 'Склади прайс для студії манікюру на 6 послуг з цінами в гривнях таблицею і коротко поясни, як подати підвищення цін постійним клієнтам.'],
  ['en', 'My bakery sells 40 loaves a day at $6, ingredients cost $2 per loaf and rent is $1,800 a month. Am I profitable over 26 working days, and what is my break-even number of loaves per day?'],
  ['ru', 'Посчитай: кофейня продаёт 90 чашек в день по 85 грн, себестоимость чашки 30 грн, аренда 60000 грн в месяц, зарплата 45000 грн. Работаем 30 дней. Какая прибыль и сколько чашек в день нужно, чтобы выйти в ноль?'],
];
// what must be in the answer when the request is arithmetic: [profit, break-even a day]
const FACTS = { 'My bakery': [/2[,.\s\u00a0]?360/, /\b18\b/], 'Посчитай:': [/43[,.\s\u00a0]?500/, /\b64\b/] };
const wrong = { ru: /[іїєґ]/i, ua: /[ыэъё]/i, en: /[а-яіїєґ]/i };
d1(`INSERT INTO settings (key, value) VALUES ('test_login_${key}', '{"kind":"client","id":${id},"exp":${Date.now() + 900000},"lang":"en"}')`);
const out = []; let bad = 0;
try {
  const a = await fetch(`${B}/api/me/as?k=${key}`, { redirect: 'manual' });
  const ses = (a.headers.get('set-cookie') || '').match(/vaxo_me=([^;]+)/)?.[1];
  if (!ses) throw new Error('no session ' + a.status);
  for (const [lang, q] of process.argv[3] === 'math' ? T.filter(([, q]) => Object.keys(FACTS).some((k) => q.startsWith(k))) : T) {
    const t0 = Date.now();
    const r = await fetch(`${B}/api/ws/ask`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: B, Cookie: 'vaxo_me=' + ses }, body: JSON.stringify({ q, lang, tz: 'Europe/Kyiv', chat: 0 }) });
    const raw = await r.text(); let d = null; try { d = JSON.parse(raw); } catch { /* shown below */ }
    const text = `${d?.reply || ''}\n${d?.doc?.body || ''}`;
    const why = [r.status !== 200 && `status ${r.status}`, text.trim().length < 150 && 'short', wrong[lang].test(text) && 'mixed language', /оборвалась|исправляюсь|виправляюсь/i.test(text) && 'fallback text', /^\s*\*\s*$/m.test(text) && 'lone star', /\[\[[A-Z]+:/.test(d?.doc?.body || '') && 'marker in document', ...Object.entries(FACTS).filter(([k]) => q.startsWith(k)).flatMap(([, r]) => r.filter((x) => !x.test(d?.reply || '')).map((x) => 'wrong figure ' + x)), /\bwait,/i.test(text) && 'argues with itself'].filter(Boolean);
    if (why.length) bad++;
    out.push({ lang, q, status: r.status, sec: Math.round((Date.now() - t0) / 1000), why, d: d || raw.slice(0, 500) });
    console.log(`${why.length ? '❌ ' + why.join(', ') : '✅'} [${lang}] ${r.status} ${out.at(-1).sec}s\n${JSON.stringify({ ...d, doc: d?.doc && { title: d.doc.title, body: d.doc.body.slice(0, 500) } }, null, 1).slice(0, 2300)}\n`);
  }
} finally { d1(`DELETE FROM settings WHERE key = 'test_login_${key}'`); }
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(out, null, 1));
process.exit(bad ? 1 : 0);
