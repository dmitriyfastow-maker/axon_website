// Vax for Chrome: one-word goals («explain») must be answered about the open page, not «too vague» (17.12).
// Uses the free test account; the one-time login is written to D1 and removed after. Usage: node scripts/test-short-goals.mjs
import { execSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
const B = 'https://vaxogroup.com', key = randomBytes(16).toString('hex');
const d1 = (sql) => JSON.parse(execSync(`npx wrangler d1 execute vaxo-leads --remote --json --command ${JSON.stringify(sql)}`, { stdio: 'pipe' }).toString())[0].results;
const id = d1("SELECT id FROM clients WHERE email LIKE 'test-free%@vaxogroup.com'")[0]?.id;
if (!id) throw new Error('no free test account');
d1(`INSERT INTO settings (key, value) VALUES ('test_login_${key}', '{"kind":"client","id":${id},"exp":${Date.now() + 600000},"lang":"en"}')`);
let bad = 0;
try {
  const a = await fetch(`${B}/api/me/as?k=${key}`, { redirect: 'manual' });
  const ses = (a.headers.get('set-cookie') || '').match(/vaxo_me=([^;]+)/)?.[1];
  if (!ses) throw new Error('no session ' + a.status);
  const page = { url: 'https://example.org/water', title: 'How a heat pump works', text: 'How a heat pump works\nA heat pump moves heat from outside air into the house using a refrigerant and a compressor. It uses about three times less electricity than a heater.\nCosts: from $4,000 with installation.\nFAQ\nDoes it work in winter? Yes, down to -25 C.\nContact us for a free estimate.', scroll: 0,
    els: [{ i: 1, tag: 'a', label: 'FAQ', href: '#faq' }, { i: 2, tag: 'button', label: 'Get an estimate' }] };
  for (const [goal, lang] of [['explain', 'en'], ['explain', 'en'], ['summary', 'en'], ['help', 'en'], ['объясни', 'ru'], ['поясни', 'ua'], ['translate', 'ru'], ['find the price of installation on this page', 'en']]) {
    const r = await fetch(`${B}/api/ws/agent`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Vax-Session': ses, Cookie: 'vaxo_me=' + ses }, body: JSON.stringify({ goal, lang, mode: 'auto', steps: [], ...page }) });
    const d = await r.json(); const ok = d.act?.t === 'done' && d.say?.length > 20 && !/vague|unclear|clarify|уточн/i.test(d.say);
    if (!ok) bad++;
    console.log(`${ok ? '✅' : '❌'} ${goal} [${lang}] ${r.status} ${d.by} ${d.act?.t}: ${d.say}`);
  }
} finally { d1(`DELETE FROM settings WHERE key = 'test_login_${key}'`); }
process.exit(bad ? 1 : 0);
