// VAX Core-5 (27.11): one permission table for every kind of real action. The three autopilot modes
// (full / ask / manual) read the same table, so «what VAX may do» is decided in one place, not in prompts.
//  - auto:  VAX may do it on its own (it is journaled and can be undone).
//  - asked: only when the person's own message asks for this kind of change.
//  - never: VAX never does it — the person does it themselves (money, prices, messages to customers, publishing ads).
export type Mode = 'full' | 'ask' | 'manual';
export type Rule = 'auto' | 'asked' | 'never';
export type Kind = 'review.show' | 'review.hide' | 'review.delete' | 'partner.add' | 'partner.rate' | 'partner.public' | 'trust.on'
  | 'site.edit' | 'money' | 'price' | 'message.customers';

export const POLICY: Record<Kind, Record<Mode, Rule> & { label: Record<'ru' | 'ua' | 'en', string> }> = {
  'site.edit':       { full: 'auto',  ask: 'auto',  manual: 'asked', label: { ru: 'Правки текста и вида сайта', ua: 'Правки тексту й вигляду сайту', en: 'Site text and look' } },
  'review.show':     { full: 'auto',  ask: 'auto',  manual: 'asked', label: { ru: 'Показать отзыв', ua: 'Показати відгук', en: 'Show a review' } },
  'review.hide':     { full: 'auto',  ask: 'auto',  manual: 'asked', label: { ru: 'Скрыть отзыв', ua: 'Сховати відгук', en: 'Hide a review' } },
  'partner.add':     { full: 'auto',  ask: 'auto',  manual: 'asked', label: { ru: 'Новая партнёрская ссылка', ua: 'Нове партнерське посилання', en: 'New partner link' } },
  'partner.rate':    { full: 'auto',  ask: 'asked', manual: 'asked', label: { ru: 'Процент партнёрам', ua: 'Відсоток партнерам', en: 'Partner reward %' } },
  'partner.public':  { full: 'auto',  ask: 'asked', manual: 'asked', label: { ru: 'Показать/скрыть партнёрку на сайте', ua: 'Показати/сховати партнерку на сайті', en: 'Partner programme on the site' } },
  'review.delete':   { full: 'asked', ask: 'asked', manual: 'asked', label: { ru: 'Удалить отзыв', ua: 'Видалити відгук', en: 'Delete a review' } },
  'trust.on':        { full: 'asked', ask: 'asked', manual: 'asked', label: { ru: 'Включить «полностью сам»', ua: 'Увімкнути «повністю сам»', en: 'Turn on «fully on its own»' } },
  'money':           { full: 'never', ask: 'never', manual: 'never', label: { ru: 'Оплаты, возвраты, переводы', ua: 'Оплати, повернення, перекази', en: 'Payments, refunds, transfers' } },
  'price':           { full: 'never', ask: 'never', manual: 'never', label: { ru: 'Цены и скидки', ua: 'Ціни та знижки', en: 'Prices and discounts' } },
  'message.customers': { full: 'never', ask: 'never', manual: 'never', label: { ru: 'Сообщения вашим клиентам', ua: 'Повідомлення вашим клієнтам', en: 'Messages to your customers' } },
};

// What «the person asked for it» looks like, per kind (ru / ua / en).
const ASKED: Partial<Record<Kind, RegExp>> = {
  'site.edit': /сайт|страниц|сторінк|текст|заголов|кнопк|цвет|колір|фото|site|page|text|title|button|colou?r|photo/i,
  'review.show': /отзыв|відгук|review/i,
  'review.hide': /отзыв|відгук|review/i,
  'review.delete': /(удал|убер|видал|прибер|delete|remove)[^.?!]{0,40}(отзыв|відгук|review)|(отзыв|відгук|review)[^.?!]{0,40}(удал|убер|видал|прибер|delete|remove)/i,
  'partner.add': /партн|реферал|partner|referral|affiliate/i,
  // A partner programme is set up as one thing: asking for it covers its reward % and whether it is shown on the site.
  'partner.rate': /партн|реферал|partner|referral|affiliate|процент|відсот|вознагр|винагор|reward|commission|\d\s?%/i,
  'partner.public': /партн|реферал|partner|referral|affiliate/i,
  'trust.on': /(доверя|довіря|сам[аи]?\b|сам\s|автопилот|автопілот|полност|повніст|trust|autopilot|on your own|yourself)/i,
};

export function modeOf(v: string | null | undefined): Mode { return v === '1' ? 'full' : v === 'manual' ? 'manual' : 'ask'; }

/** May VAX do this kind of action now? `said` is the person's own last message. */
export function allowed(mode: Mode, kind: Kind, said: string): boolean {
  const r = POLICY[kind][mode];
  if (r === 'never') return false;
  if (r === 'auto') return true;
  return !!ASKED[kind]?.test(said || '');
}

/** Did the person's own message ask for this kind of change? */
export function askedFor(kind: Kind, said: string): boolean { return !!ASKED[kind]?.test(said || ''); }

/** 09.12 security audit (X7): a marker in the model's answer may come from text the model READ (a public review, a
 *  fetched page, an uploaded file) and not from the owner. Review changes are only ever done when the owner's own
 *  message speaks about reviews (in every mode), and a partner reward above 30% needs the owner's own words too. */
const OWNER_ONLY: Kind[] = ['review.show', 'review.hide', 'review.delete', 'trust.on'];
export function mayAct(mode: Mode, kind: Kind, said: string): boolean {
  return allowed(mode, kind, said) && (!OWNER_ONLY.includes(kind) || askedFor(kind, said));
}

/** Text the model only reads (reviews by visitors, files, pages) must not carry our action markers: «[[» and «]]» are
 *  broken up so «[[TRUST:on]]» in a review stays plain words and can never be copied through as an action. */
export const defang = (t: string) => String(t ?? '').replace(/\[\s*\[/g, '[ ').replace(/\]\s*\]/g, ' ]');

/** The table as plain rows for the cabinet: what VAX does itself, what only on request, what never. */
export function policyRows(mode: Mode, lang: string) {
  const l = (['ru', 'ua', 'en'].includes(lang) ? lang : 'en') as 'ru' | 'ua' | 'en';
  return (Object.keys(POLICY) as Kind[]).map((k) => ({ kind: k, rule: POLICY[k][mode], label: POLICY[k].label[l] }));
}

/** One honest line when an action was held back by the table. */
export function heldNote(kinds: Kind[], lang: string): string {
  if (!kinds.length) return '';
  const l = (['ru', 'ua', 'en'].includes(lang) ? lang : 'en') as 'ru' | 'ua' | 'en';
  const names = [...new Set(kinds)].map((k) => POLICY[k].label[l].toLowerCase()).join(', ');
  return ({ ru: `Не сделал без вашей прямой просьбы: ${names}. Напишите, если нужно — сделаю.`, ua: `Не зробив без вашого прямого прохання: ${names}. Напишіть, якщо треба — зроблю.`, en: `Not done without your direct request: ${names}. Say so and I will do it.` })[l];
}
