// Video clips in the workspace chat and paid gift video cards (/gifts/) — the business side of worker/video.ts.
import type { DB } from './partner.js';
import type { AiBinding } from './chat.js';
import type { Notify } from './deals.js';
import { ensureVideos, getVideo, newVideo, publicVideo, usdPerSec, type VideoRow } from './video.js';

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

const CLIP_SEC = 8;
/** 07.12.2026 (Dmitry: «всё входит в стоимость любого тарифа, каждое действие тратит свою долю лимитов»): a clip is part
 *  of every paid plan and spends the plan volume at its real cost (seconds × Google price, in AI cents like every other
 *  answer), so the 40% ceiling of the plan keeps holding. The Free plan films with a «friend» coupon (coupons.ts).
 *  `videos.inv` remembers how the clip was funded: 'vol:<units>' or 'cp:<coupon id>' — given back if it does not come out. */
export const CLIP_DESC = 'Video: AI clip';
export async function clipUnits(db: DB): Promise<number> { return Math.ceil(CLIP_SEC * (await usdPerSec(db)) * 100); }
const PLAN_NAME: Record<string, string> = { lite: 'Lite', personal: 'Plus', care: 'Pro', growth: 'Max', pro: 'Ultra' };
const OFF = (lang: string) => L3(lang, 'Ролики со звуком скоро будут сниматься прямо здесь — съёмку сейчас подключаем, денег за это не беру. Пока могу написать сценарий, раскадровку и текст для озвучки — просто попросите.', 'Ролики зі звуком скоро зніматимуться просто тут — зйомку зараз підключаємо, грошей за це не беру. Поки можу написати сценарій, розкадровку й текст для озвучення — просто попросіть.', 'Clips with sound will soon be filmed right here: we are connecting the filming now and charge nothing for it. Meanwhile I can write the script, the storyboard and the voiceover text: just ask.');

export type WsVideoCtx = {
  db: DB; ai: AiBinding | undefined; wf: Wf | undefined; me: { id: number; email?: string | null }; chat: number; lang: string; said: string; aspect: '9:16' | '16:9';
};

/** A clip asked for in the chat: Vax writes the scene, shows the price and a pay button; filming starts once paid. */
export async function startWsVideo(c: WsVideoCtx): Promise<{ reply: string; video?: ReturnType<typeof publicVideo>; msg?: number; error?: string; status: number }> {
  const { db, lang } = c;
  const { videoReady } = await import('./video.js');
  if (!c.wf || !(await videoReady(db))) return { status: 200, reply: OFF(lang), error: 'off' };
  const p = await videoPrompt(c.ai, c.said, lang);
  if (!p) return { status: 200, reply: L3(lang, 'Такой ролик я снять не могу: в нём реальные известные люди, бренды или то, что нельзя показывать. Опишите сцену с вымышленными героями — сниму.', 'Такий ролик я зняти не можу: у ньому реальні відомі люди, бренди або те, що не можна показувати. Опишіть сцену з вигаданими героями — зніму.', 'I cannot make this clip: it has real famous people, brands or something that cannot be shown. Describe the scene with made-up characters and I will make it.'), error: 'blocked' };
  const { allowance, wsLimits, spendWork, MONTH_CAPS } = await import('./allowance.js');
  const cp = await import('./coupons.js');
  const leadIds = ((await db.prepare('SELECT id FROM leads WHERE client_id = ?').bind(c.me.id).all<{ id: number }>().catch(() => ({ results: [] as { id: number }[] }))).results || []).map((r) => r.id);
  const alw = await allowance(db, leadIds).catch(() => null);
  // 09.12 security audit (B1): an unpaid plan (trial) is the Free plan here too, as in the workspace chat.
  const plan = alw && !alw.trial ? alw.plan : 'start';
  const units = await clipUnits(db);
  const email = String(c.me.email || '');
  const tester = /^test-[a-z]+@vaxogroup\.com$/.test(email);
  const lim = plan === 'start' ? null : await wsLimits(db, c.me.id, plan).catch(() => null);
  const left = lim ? Math.max(0, (lim.cap ?? 0) - (lim.used ?? 0)) : 0;
  const pctOf = (u: number) => (lim?.cap ? Math.max(1, Math.round((u / lim.cap) * 100)) : 0);
  const orient = L3(lang, c.aspect === '9:16' ? 'вертикальный' : 'горизонтальный', c.aspect === '9:16' ? 'вертикальний' : 'горизонтальний', c.aspect === '9:16' ? 'vertical' : 'horizontal');
  let fund: string, how: string;
  if (plan !== 'start' && left >= units) {
    fund = 'vol:' + units;
    how = L3(lang, `Входит в тариф: займёт около ${pctOf(units)}% месячного объёма (останется ~${Math.max(0, 100 - (lim?.month.pct ?? 0) - pctOf(units))}%).`, `Входить у тариф: займе близько ${pctOf(units)}% місячного обсягу (залишиться ~${Math.max(0, 100 - (lim?.month.pct ?? 0) - pctOf(units))}%).`, `Included in your plan: it uses about ${pctOf(units)}% of the monthly volume (about ${Math.max(0, 100 - (lim?.month.pct ?? 0) - pctOf(units))}% left after it).`);
  } else {
    const coupon = await cp.armedClip(db, c.me.id).catch(() => null) ?? (await db.prepare(`SELECT id FROM coupons WHERE client_id = ? AND kind = 'friend' AND status = 'new' ORDER BY id LIMIT 1`).bind(c.me.id).first<{ id: number }>().catch(() => null))?.id ?? null;
    if (coupon) {
      fund = 'cp:' + coupon;
      how = L3(lang, 'Снимаю по купону «Друг оплатил» — бесплатно.', 'Знімаю за купоном «Друг оплатив» — безкоштовно.', 'Filmed with your «Friend paid» coupon: free.');
    } else if (tester) {
      fund = 'vol:0'; how = L3(lang, 'Тестовый аккаунт: снимаю без списания.', 'Тестовий акаунт: знімаю без списання.', 'Test account: filmed without charge.');
    } else {
      const per = (p: string) => Math.floor((MONTH_CAPS[p] ?? 0) / units);
      const reset = lim?.month.reset ? new Date(lim.month.reset).toLocaleDateString(lang === 'en' ? 'en-GB' : 'uk-UA') : '';
      const reply = plan === 'start'
        ? L3(lang, `Ролики со звуком входят в любой платный тариф и тратят его объём: на Lite около ${per('lite')} роликов в месяц, на Plus около ${per('personal')}, на Pro около ${per('care')} (если объём не уходит на другое). На бесплатном тарифе ролик можно снять по купону «Друг оплатил»: пригласите друга по своей ссылке (Профиль и оплата → Пригласить), и через 14 дней после его первой оплаты купон придёт сам. Пока могу написать сценарий и раскадровку — просто попросите.`,
          `Ролики зі звуком входять у будь-який платний тариф і витрачають його обсяг: на Lite близько ${per('lite')} роликів на місяць, на Plus близько ${per('personal')}, на Pro близько ${per('care')} (якщо обсяг не йде на інше). На безкоштовному тарифі ролик можна зняти за купоном «Друг оплатив»: запросіть друга за своїм посиланням (Профіль і оплата → Запросити), і через 14 днів після його першої оплати купон прийде сам. Поки можу написати сценарій і розкадровку — просто попросіть.`,
          `Clips with sound are part of every paid plan and use its volume: about ${per('lite')} clips a month on Lite, ${per('personal')} on Plus, ${per('care')} on Pro (if the volume is not spent on other work). On the Free plan you can film one with a «Friend paid» coupon: invite a friend with your link (Profile and billing → Invite), and 14 days after their first payment the coupon arrives by itself. Meanwhile I can write the script and storyboard: just ask.`)
        : L3(lang, `Для ролика нужно около ${pctOf(units)}% месячного объёма, а его почти не осталось. Объём обновится ${reset}. Сейчас можно: перейти на тариф выше (${PLAN_NAME[plan] || ''} → больше объёма) в «Профиль и оплата», включить купон «+20%», если он есть, или пригласить друга — купон «Друг оплатил» даёт +30% объёма.`,
          `Для ролика потрібно близько ${pctOf(units)}% місячного обсягу, а його майже не залишилося. Обсяг оновиться ${reset}. Зараз можна: перейти на вищий тариф у «Профіль і оплата», увімкнути купон «+20%», якщо він є, або запросити друга — купон «Друг оплатив» дає +30% обсягу.`,
          `A clip needs about ${pctOf(units)}% of the monthly volume and there is almost none left. The volume renews on ${reset}. Right now you can move up a plan in «Profile and billing», turn on a «+20%» coupon if you have one, or invite a friend: a «Friend paid» coupon adds 30% volume.`);
      return { status: 200, reply, error: 'volume' };
    }
  }
  const reply = L3(lang,
    `🎬 Снимаю ролик «${p.title}»: ${CLIP_SEC} секунд со звуком, ${orient}. ${how} Это займёт 1–3 минуты — ролик появится здесь сам. Если не получится, объём вернётся.`,
    `🎬 Знімаю ролик «${p.title}»: ${CLIP_SEC} секунд зі звуком, ${orient}. ${how} Це займе 1–3 хвилини — ролик зʼявиться тут сам. Якщо не вийде, обсяг повернеться.`,
    `🎬 Filming the clip «${p.title}»: ${CLIP_SEC} seconds with sound, ${orient}. ${how} It takes 1–3 minutes and appears here by itself. If it does not come out, the volume comes back.`);
  const id = await newVideo(db, { client_id: c.me.id, chat_id: c.chat || null, kind: 'ws', title: p.title, prompt: p.prompt, aspect: c.aspect, seconds: CLIP_SEC, inv: fund, lang, price: 0, status: 'paid' });
  if (fund.startsWith('cp:')) await cp.useClipCoupon(db, Number(fund.slice(3)), id).catch((e) => console.error('[clip coupon]', e));
  else if (units > 0 && fund !== 'vol:0') await spendWork(db, c.me.id, units).catch((e) => console.error('[clip work]', e));
  const msg = c.chat ? (await db.prepare(`INSERT INTO ws_msgs (chat_id, role, text, video) VALUES (?, 'assistant', ?, ?) RETURNING id`).bind(c.chat, reply, JSON.stringify({ id })).first<{ id: number }>())?.id ?? null : null;
  if (msg) await db.prepare('UPDATE videos SET msg_id = ? WHERE id = ?').bind(msg, id).run();
  await startPaidVideos(db, c.wf);
  const v = await getVideo(db, id);
  return { status: 200, reply, video: v ? publicVideo(v) : undefined, msg: msg ?? undefined };
}

import { tgSafe } from './tgsafe.js';

type FinEnv = { LEADS: DB; RESEND_API_KEY?: string; LEAD_EMAIL_FROM?: string; TELEGRAM_BOT_TOKEN?: string; TELEGRAM_CHAT_ID?: string; [k: string]: unknown };

async function tg(env: FinEnv, text: string) {
  const t = env.TELEGRAM_BOT_TOKEN?.trim(), chat = env.TELEGRAM_CHAT_ID?.trim();
  if (!t || !chat) return;
  await fetch(`https://api.telegram.org/bot${t}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text: tgSafe(text) }) }).catch(() => {});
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
  // 07.12 (Dmitry: «по-любому должен быть результат»): a workspace clip that did not come out is filmed again by itself,
  // up to 3 takes, each with a plainer and safer scene (most misses are a refused or overloaded first prompt). The plan
  // volume or coupon moves to the new take; only after the 3rd miss is it given back (nothing is charged for no result).
  if (!r.ok && v.kind === 'ws' && r.err !== 'gone') {
    let take = 1; try { take = Number((JSON.parse(v.gift || '{}') as { take?: number }).take) || 1; } catch { /* */ }
    if (take < 3) {
      const { newVideo } = await import('./video.js');
      const base = v.prompt.split('\n\nKeep it')[0];
      const prompt = take === 1
        ? `${base}\n\nKeep it family-friendly and simple: one continuous shot, no real people's names, no brands or logos, no text on screen.`
        : `${base.slice(0, 500)}. Keep it a simple, calm, family-friendly scene: one continuous shot, soft natural light, no text, no logos, gentle ambient sound.`;
      const nid = await newVideo(db, { client_id: v.client_id, chat_id: v.chat_id, msg_id: v.msg_id, task_id: v.task_id, kind: 'ws', title: v.title, prompt, aspect: v.aspect, seconds: v.seconds, inv: v.inv, lang: v.lang || lang, price: 0, gift: JSON.stringify({ take: take + 1 }), status: 'paid' } as never);
      await db.prepare(`UPDATE videos SET err = ? WHERE id = ?`).bind(`retry:${nid}`, id).run();
      if (v.msg_id) await db.prepare('UPDATE ws_msgs SET text = ? WHERE id = ?').bind(L3(lang, `🎬 Первый вариант «${v.title}» не получился — переснимаю сам (попытка ${take + 1} из 3). Ролик появится здесь.`, `🎬 Перший варіант «${v.title}» не вийшов — перезнімаю сам (спроба ${take + 1} з 3). Ролик з'явиться тут.`, `🎬 The first take of «${v.title}» did not work — filming it again myself (take ${take + 1} of 3). The clip will appear here.`), v.msg_id).run();
      await startPaidVideos(db, env.VAX_VIDEO as Wf | undefined);
      return;
    }
  }
  // The buyer's money was only held: ready → take it; not made (after every retry) → it goes back, nothing is charged.
  // A workspace clip is funded by the plan volume or a coupon ('vol:<units>' / 'cp:<id>'): a miss gives it back.
  if (v.kind === 'ws' && v.inv && /^(vol|cp):/.test(v.inv)) {
    if (!r.ok && v.inv.startsWith('vol:') && Number(v.inv.slice(4)) > 0 && v.client_id) await (await import('./allowance.js')).spendWork(db, v.client_id, -Number(v.inv.slice(4))).catch(() => {});
    if (!r.ok && v.inv.startsWith('cp:')) await (await import('./coupons.js')).undoClipCoupon(db, v.id).catch(() => {});
  }
  const tok = v.inv && !/^(vol|cp):/.test(v.inv) ? v.inv : v.gift ? (JSON.parse(v.gift) as Gift).inv : null;
  let released = false;
  if (tok) {
    const m = await import('./mono.js');
    const mt = env.MONO_ACQ_TOKEN as string | undefined;
    if (r.ok) await m.monoFinalize(db, mt, env.AI as never, (t: string) => tg(env, t), tok, 'https://vaxogroup.com/').catch((e) => console.error('[video finalize]', e));
    // A gift gets one more take with a plainer scene before its hold is let go.
    else if (!(v.kind === 'gift' && v.gift && !(JSON.parse(v.gift) as Gift).retried)) released = await m.monoRelease(db, mt, tok).catch(() => false);
  }
  if (v.kind === 'ws') {
    // Paid for apart from the plan: the plan's volume is not touched; a miss after payment is remade by hand or refunded.
    const text = r.ok
      ? L3(lang, `🎬 Готово: «${v.title}» — ${v.seconds} секунд. Скачать можно под роликом. Хотите другой вариант — напишите, что поменять.`, `🎬 Готово: «${v.title}» — ${v.seconds} секунд. Завантажити можна під роликом. Хочете інший варіант — напишіть, що змінити.`, `🎬 Ready: «${v.title}», ${v.seconds} seconds. Download it under the clip. Want another take? Write what to change.`)
      : released || !tok
        ? L3(lang, `Ролик «${v.title}» не снялся даже с трёх попыток — объём тарифа (или купон) вернулся, ничего не списано. Опишите сцену чуть иначе, и я сниму снова.`, `Ролик «${v.title}» не знявся навіть після кількох спроб — обсяг тарифу (або купон) повернувся, нічого не списано. Опишіть сцену трохи інакше, і я зніму знову.`, `The clip «${v.title}» did not come out even after several tries. The plan volume (or coupon) is back and nothing was used. Describe the scene a little differently and I will film it again.`)
        : L3(lang, `Ролик «${v.title}» автоматически не получился. Деньги вернём полностью в течение суток — или, если хотите, снимем его вручную: напишите здесь.`, `Ролик «${v.title}» автоматично не вийшов. Гроші повернемо повністю протягом доби — або, якщо хочете, знімемо його вручну: напишіть тут.`, `The clip «${v.title}» did not come out automatically. We refund in full within a day, or film it by hand if you prefer: just say so here.`);
    if (v.msg_id) await db.prepare('UPDATE ws_msgs SET text = ?, video = ? WHERE id = ?').bind(text, JSON.stringify({ id }), v.msg_id).run();
    if (v.task_id) { const { closeTask } = await import('./tasks.js'); await closeTask(db, v.task_id, { ok: r.ok, msg: v.msg_id, what: 'video', usd, note: r.ok ? undefined : L3(lang, 'снимем вручную за 24 ч', 'знімемо вручну за 24 год', 'we film it by hand within 24 h') }); }
    if (!r.ok) await tg(env, released || !tok ? `🎬 Ролик клиента #${v.client_id} не снялся (${r.err}); заморозка снята, денег не взяли. Заказ ${v.id}.` : `⚠️ Ролик клиента #${v.client_id} не снялся (${r.err}), а деньги уже списаны (заморозка не сработала). Вернуть $${v.price ?? ''} в течение суток. Заказ ${v.id}.`);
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
  } else if (released) {
    await sendMail(g.email, L3(g.lang, 'Видеооткрытка не получилась — деньги не списаны', 'Відеолистівка не вийшла — гроші не списано', 'The video card did not work out: nothing was charged'), L3(g.lang, `Мы попробовали несколько раз, но ролик не снялся. Деньги с карты не списаны — сумма разморожена. Можно заказать снова с другим описанием: ${link.replace(/gift\/\?g=.*/, 'gifts/')}`, `Ми спробували кілька разів, але ролик не знявся. Гроші з картки не списано — суму розморожено. Можна замовити знову з іншим описом: ${link.replace(/gift\/\?g=.*/, 'gifts/')}`, `We tried several times but the clip did not come out. Nothing was taken from your card: the hold is released. You can order again with a different description: ${link.replace(/gift\/\?g=.*/, 'gifts/')}`)).catch(() => false);
    await tg(env, `🎁 Видеооткрытка не снялась дважды (${r.err}); заморозка снята, денег не взяли. ${g.email}, заказ ${id}.`);
  } else {
    await sendMail(g.email, L3(g.lang, 'Ваш мультик: нужно ещё немного времени', 'Ваш мультик: потрібно ще трохи часу', 'Your cartoon needs a little more time'), L3(g.lang, `Автоматически ролик не получился. Деньги вернём полностью в течение суток — или, если хотите, сделаем ролик вручную: просто ответьте на это письмо.`, `Автоматично ролик не вийшов. Гроші повернемо повністю протягом доби — або, якщо хочете, зробимо ролик вручну: просто дайте відповідь на цей лист.`, `The clip did not come out automatically. We refund in full within a day, or make it by hand if you prefer: just reply to this email.`)).catch(() => false);
    await tg(env, `⚠️ Видеооткрытка не снялась дважды (${r.err}), а деньги уже списаны. Вернуть $${GIFT_PRICE} за сутки. Покупатель ${g.email}, заказ ${id}.`);
  }
}

// ——— Gift video cards (/gifts/) ———
export type Gift = { to: string; from: string; occasion: string; wish: string; idea: string; email: string; lang: string; inv?: string; retried?: boolean; from_id?: string };
export const GIFT_PRICE = 7.99;
export const GIFT_DESC = 'Video: gift card';
// Before 06.12 the gift invoice read 'Vaxo gift: video card'; 'Vaxo %' is how subscription invoices are found, so it moved.
const OLD_GIFT_DESC = 'Vaxo gift: video card';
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
  if (!(await (await import('./video.js')).videoReady(db))) return json(503, { ok: false, error: 'video_off' });
  const { buyerRef } = await import('./buyers.js');
  const ref = await buyerRef(db, g.email, typeof b.ref === 'string' ? b.ref.slice(0, 40) : null);
  const lead = await db.prepare(`INSERT INTO leads (mode, name, contact, interest, message, lang, ref, page, room, status, email_addr, source) VALUES ('request', ?, ?, 'gift-card', ?, ?, ?, '/gifts/', ?, 'new', ?, 'gifts')`)
    .bind(g.email.split('@')[0], g.email, `Gift video card for ${g.to} (${g.occasion})`, lang, ref, hex(12), g.email).run();
  const leadId = Number((lead as { meta?: { last_row_id?: number } }).meta?.last_row_id) || null;
  const number = await (await import('./invoices.js')).nextInvoiceNumber(db), token = hex(16);
  await db.prepare(`INSERT INTO invoices (number, token, lead_id, buyer, currency, amount, description, part, lang, due) VALUES (?, ?, ?, ?, 'USD', ?, ?, 'product', ?, date('now', '+2 days'))`)
    .bind(number, token, leadId, g.email, GIFT_PRICE, GIFT_DESC, lang).run();
  const id = await newVideo(db, { kind: 'gift', title: `${g.occasion} — ${g.to}`, prompt: giftPrompt(g), aspect: '9:16', seconds: 8, gift: JSON.stringify({ ...g, inv: token }), inv: token, lang, price: GIFT_PRICE, status: 'unpaid' });
  await notify(`🎁 Подарок: ${g.email} открыл оплату видеооткрытки $${GIFT_PRICE} для «${g.to}», счёт ${number}.`).catch(() => {});
  const { monoPay } = await import('./mono.js');
  return monoPay(db, monoToken, token, origin, { redirectUrl: `${origin}${lang === 'en' ? '' : '/' + lang}/gift/?g=${id}` });
}

/** mono confirmed a payment: a clip or gift invoice turns its clip into «paid» (the Workflow starts from the page, the chat, the webhook or the hourly cron). */
export async function videoOnPaid(db: DB, invoiceId: number) {
  const inv = await db.prepare(`SELECT token, description, lead_id, amount FROM invoices WHERE id = ?`).bind(invoiceId).first<{ token: string; description: string; lead_id: number | null; amount: number }>();
  if (!inv || ![CLIP_DESC, GIFT_DESC, OLD_GIFT_DESC].includes(inv.description)) return;
  await ensureVideos(db);
  await db.prepare(`UPDATE videos SET status = 'paid', upd = datetime('now') WHERE status = 'unpaid' AND (inv = ? OR (kind = 'gift' AND gift LIKE ?))`).bind(inv.token, `%"inv":"${inv.token}"%`).run();
  if (inv.lead_id) {
    const st = await db.prepare('SELECT status FROM leads WHERE id = ?').bind(inv.lead_id).first<{ status: string }>();
    if (st && st.status !== 'won') {
      await db.prepare(`UPDATE leads SET status = 'won', value_usd = ? WHERE id = ?`).bind(inv.amount, inv.lead_id).run();
      const { createPayouts } = await import('./payouts.js');
      await createPayouts(db, inv.lead_id).catch((e) => console.error('[video payouts]', e));
    }
  }
}
export const giftOnPaid = videoOnPaid;

/** mono holds the money on the card: the clip may start (the money is taken only when it is ready). */
export async function videoOnHold(db: DB, invoiceId: number) {
  const inv = await db.prepare(`SELECT token, description FROM invoices WHERE id = ?`).bind(invoiceId).first<{ token: string; description: string }>();
  if (!inv || ![CLIP_DESC, GIFT_DESC].includes(inv.description)) return;
  await ensureVideos(db);
  await db.prepare(`UPDATE videos SET status = 'paid', upd = datetime('now') WHERE status = 'unpaid' AND (inv = ? OR (kind = 'gift' AND gift LIKE ?))`).bind(inv.token, `%"inv":"${inv.token}"%`).run();
}

/** Starts every paid clip and gift not being made yet. Google is paid by the platform: the buyer already paid us. */
export async function startPaidVideos(db: DB, wf: Wf | undefined) {
  if (!wf) return 0;
  await ensureVideos(db);
  const rows = (await db.prepare(`SELECT * FROM videos WHERE kind IN ('gift', 'ws') AND status = 'paid' LIMIT 5`).all<VideoRow>()).results || [];
  const { reserve } = await import('./gate.js');
  for (const r of rows) {
    const won = await db.prepare(`UPDATE videos SET status = 'making', upd = datetime('now') WHERE id = ? AND status = 'paid'`).bind(r.id).run();
    if (!(won as { meta?: { changes?: number } }).meta?.changes) continue;
    const est = Math.round(r.seconds * (await usdPerSec(db)) * 1000) / 1000;
    const hold = await reserve(db, { client: r.client_id || 0, provider: 'gemini', op: r.kind === 'gift' ? 'gift_video' : 'clip_video', est, payer: 'platform', abs: 0, g: 0 });
    if (hold) await db.prepare('UPDATE videos SET hold_id = ?, hold_est = ? WHERE id = ?').bind(hold.id, est, r.id).run();
    const lang = r.lang || (JSON.parse(r.gift || '{}') as Gift).lang || 'en';
    if (r.kind === 'ws' && !r.task_id) { // a retake keeps the task and the message of the first take
      const { openTask } = await import('./tasks.js');
      const task = await openTask(db, r.client_id, r.chat_id, null, 'video', r.title).catch(() => null);
      if (task) await db.prepare('UPDATE videos SET task_id = ? WHERE id = ?').bind(task, r.id).run();
      if (r.msg_id) await db.prepare('UPDATE ws_msgs SET text = ? WHERE id = ?').bind(L3(lang, `🎬 Оплата получена — снимаю «${r.title}». Обычно 1–3 минуты, ролик появится здесь сам, вкладку можно закрыть.`, `🎬 Оплату отримано — знімаю «${r.title}». Зазвичай 1–3 хвилини, ролик зʼявиться тут сам, вкладку можна закрити.`, `🎬 Payment received: filming «${r.title}». Usually 1–3 minutes; it appears here by itself, you may close the tab.`), r.msg_id).run();
    }
    await wf.create({ id: 'vid-' + r.id, params: { id: r.id, lang } }).catch(async (e) => { console.error('[video wf]', e); await db.prepare(`UPDATE videos SET status = 'paid' WHERE id = ?`).bind(r.id).run(); });
  }
  return rows.length;
}
export const startPaidGifts = startPaidVideos;

/** A clip waiting for payment: the person came back from mono before the webhook, so ask mono now and start it. */
export async function refreshVideo(db: DB, v: VideoRow, wf: Wf | undefined): Promise<VideoRow> {
  const tok = v.inv && !/^(vol|cp):/.test(v.inv) ? v.inv : v.gift ? (JSON.parse(v.gift) as Gift).inv : null;
  if (v.status === 'unpaid' && tok) {
    const inv = await db.prepare(`SELECT id, status, mono_status FROM invoices WHERE token = ?`).bind(tok).first<{ id: number; status: string; mono_status: string | null }>();
    if (inv?.status === 'paid') await videoOnPaid(db, inv.id);
    else if (inv?.mono_status === 'hold') await videoOnHold(db, inv.id);
  }
  const now = (await getVideo(db, v.id)) || v;
  if (now.status === 'paid') { await startPaidVideos(db, wf); return (await getVideo(db, v.id)) || now; }
  return now;
}

/** GET /api/gift/<id> — what the gift page shows. Opening the page of a paid gift also starts it. */
export async function handleGiftState(db: DB, id: string, wf: Wf | undefined): Promise<Response> {
  let v = await getVideo(db, id);
  if (!v || v.kind !== 'gift') return json(404, { ok: false });
  v = await refreshVideo(db, v, wf);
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
