// Video clips in the workspace chat and paid gift video cards (/gifts/) — the business side of worker/video.ts.
import type { DB } from './partner.js';
import type { AiBinding } from './chat.js';
import type { Notify } from './deals.js';
import { ensureVideos, failText, getVideo, newVideo, publicVideo, usdPerSec, type VideoRow } from './video.js';

type Wf = { create(o: { id?: string; params: unknown }): Promise<unknown> };
const SCREEN = '@cf/google/gemma-4-26b-a4b-it';
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const hex = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');
const L3 = (lang: string, ru: string, ua: string, en: string) => (lang === 'ru' ? ru : lang === 'ua' ? ua : en);

/** Vax as in the cartoon (owner rule: only cute — apron, big eyes, smile). */
export const VAX_LOOK = 'Vax, a cute friendly anthropomorphic raccoon with big kind shiny eyes and a warm smile, soft grey-brown fur, black eye mask, wearing a white shirt with rolled sleeves and a green apron, high-quality 3D animated feature film style, warm cinematic lighting';
const LANG_NAME: Record<string, string> = { ru: 'Russian', ua: 'Ukrainian', en: 'English' };

const RULE = `You turn a person's wish into ONE prompt for Google Veo, an AI that makes an 8-second video clip with sound.
Answer ONLY with JSON: {"title": "<3-6 words in the person's language>", "prompt": "<English prompt, 60-140 words>"}.
The prompt describes: the subject and what happens (one simple continuous action fitting 8 seconds), the setting, camera (angle, movement), visual style, lighting, and the sound (ambience, music, effects). If the person wants someone to speak, write the exact line in quotes in the language they asked for (else in their own language), at most 12 words, and say who says it.
Never: real public people or celebrities by name, logos or brands, text or captions on screen, children in danger, sexual content, gore, weapons aimed at people, deception (fake news, fake evidence, impersonation).
If the wish asks for something from that list or is not a video at all, answer exactly BLOCK.`;

/** The wish → a Veo prompt and a short title (Gemma on Workers AI: free, fast). Null = refuse. */
export async function videoPrompt(ai: AiBinding | undefined, said: string, lang: string, extra = ''): Promise<{ title: string; prompt: string } | null> {
  const fallback = { title: said.replace(/\s+/g, ' ').slice(0, 60), prompt: `${said.slice(0, 600)}. Cinematic, high quality, natural motion, ambient sound, no text on screen.` };
  if (!ai) return fallback;
  try {
    const r = (await ai.run(SCREEN, { messages: [{ role: 'system', content: RULE }, { role: 'user', content: `The person writes in ${LANG_NAME[lang] || 'English'}. Wish: ${said.slice(0, 1500)}${extra ? `\n${extra}` : ''}` }], max_tokens: 500, temperature: 0.4, chat_template_kwargs: { enable_thinking: false } })) as Record<string, any>;
    const t = String(typeof r?.response === 'string' ? r.response : r?.choices?.[0]?.message?.content || '').trim();
    if (/^BLOCK\b/i.test(t)) return null;
    const m = t.match(/\{[\s\S]*\}/);
    const j = m ? JSON.parse(m[0]) : null;
    if (j?.prompt && String(j.prompt).length > 30) return { title: String(j.title || fallback.title).slice(0, 80), prompt: String(j.prompt).slice(0, 1800) };
    return fallback;
  } catch { return fallback; }
}

const FREE_SEC = 4;
const PAID_SEC = 8;

/** How many free clips a month the free plan gets (setting `video_free_month`, default 1; 0 switches it off). */
async function freeLeft(db: DB, clientId: number): Promise<number> {
  const v = (await db.prepare(`SELECT value FROM settings WHERE key = 'video_free_month'`).first<{ value: string }>().catch(() => null))?.value;
  const n = v === undefined || v === null || v === '' ? 1 : Math.max(0, Number(v) || 0);
  await ensureVideos(db);
  const used = (await db.prepare(`SELECT COUNT(*) AS n FROM videos WHERE client_id = ? AND kind = 'ws' AND status != 'failed' AND at >= date('now', 'start of month')`).bind(clientId).first<{ n: number }>())?.n ?? 0;
  return Math.max(0, n - used);
}

export type WsVideoCtx = {
  db: DB; ai: AiBinding | undefined; wf: Wf | undefined; me: { id: number; email_verified_at?: string | null }; chat: number; lang: string; said: string; plan: string;
  limits: () => Promise<{ abs: number; g: number; per?: string } | null>; aspect: '9:16' | '16:9';
};

/** A clip asked for in the chat: the money is reserved first, then the clip is made in the background. */
export async function startWsVideo(c: WsVideoCtx): Promise<{ reply: string; video?: ReturnType<typeof publicVideo>; task?: number; msg?: number; error?: string; status: number }> {
  const { db, lang } = c;
  if (!c.wf) return { status: 503, reply: failText('no_key', lang), error: 'off' };
  const free = c.plan === 'start';
  if (free) {
    if (!c.me.email_verified_at) return { status: 200, reply: L3(lang, 'Чтобы снять ролик, подтвердите почту: ссылка пришла в письме при входе. На бесплатном тарифе — 1 короткий ролик (4 секунды) в месяц, на любом платном — ролики по 8 секунд в пределах объёма тарифа.', 'Щоб зняти ролик, підтвердіть пошту: посилання прийшло в листі під час входу. На безкоштовному тарифі — 1 короткий ролик (4 секунди) на місяць, на будь-якому платному — ролики по 8 секунд у межах обсягу тарифу.', 'To make a clip, confirm your email: the link came in the sign-in email. The free plan includes 1 short clip (4 seconds) a month; any paid plan makes 8-second clips within its volume.') };
    if ((await freeLeft(db, c.me.id)) <= 0) return { status: 200, reply: L3(lang, 'Бесплатный ролик этого месяца уже снят. На любом платном тарифе ролики по 8 секунд со звуком снимаются в пределах объёма тарифа (на «Плюс» — около 7 в месяц). А сценарий, раскадровку и текст для озвучки я напишу прямо сейчас — просто попросите.', 'Безкоштовний ролик цього місяця вже знято. На будь-якому платному тарифі ролики по 8 секунд зі звуком знімаються в межах обсягу тарифу (на «Плюс» — близько 7 на місяць). А сценарій, розкадровку й текст для озвучення я напишу просто зараз — лише попросіть.', 'This month’s free clip is already made. On any paid plan 8-second clips with sound come within the plan’s volume (about 7 a month on Plus). I can write the script, the storyboard and the voiceover text right now — just ask.'), error: 'free_used' };
  }
  const p = await videoPrompt(c.ai, c.said, lang);
  if (!p) return { status: 200, reply: L3(lang, 'Такой ролик я снять не могу: в нём реальные известные люди, бренды или то, что нельзя показывать. Опишите сцену с вымышленными героями — сниму.', 'Такий ролик я зняти не можу: у ньому реальні відомі люди, бренди або те, що не можна показувати. Опишіть сцену з вигаданими героями — зніму.', 'I cannot make this clip: it has real famous people, brands or something that cannot be shown. Describe the scene with made-up characters and I will make it.'), error: 'blocked' };
  const seconds = free ? FREE_SEC : PAID_SEC;
  const est = Math.round(seconds * (await usdPerSec(db)) * 1000) / 1000;
  const { reserve } = await import('./gate.js');
  const lim = free ? null : await c.limits();
  const hold = await reserve(db, free ? { client: c.me.id, provider: 'gemini', op: 'video', est, payer: 'platform', abs: 0, g: 0 } : { client: c.me.id, provider: 'gemini', op: 'video', est, abs: lim?.abs ?? 0, g: lim?.g ?? 0, per: lim?.per });
  if (!hold) return { status: 200, reply: L3(lang, 'На ролик (8 секунд со звуком) не хватает объёма тарифа в этом периоде. Можно перейти на тариф побольше в «Профиль и оплата» — или я сейчас напишу сценарий и раскадровку, а снимем, когда объём обновится.', 'На ролик (8 секунд зі звуком) не вистачає обсягу тарифу в цьому періоді. Можна перейти на більший тариф у «Профіль і оплата» — або я зараз напишу сценарій і розкадровку, а знімемо, коли обсяг оновиться.', 'There is not enough plan volume left this period for a clip (8 seconds with sound). You can move up a plan in «Profile and billing», or I write the script and storyboard now and we film when the volume renews.'), error: 'volume' };
  const { openTask } = await import('./tasks.js');
  const task = await openTask(db, c.me.id, c.chat || null, null, 'video', c.said);
  const reply = L3(lang, `🎬 Снимаю ролик «${p.title}»: ${seconds} секунд, ${c.aspect === '9:16' ? 'вертикальный' : 'горизонтальный'}, со звуком. Обычно 1–3 минуты — он появится здесь сам, вкладку можно закрыть.`, `🎬 Знімаю ролик «${p.title}»: ${seconds} секунд, ${c.aspect === '9:16' ? 'вертикальний' : 'горизонтальний'}, зі звуком. Зазвичай 1–3 хвилини — він зʼявиться тут сам, вкладку можна закрити.`, `🎬 Making the clip «${p.title}»: ${seconds} seconds, ${c.aspect === '9:16' ? 'vertical' : 'horizontal'}, with sound. Usually 1–3 minutes — it appears here by itself, you may close the tab.`);
  const id = await newVideo(db, { client_id: c.me.id, chat_id: c.chat || null, task_id: task || null, kind: 'ws', title: p.title, prompt: p.prompt, aspect: c.aspect, seconds, hold_id: hold.id, hold_est: est });
  const msg = c.chat ? (await db.prepare(`INSERT INTO ws_msgs (chat_id, role, text, video) VALUES (?, 'assistant', ?, ?) RETURNING id`).bind(c.chat, reply, JSON.stringify({ id })).first<{ id: number }>())?.id ?? null : null;
  if (msg) await db.prepare('UPDATE videos SET msg_id = ? WHERE id = ?').bind(msg, id).run();
  try { await c.wf.create({ id: 'vid-' + id, params: { id, lang } }); }
  catch (e) {
    console.error('[video wf]', e);
    await finishVideo({ LEADS: db }, id, { ok: false, err: 'start' }, lang);
  }
  const v = await getVideo(db, id);
  return { status: 200, reply, video: v ? publicVideo(v) : undefined, task, msg: msg ?? undefined };
}

type FinEnv = { LEADS: DB; RESEND_API_KEY?: string; LEAD_EMAIL_FROM?: string; TELEGRAM_BOT_TOKEN?: string; TELEGRAM_CHAT_ID?: string; [k: string]: unknown };

async function tg(env: FinEnv, text: string) {
  const t = env.TELEGRAM_BOT_TOKEN?.trim(), chat = env.TELEGRAM_CHAT_ID?.trim();
  if (!t || !chat) return;
  await fetch(`https://api.telegram.org/bot${t}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text }) }).catch(() => {});
}

/** The end of a clip: charge or release the money, put the result where the person sees it, close the task. Idempotent. */
export async function finishVideo(env: FinEnv, id: string, r: { ok: boolean; err?: string }, lang: string) {
  const db = env.LEADS;
  const v = await getVideo(db, id);
  if (!v || v.status === 'ready' || (v.status === 'failed' && !r.ok)) return;
  const { settle, release } = await import('./gate.js');
  const usd = r.ok ? Math.round(v.seconds * (await usdPerSec(db)) * 1000) / 1000 : 0;
  if (v.hold_id) { if (r.ok) await settle(db, { id: v.hold_id, est: v.hold_est }, usd); else await release(db, { id: v.hold_id, est: v.hold_est }, 'video_' + (r.err || 'failed').slice(0, 20)); }
  await db.prepare(`UPDATE videos SET status = ?, err = ?, usd = ?, upd = datetime('now') WHERE id = ?`).bind(r.ok ? 'ready' : 'failed', r.ok ? null : (r.err || 'failed').slice(0, 200), usd, id).run();
  if (v.kind === 'ws') {
    // The paid plan's volume (ws_work, 1 unit = 1 cent) goes down by the real price, like a Claude answer.
    if (r.ok && v.hold_id && v.client_id) { const { spendWork } = await import('./allowance.js'); const free = (await db.prepare(`SELECT payer FROM ledger WHERE id = ?`).bind(v.hold_id).first<{ payer: string }>().catch(() => null))?.payer === 'platform'; if (!free) await spendWork(db, v.client_id, Math.round(usd * 100)).catch(() => {}); }
    const text = r.ok
      ? L3(lang, `🎬 Готово: «${v.title}» — ${v.seconds} секунд. Скачать можно под роликом. Хотите другой вариант — напишите, что поменять.`, `🎬 Готово: «${v.title}» — ${v.seconds} секунд. Завантажити можна під роликом. Хочете інший варіант — напишіть, що змінити.`, `🎬 Ready: «${v.title}», ${v.seconds} seconds. Download it under the clip. Want another take? Write what to change.`)
      : failText(r.err === 'filtered' ? 'filtered' : r.err === 'no_key' ? 'no_key' : 'other', lang);
    if (v.msg_id) await db.prepare('UPDATE ws_msgs SET text = ?, video = ? WHERE id = ?').bind(text, JSON.stringify({ id }), v.msg_id).run();
    if (v.task_id) { const { closeTask } = await import('./tasks.js'); await closeTask(db, v.task_id, { ok: r.ok, msg: v.msg_id, what: 'video', usd, note: r.ok ? undefined : 'video: ' + (r.err || '').slice(0, 60) }); }
    if (!r.ok && r.err !== 'filtered') await tg(env, `🎬 Ролик клиента #${v.client_id} не снялся: ${r.err}. Деньги не списаны.`);
    return;
  }
  // A gift card.
  const g = v.gift ? (JSON.parse(v.gift) as Gift) : null;
  if (!g) return;
  const { configureMail, sendMail } = await import('./mail.js');
  configureMail(env.RESEND_API_KEY, env.LEAD_EMAIL_FROM);
  const link = `https://vaxogroup.com${g.lang === 'en' ? '' : '/' + g.lang}/gift/?g=${id}`;
  if (r.ok) {
    await sendMail(g.email, L3(g.lang, 'Ваш мультик готов 🎁', 'Ваш мультик готовий 🎁', 'Your cartoon is ready 🎁'), L3(g.lang, `Видеооткрытка для ${g.to} готова: ${link}\nОтправьте ссылку или скачайте ролик на странице. Ссылка постоянная — сохраните письмо.`, `Відеолистівка для ${g.to} готова: ${link}\nНадішліть посилання або завантажте ролик на сторінці. Посилання постійне — збережіть лист.`, `The video card for ${g.to} is ready: ${link}\nSend the link or download the clip on the page. The link is permanent: keep this email.`)).catch(() => false);
    await tg(env, `🎁 Видеооткрытка готова и отправлена: ${g.email} → ${link}`);
  } else if (!g.retried) {
    // One more try with a plainer scene; the buyer has paid, so we do not give up after one miss.
    const nid = await newVideo(db, { kind: 'gift', title: v.title, prompt: giftPrompt({ ...g, idea: '' }), aspect: v.aspect, seconds: v.seconds, gift: JSON.stringify({ ...g, retried: true, from_id: id }) });
    await db.prepare(`UPDATE videos SET status = 'paid' WHERE id = ?`).bind(nid).run();
    await db.prepare(`UPDATE videos SET err = ? WHERE id = ?`).bind(`retry:${nid}`, id).run();
  } else {
    await sendMail(g.email, L3(g.lang, 'Ваш мультик: нужно ещё немного времени', 'Ваш мультик: потрібно ще трохи часу', 'Your cartoon needs a little more time'), L3(g.lang, `Автоматически ролик не получился. Мы сделаем его вручную в течение 24 часов и пришлём ссылку сюда же. Если не устроит — вернём деньги, просто ответьте на это письмо.`, `Автоматично ролик не вийшов. Ми зробимо його вручну протягом 24 годин і надішлемо посилання сюди ж. Якщо не влаштує — повернемо гроші, просто дайте відповідь на цей лист.`, `The clip did not come out automatically. We will make it by hand within 24 hours and send the link here. If you are not happy, we refund: just reply to this email.`)).catch(() => false);
    await tg(env, `⚠️ Видеооткрытка не снялась дважды (${r.err}). Покупатель ${g.email}, заказ ${id}. Нужно сделать вручную (Flow) в течение 24 ч или вернуть деньги.`);
  }
}

// ——— Gift video cards (/gifts/) ———
export type Gift = { to: string; from: string; occasion: string; wish: string; idea: string; email: string; lang: string; inv?: string; retried?: boolean; from_id?: string };
export const GIFT_PRICE = 7.99;
export const GIFT_DESC = 'Vaxo gift: video card';
const cleanName = (s: unknown) => String(s || '').replace(/[^\p{L}\p{M}\s'’-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 30);
const cleanText = (s: unknown, n: number) => String(s || '').replace(/[<>{}\[\]]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);

/** The gift scene: Vax congratulates the person by name, in the buyer's language. */
export function giftPrompt(g: Gift): string {
  const line = (g.wish || L3(g.lang, `${g.to}, с праздником!`, `${g.to}, зі святом!`, `${g.to}, happy day!`)).split(/\s+/).slice(0, 12).join(' ');
  return `${VAX_LOOK}. Occasion: ${g.occasion}. Vax stands in a cozy festive room with soft bokeh lights${g.idea ? `, the scene hints at: ${g.idea.slice(0, 160)}` : ''}. Vax looks into the camera, waves happily, then holds a small glowing gift box toward the viewer and says warmly in ${LANG_NAME[g.lang] || 'English'}: "${line.replace(/"/g, '')}". Gentle slow push-in camera, joyful warm mood, soft festive music and a little sparkle sound. No text or captions on screen.`;
}

/** POST /api/gift/buy — the order and the mono payment page. */
export async function handleGiftBuy(db: DB, request: Request, monoToken: string | undefined, notify: Notify, origin: string): Promise<Response> {
  if (request.method !== 'POST') return json(405, { ok: false });
  const b = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const lang = ['en', 'ru', 'ua'].includes(String(b.lang)) ? String(b.lang) : 'en';
  const g: Gift = { to: cleanName(b.to), from: cleanName(b.from), occasion: cleanText(b.occasion, 40), wish: cleanText(b.wish, 90), idea: cleanText(b.idea, 300), email: String(b.email || '').trim().slice(0, 120), lang };
  if (!g.to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(g.email)) return json(400, { ok: false, error: 'fields' });
  if (!monoToken) return json(503, { ok: false, error: 'card_off' });
  const { buyerRef } = await import('./buyers.js');
  const ref = await buyerRef(db, g.email, typeof b.ref === 'string' ? b.ref.slice(0, 40) : null);
  const lead = await db.prepare(`INSERT INTO leads (mode, name, contact, interest, message, lang, ref, page, room, status, email_addr, source) VALUES ('request', ?, ?, 'gift-card', ?, ?, ?, '/gifts/', ?, 'new', ?, 'gifts')`)
    .bind(g.email.split('@')[0], g.email, `Gift video card for ${g.to} (${g.occasion})`, lang, ref, hex(12), g.email).run();
  const leadId = Number((lead as { meta?: { last_row_id?: number } }).meta?.last_row_id) || null;
  const number = await (await import('./invoices.js')).nextInvoiceNumber(db), token = hex(16);
  await db.prepare(`INSERT INTO invoices (number, token, lead_id, buyer, currency, amount, description, part, lang, due) VALUES (?, ?, ?, ?, 'USD', ?, ?, 'product', ?, date('now', '+2 days'))`)
    .bind(number, token, leadId, g.email, GIFT_PRICE, GIFT_DESC, lang).run();
  const id = await newVideo(db, { kind: 'gift', title: `${g.occasion} — ${g.to}`, prompt: giftPrompt(g), aspect: '9:16', seconds: 8, gift: JSON.stringify({ ...g, inv: token }) });
  await db.prepare(`UPDATE videos SET status = 'unpaid' WHERE id = ?`).bind(id).run();
  await notify(`🎁 Подарок: ${g.email} открыл оплату видеооткрытки $${GIFT_PRICE} для «${g.to}», счёт ${number}.`).catch(() => {});
  const { monoPay } = await import('./mono.js');
  return monoPay(db, monoToken, token, origin, { redirectUrl: `${origin}${lang === 'en' ? '' : '/' + lang}/gift/?g=${id}` });
}

/** mono confirmed a payment: a gift invoice turns its clip into «paid» (the Workflow starts from the page, the webhook or the hourly cron). */
export async function giftOnPaid(db: DB, invoiceId: number) {
  const inv = await db.prepare(`SELECT token, description, lead_id, amount FROM invoices WHERE id = ?`).bind(invoiceId).first<{ token: string; description: string; lead_id: number | null; amount: number }>();
  if (inv?.description !== GIFT_DESC) return;
  await ensureVideos(db);
  await db.prepare(`UPDATE videos SET status = 'paid', upd = datetime('now') WHERE kind = 'gift' AND status = 'unpaid' AND gift LIKE ?`).bind(`%"inv":"${inv.token}"%`).run();
  if (inv.lead_id) {
    const st = await db.prepare('SELECT status FROM leads WHERE id = ?').bind(inv.lead_id).first<{ status: string }>();
    if (st && st.status !== 'won') {
      await db.prepare(`UPDATE leads SET status = 'won', value_usd = ? WHERE id = ?`).bind(inv.amount, inv.lead_id).run();
      const { createPayouts } = await import('./payouts.js');
      await createPayouts(db, inv.lead_id).catch((e) => console.error('[gift payouts]', e));
    }
  }
}

/** Starts every paid gift whose clip is not being made yet (platform pays Google; the buyer already paid us). */
export async function startPaidGifts(db: DB, wf: Wf | undefined) {
  if (!wf) return 0;
  await ensureVideos(db);
  const rows = (await db.prepare(`SELECT id, gift FROM videos WHERE kind = 'gift' AND status = 'paid' LIMIT 5`).all<{ id: string; gift: string }>()).results || [];
  const { reserve } = await import('./gate.js');
  for (const r of rows) {
    const won = await db.prepare(`UPDATE videos SET status = 'making', upd = datetime('now') WHERE id = ? AND status = 'paid'`).bind(r.id).run();
    if (!(won as { meta?: { changes?: number } }).meta?.changes) continue;
    const est = Math.round(8 * (await usdPerSec(db)) * 1000) / 1000;
    const hold = await reserve(db, { client: 0, provider: 'gemini', op: 'gift_video', est, payer: 'platform', abs: 0, g: 0 });
    if (hold) await db.prepare('UPDATE videos SET hold_id = ?, hold_est = ? WHERE id = ?').bind(hold.id, est, r.id).run();
    const lang = (JSON.parse(r.gift || '{}') as Gift).lang || 'en';
    await wf.create({ id: 'vid-' + r.id, params: { id: r.id, lang } }).catch(async (e) => { console.error('[gift wf]', e); await db.prepare(`UPDATE videos SET status = 'paid' WHERE id = ?`).bind(r.id).run(); });
  }
  return rows.length;
}

/** GET /api/gift/<id> — what the gift page shows. Opening the page of a paid gift also starts it. */
export async function handleGiftState(db: DB, id: string, wf: Wf | undefined): Promise<Response> {
  let v = await getVideo(db, id);
  if (!v || v.kind !== 'gift') return json(404, { ok: false });
  if (v.status === 'unpaid') {
    // The buyer came back from mono before the webhook: ask mono now.
    const g = JSON.parse(v.gift || '{}') as Gift;
    const inv = await db.prepare(`SELECT id, status FROM invoices WHERE token = ?`).bind(g.inv || '').first<{ id: number; status: string }>();
    if (inv?.status === 'paid') await giftOnPaid(db, inv.id);
  }
  if (v.status === 'paid' || v.status === 'unpaid') { await startPaidGifts(db, wf); v = (await getVideo(db, id))!; }
  // A failed first take points to its retry: the page shows the retry.
  let show = v;
  if (v.status === 'failed' && v.err?.startsWith('retry:')) {
    const n = await getVideo(db, v.err.slice(6));
    if (n) { if (n.status === 'paid') await startPaidGifts(db, wf); show = (await getVideo(db, n.id)) || n; }
  }
  const g = JSON.parse(v.gift || '{}') as Gift;
  const inv = g.inv ? await db.prepare(`SELECT token FROM invoices WHERE token = ? AND status = 'open'`).bind(g.inv).first<{ token: string }>() : null;
  const status = show.status === 'failed' ? 'manual' : show.status === 'paid' ? 'making' : show.status;
  return json(200, { ok: true, status, url: show.status === 'ready' ? `/v/${show.id}.mp4` : null, to: g.to, from: g.from, occasion: g.occasion, wish: g.wish, pay: inv ? `/invoice/?t=${inv.token}` : null });
}

export type { VideoRow };
