// Audit R2 (27.11): a reply that only promises («Понял, сделаю…», «появится на холсте», «I'll prepare it») and carries no
// result. Offers («если хотите, сделаю…», «могу сделать…», questions) are fine: those leave the choice to the person.
const END = '(?=[\\s,.!?:;…»"—–-]|$)';
const PROMISE = new RegExp(
  '(сделаю|подготовлю|соберу|создам|внесу|обновлю|настрою|напишу|займусь|приступаю|начинаю|готовлю|исправлю|переделаю|добавлю|изменю|пришлю|отправлю|зроблю|підготую|зберу|створю|внесу|оновлю|налаштую|напишу|займуся|починаю|готую|виправлю|додам|зміню|надішлю)' + END +
  '|появится (на холсте|справа|ниже|здесь)|з[’\']?явиться (на полотні|праворуч|нижче)|в фоне|у фоні|' +
  "\\bI(?:'ll| will) (do|make|build|prepare|create|update|set up|write|fix|add|change|send|get (it|this|that) done|work on)\\b|will appear on the canvas|in the background|\\bworking on it\\b",
  'i');
const OFFER = /(если|якщо|хотите|хочете|хочеш|могу|можу|можно|можна|давайте|скажите|скажіть|напишите|напишіть|нужно ли|чи потрібно|\bif\b|\bwant\b|\bwould you\b|\bshall i\b|\bcan i\b|\blet me know\b|\bi can\b)/i;

/** True when a short reply only promises to do the work and nothing was made. */
const PLAN_OF_PROMISES = /(что я сделаю|я сделаю следующее|сейчас я (сделаю|подготовлю|обновлю|внесу)|що я зроблю|зараз я (зроблю|підготую|оновлю)|here(?:'|’)?s what i(?:'|’)?ll do|what i(?:'|’)?ll do now|what i will do now)/i;
export function isEmptyPromise(reply: string): boolean {
  const t = reply.replace(/\s+/g, ' ').trim();
  if (PLAN_OF_PROMISES.test(t)) return true; // «Что я сделаю сейчас: 1. Обновлю… 2. Подготовлю…» — a list of promises, at any length
  if (!t || t.length > 600) return false; // a long reply carries the work itself
  const sentences = t.split(/(?<=[.!?…])\s+/);
  return sentences.some((s) => PROMISE.test(s) && !OFFER.test(s) && !/\?\s*$/.test(s));
}

// «Что я сделал: обновил цвет… Всё готово на холсте» with no result on the Canvas: a claim of work nobody did.
const CLAIM = /(готово|сделал|обновил|добавил|изменил|внес|внёс|применил|применено|собрал|оформил|настроил|зробив|оновив|додав|змінив|застосовано|зібрав|налаштував|done|updated|added|changed|applied)[^.!?\n]{0,90}(холст|полотн|canvas|вкладк|в настройках|на сайте|на сайті|сайт[еау]?(?![а-яёіїє])|on (the|your) site|\btab\b)|что я сделал|що я зробив|what i (did|changed)/i;
export const isFalseClaim = (reply: string) => CLAIM.test(reply.replace(/\s+/g, ' '));

export const NOT_MADE: Record<string, string> = {
  ru: 'Честно: в этом ответе я ещё ничего не сделал, хотя написал, что сделаю. Напишите «сделай сейчас» — соберу результат прямо в следующем ответе. Если это то, чего Vax сам не умеет (ролик, бронирование, оплата), скажу прямо и предложу, как сделать.',
  ua: 'Чесно: у цій відповіді я ще нічого не зробив, хоча написав, що зроблю. Напишіть «зроби зараз» — зберу результат просто в наступній відповіді. Якщо це те, чого Vax сам не вміє (ролик, бронювання, оплата), скажу прямо й запропоную, як зробити.',
  en: 'To be honest: nothing was made in this reply yet, although I said I would. Write “do it now” and I will build the result right in the next reply. If it is something Vax cannot do itself (a video, a booking, a payment), I will say so plainly and offer a way.',
};

/** «Change my site» when there is no Vaxo page to change (a guest, or a site made elsewhere). */
export const NO_PAGE: Record<string, string> = {
  ru: 'Менять сайт словами я могу, когда он сделан в Vaxo: напишите, для какого бизнеса, — соберу его прямо сейчас, а потом правки («сделай зелёным», «добавь раздел») применяются сразу. Если сайт уже есть в Vaxo — войдите и откройте его проект. Сайт на другой платформе я изменить не могу, но дам готовый текст и код блока, чтобы вставить его самому.',
  ua: 'Змінювати сайт словами я можу, коли його зроблено у Vaxo: напишіть, для якого бізнесу, — зберу його просто зараз, а потім правки («зроби зеленим», «додай розділ») застосовуються одразу. Якщо сайт уже є у Vaxo — увійдіть і відкрийте його проєкт. Сайт на іншій платформі я змінити не можу, але дам готовий текст і код блоку, щоб вставити його самостійно.',
  en: 'I can change a site by words when it is made in Vaxo: tell me what business it is for and I will build it right now; after that, edits («make it green», «add a section») apply at once. If your site is already in Vaxo, sign in and open its project. A site on another platform I cannot change, but I will give you the ready text and the code of the block to paste yourself.',
};
