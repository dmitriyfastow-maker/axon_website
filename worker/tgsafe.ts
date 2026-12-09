// 10.12.2026 (owner decision): Telegram is a signal channel, never a store of user data.
// Every message to the owner's / staff Telegram passes here. Technical and system messages (monitor, AI keys, spend,
// Claude's own questions, the aggregate digest) go through with contacts and secrets scrubbed. Everything about a
// person (new chat, message, review, order, sign-up, manager action…) is reduced to a fixed label + the lead/partner
// number + money amounts: no names, e-mails, phones, message text, files, payment data, keys or tokens. The details
// stay in the Штаб (D1), where access is controlled.

/** Messages that are about the system itself, not about a person: scrubbed, otherwise kept. */
const TECH = ['🛡', '🔑', '🤖', '🎙', '⚙️', '☀️', '❓', '💡', '🧠', '💳', '🔐'];

/** Person-related events: what the owner sees in Telegram instead of the original text. */
const LABEL: Record<string, string> = {
  '💬': 'Новое сообщение в чате',
  '🆕': 'Новый разговор',
  '⭐': 'Новый отзыв',
  '🚩': 'Проверка качества: замечание к сообщению менеджера',
  '📇': 'Клиент оставил контакт',
  '🧾': 'Новый заказ в чате',
  '🙋': 'Клиент просит живого менеджера',
  '👤': 'Новый пользователь',
  '🗑': 'Пользователь удалил кабинет',
  '🏢': 'Новый бизнес в пульте',
  '⏰': 'Лид вернулся в общий пул (просрочка)',
  '🔄': 'Клиенты переданы от менеджеров на паузе',
  '📝': 'Новая заявка в менеджеры',
  '🚫': 'Заблокировано сообщение менеджера (попытка увести клиента)',
  '🤝': 'Лид взят менеджером',
  '↩️': 'Возврат или отказ',
  '🏆': 'Сделка выиграна',
  '❌': 'Сделка проиграна',
  '➡️': 'Статус сделки изменён',
  '📣': 'Новый лид',
  '🌐': 'Домен клиента',
  '✅': 'Подтверждение',
  '🟢': 'Клиент подтвердил действие — нужно выполнить',
  '👩‍💼': 'Вопрос от ФОП в «Финансах»',
  '🧪': 'INSIDERS Lab',
  '🛒': 'Магазин',
  '🧩': 'Модуль развёрнут',
  '🎁': 'Подарок или пробный период',
  '🎬': 'Новая задача в производство',
  '💸': 'Заявка на выплату партнёру',
  '🔁': 'Автопродление',
  '⛔': 'Оплата заблокирована',
  '⚠️': 'Требует внимания',
  '🔥': 'Открыто персональное демо',
  '💵': 'Нужна ваша цена по заказу',
};

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu;
const PHONE = /(?<![\p{L}\p{N}#$€₴.])\+?\d[\d ()\-]{7,}\d(?![\p{N}])/gu;
const SECRET = /\b(?:sk-ant-[\w-]+|AIza[\w-]{20,}|xox[\w-]+|ghp_\w+|whsec_\w+|eyJ[\w-]+\.[\w-]+\.[\w-]+|[A-Za-z0-9_-]{32,})\b/g;
const URL_Q = /(https?:\/\/[^\s?#]+)[?#]\S*/g; // links keep their path, never their query (tokens, e-mails)

/** Contacts, secrets and link queries out; the rest unchanged. */
export function scrub(text: string): string {
  return text
    .replace(URL_Q, '$1')
    .replace(EMAIL, '[почта]')
    .replace(SECRET, '[скрыто]')
    .replace(PHONE, (m) => ((m.match(/\d/g) || []).length >= 9 ? '[телефон]' : m));
}

const lead = (t: string) => {
  const s = t.trimStart();
  return TECH.find((e) => s.startsWith(e)) ?? Object.keys(LABEL).sort((a, b) => b.length - a.length).find((e) => s.startsWith(e)) ?? '';
};

/** What may be sent to Telegram for this notification. */
export function tgSafe(text: string): string {
  const t = String(text ?? '');
  const e = lead(t);
  if (TECH.includes(e)) return scrub(t).slice(0, 4000);
  // Person-related: label, numbers of the lead / invoice, money. Nothing written by or about the person.
  const ids = [...new Set(t.match(/#\d+/g) || [])].slice(0, 3);
  const money = [...new Set(t.match(/(?:\$\s?\d[\d.,]*|\d[\d.,]*\s?(?:USD|EUR|UAH|грн|\$|€))/g) || [])].slice(0, 3);
  const label = LABEL[e] || 'Событие';
  return `${e ? e + ' ' : 'ℹ️ '}${label}${ids.length ? ' ' + ids.join(', ') : ''}${money.length ? ' · ' + money.join(', ') : ''}\nПодробности — в Штабе.`;
}
