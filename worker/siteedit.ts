// Audit R2/R3 (27.11): «change my site by words» is a real action, not a promise. The model returns only the fields to
// change as JSON; the server applies them to the live page (the old version is kept for undo) and the reply lists only
// what really changed. If nothing changed, Vax says so honestly instead of «done».
import { cleanSite, type Site } from './modules.js';

const VERB = /(верни|вернуть|откат|отмени|поверни|скасуй|restore|revert|undo|измени|поменя|замени|смени|добав|убер|удали|исправ|перепиш|переделай|сделай|обнови|постав|перекрас|переимен|зміни|поміня|заміни|додай|прибер|видали|виправ|перепиши|онови|зроби|change|replace|add|remove|delete|fix|rewrite|update|make|rename|recolou?r|set)/i;
const PART = /(сайт|страниц|сторінк|лендинг|цвет|колір|кольор|фон|раздел|розділ|блок|секци|секці|заголов|подзаголов|кнопк|услуг|послуг|меню|прайс|цен[аыу]|ціни|текст|опис|описани|о нас|про нас|шапк|вопрос|питанн|faq|шаг|крок|стил|тон|site|page|colou?r|background|section|block|headline|title|subtitle|button|services?|menu|prices?|text|about|faq|questions?|steps?|style|tone)/i;
const NEW_SITE = /(нов(ый|ий|ую)\s+(сайт|лендинг|страниц)|new\s+(site|page|website|landing)|ещё\s+(один\s+)?сайт|ще\s+(один\s+)?сайт|another\s+(site|page))/i;

/** An edit wish for a page the person already has (checked only when the chat's project has a live page). */
/** «Верни как было», «отмени последнюю правку»: the previous saved version comes back, no model needed. */
export const wantsUndo = (q: string) => /(верни|вернуть|откат|отмени|поверни|скасуй|restore|revert|undo)/i.test(q) && /(как было|прежн|предыдущ|последн|правк|изменени|назад|попередн|як було|back|previous|last (change|edit)|undo)/i.test(q) && !/#[0-9a-f]{6}|цвет|колір|colou?r|заголов|услуг|кнопк|текст/i.test(q);
export const wantsSiteEdit = (q: string) => q.length <= 600 && VERB.test(q) && PART.test(q) && !NEW_SITE.test(q);

const FIELDS = ['title', 'sub', 'about', 'kicker', 'accent', 'color', 'promise', 'cta', 'ask', 'services', 'steps', 'faq', 'style', 'hero'] as const;
type Field = typeof FIELDS[number];

/** The page as the model sees it: services with their details as «Name — detail» lines. */
export function pageForModel(s: Site) {
  return {
    title: s.title, sub: s.sub, about: s.about, kicker: s.kicker ?? '', accent: s.accent ?? '', color: s.color ?? '', promise: s.promise ?? '',
    cta: s.cta, ask: s.ask ?? '', style: s.style ?? '', hero: s.hero ?? '',
    services: s.services.map((x, i) => (s.details?.[i] ? `${x} — ${s.details[i]}` : x)), steps: s.steps ?? [], faq: s.faq ?? [],
  };
}

export function editPrompt(s: Site, wish: string): string {
  return `You change a live business website exactly as its owner asks. Current page (JSON):
${JSON.stringify(pageForModel(s))}
The owner asks: ${wish.slice(0, 600)}
Rules: change only what they asked. Keep the page language (${s.lang}). «color» is the brand colour as #rrggbb (green #2e7d32, dark green #1b5e20, blue #1e5bd8, red #c62828, orange #ef6c00, purple #6a1b9a, pink #d81b60, black #111111, gold #b8860b, brown #6d4c41, teal #00897b). «services» is the list of offers, at most 6, each «Name — short detail»; to add a section or a menu item, add it there (keep the old ones unless they asked to remove). «faq» is [{"q","a"}], at most 5. «steps» is exactly 3 short lines. Never invent prices, addresses, phones, reviews or numbers that the owner did not give.
Reply with ONLY a JSON object of the fields that change, with their full new values, plus "said": one short line in the owner's language that names what you changed. A new photo is made by the server itself: for a photo wish just reply {} plus any text changes. If the wish cannot be done with these fields (a new page, a domain, a booking form), reply {"cannot":"<one short line why and what to do instead, in the owner's language>"}.`;
}

/** Applies the model's JSON to the page: the new page and the list of fields that really changed. */
export function applyEdit(old: Site, patch: Record<string, unknown>): { site: Site; changed: Field[] } {
  const base = pageForModel(old) as Record<string, unknown>;
  const next: Record<string, unknown> = { ...old, ...base };
  for (const f of FIELDS) if (f in patch && patch[f] !== undefined && patch[f] !== null) next[f] = patch[f];
  // A colour that is not #rrggbb would wipe the old one: keep the old colour instead.
  if (!/^#[0-9a-f]{6}$/i.test(String(next.color || ''))) next.color = old.color;
  // details live inside the «Name — detail» lines now: drop the old ones so cleanSite takes them from the lines.
  delete next.details;
  const site = cleanSite(next, old.lang);
  site.book = old.book; site.imgs = old.imgs; site.img = old.img; site.tone = old.tone;
  const was = cleanSite({ ...old, ...base, details: undefined }, old.lang);
  const changed = FIELDS.filter((f) => JSON.stringify((site as Record<string, unknown>)[f] ?? null) !== JSON.stringify((was as Record<string, unknown>)[f] ?? null)
    || (f === 'services' && JSON.stringify(site.details ?? null) !== JSON.stringify(was.details ?? null)));
  return { site, changed: [...new Set(changed)] };
}

const NAMES: Record<string, Record<Field, string>> = {
  ru: { title: 'название', sub: 'подзаголовок', about: 'текст «о нас»', kicker: 'надпись над заголовком', accent: 'выделенные слова', color: 'цвет', promise: 'обещание', cta: 'кнопка', ask: 'призыв к заявке', services: 'услуги и разделы', steps: 'шаги', faq: 'вопросы и ответы', style: 'стиль', hero: 'первый экран' },
  ua: { title: 'назва', sub: 'підзаголовок', about: 'текст «про нас»', kicker: 'напис над заголовком', accent: 'виділені слова', color: 'колір', promise: 'обіцянка', cta: 'кнопка', ask: 'заклик до заявки', services: 'послуги й розділи', steps: 'кроки', faq: 'питання й відповіді', style: 'стиль', hero: 'перший екран' },
  en: { title: 'name', sub: 'subtitle', about: '«about» text', kicker: 'line above the headline', accent: 'highlighted words', color: 'colour', promise: 'promise', cta: 'button', ask: 'call to action', services: 'services and sections', steps: 'steps', faq: 'questions and answers', style: 'style', hero: 'first screen' },
};

export function editReply(lang: string, url: string, changed: Field[], said: string, photo = false): string {
  const n = NAMES[lang] ?? NAMES.en, P: Record<string, string> = { ru: 'новое фото', ua: 'нове фото', en: 'a new photo' };
  const list = [...changed.map((f) => n[f]), ...(photo ? [P[lang] ?? P.en] : [])].join(', ');
  const line = said.trim().replace(/\s+/g, ' ').slice(0, 200);
  if (lang === 'ru') return `Готово — сайт уже изменён: ${list}.${line ? ` ${line}` : ''}\nСтраница: ${url}\nПрошлая версия сохранена: её можно вернуть в «Истории версий» на холсте.`;
  if (lang === 'ua') return `Готово — сайт уже змінено: ${list}.${line ? ` ${line}` : ''}\nСторінка: ${url}\nПопередню версію збережено: її можна повернути в «Історії версій» на полотні.`;
  return `Done — the site is already changed: ${list}.${line ? ` ${line}` : ''}\nPage: ${url}\nThe previous version is saved: you can bring it back in «Version history» on the Canvas.`;
}

export const EDIT_FAIL: Record<string, string> = {
  ru: 'Не получилось изменить сайт: я не нашёл, что именно поменять. Напишите точнее, например: «сделай цвет зелёным» или «добавь в услуги раздел «Десерты»». Сайт не тронут.',
  ua: 'Не вдалося змінити сайт: я не зрозумів, що саме поміняти. Напишіть точніше, наприклад: «зроби колір зеленим» або «додай у послуги розділ «Десерти»». Сайт не змінено.',
  en: 'I could not change the site: I did not find what exactly to change. Say it more precisely, e.g. “make the colour green” or “add a «Desserts» section to the services”. The site is untouched.',
};
