// «🔑 Ключи и подключения» (owner 03.12.2026: «не смог найти карточку ключа Gemini»). One place that says, for every
// key and connection the site uses, whether it is connected, where it comes from (a server secret or pasted in the HQ)
// and since when. Values never leave the server: only true/false, the source and the date.

export type KeySource = 'secret' | 'hq' | null;
export interface KeyRow {
  id: string; icon: string; name: string; what: string; how: string;
  connected: boolean; source: KeySource; at: string | null;
  /** the HQ can take a pasted key for it (POST /claude-key or /gemini-key) */
  paste: 'claude' | 'claude-test' | 'gemini' | null;
  /** «Проверить» makes one tiny real request with the key */
  check: boolean;
  /** not connected and that is a problem right now (shown on «Сегодня») */
  needed: boolean;
}

const has = (v: unknown) => typeof v === 'string' ? v.trim().length > 0 : !!v;

export function keyStatus(st: Record<string, string>, env: Record<string, unknown>): KeyRow[] {
  // 10.12: a key pasted in the HQ is used before the server secret (runtime order in tts.geminiKey / index test key).
  const pick = (secret: string | null, setting: string | null, atKey: string | null): { connected: boolean; source: KeySource; at: string | null } =>
    setting && has(st[setting]) ? { connected: true, source: 'hq', at: (atKey && st[atKey]) || null }
      : secret && has(env[secret]) ? { connected: true, source: 'secret', at: null }
        : { connected: false, source: null, at: null };
  const rows: KeyRow[] = [];
  const add = (r: Omit<KeyRow, 'connected' | 'source' | 'at'>, s: ReturnType<typeof pick>) => rows.push({ ...r, ...s, needed: r.needed && !s.connected });
  add({ id: 'claude', icon: '🤖', name: 'Claude — основной ключ', what: 'Ответы Vax и задачи клиентов на уровне Claude. Без него — модели попроще.', how: 'console.anthropic.com → API Keys → «Create Key» (начинается с sk-ant-)', paste: 'claude', check: true, needed: true },
    pick('ANTHROPIC_API_KEY', 'anthropic_key', 'anthropic_key_at'));
  add({ id: 'claude-test', icon: '🧪', name: 'Claude — тестовый ключ (vaxo-test, лимит $8)', what: 'Только проверки в тестовом аккаунте test-ultra. Клиенты через него не идут.', how: 'console.anthropic.com → API Keys → «Create Key» → рабочее пространство vaxo-test', paste: 'claude-test', check: true, needed: false },
    pick('ANTHROPIC_KEY_TEST', 'anthropic_key_test', 'anthropic_key_test_at'));
  add({ id: 'gemini', icon: '🎙', name: 'Google Gemini — живые голоса', what: 'VAXO говорит живыми голосами. Без ключа говорит голос браузера.', how: 'aistudio.google.com/apikey → «Копировать» (начинается с AIza)', paste: 'gemini', check: true, needed: true },
    pick('GEMINI_API_KEY', 'gemini_key', 'gemini_key_at'));
  add({ id: 'workers-ai', icon: '☁️', name: 'Cloudflare Workers AI', what: 'Бесплатные модели: черновики, проверки, запасной ИИ.', how: 'Встроено в Cloudflare, ключ не нужен', paste: null, check: false, needed: true },
    has(env.AI) ? { connected: true, source: 'secret', at: null } : { connected: false, source: null, at: null });
  add({ id: 'telegram', icon: '✈️', name: 'Telegram — уведомления вам', what: 'Вопросы Claude, тревоги и сводка дня приходят в Telegram.', how: 'Бот уже создан; меняется только через секреты сервера', paste: null, check: false, needed: true },
    has(env.TELEGRAM_BOT_TOKEN) && has(env.TELEGRAM_CHAT_ID) ? { connected: true, source: 'secret', at: null } : { connected: false, source: null, at: null });
  add({ id: 'resend', icon: '✉️', name: 'Resend — письма', what: 'Коды входа по почте и письма клиентам.', how: 'resend.com → API Keys', paste: null, check: false, needed: true },
    pick('RESEND_API_KEY', null, null));
  add({ id: 'google', icon: '🔐', name: 'Вход через Google', what: 'Кнопка «Войти через Google» для вас, клиентов и партнёров.', how: 'console.cloud.google.com → Credentials', paste: null, check: false, needed: true },
    has(env.GOOGLE_CLIENT_ID) && has(env.GOOGLE_CLIENT_SECRET) ? { connected: true, source: 'secret', at: null } : { connected: false, source: null, at: null });
  add({ id: 'mono', icon: '💳', name: 'monobank — приём оплат', what: 'Оплата картой на сайте (эквайринг ФОП).', how: 'web.monobank.ua → Эквайринг → токен', paste: null, check: false, needed: false },
    pick('MONO_ACQ_TOKEN', null, null));
  add({ id: 'cf-saas', icon: '🌐', name: 'Cloudflare — свои домены клиентов', what: 'Клиент подключает свой домен к сайту VAXO.', how: 'dash.cloudflare.com → API Tokens', paste: null, check: false, needed: false },
    pick('CF_SAAS_TOKEN', null, null));
  add({ id: 'creem', icon: '🧾', name: 'Creem — платёжный провайдер', what: 'Подключим, когда выберем платёжного провайдера (сейчас ждём ответов).', how: 'creem.io → Developers → API Keys', paste: null, check: false, needed: false },
    pick('CREEM_API_KEY', null, null));
  add({ id: 'paddle', icon: '🧾', name: 'Paddle — платёжный провайдер', what: 'Запасной вариант; подключим только если выберем его.', how: 'paddle.com → Developer tools → Notifications', paste: null, check: false, needed: false },
    pick('PADDLE_WEBHOOK_SECRET', null, null));
  return rows;
}

/** What the worker passes to the HQ: presence only matters, but the Gemini/Claude values are needed for «Проверить». */
export const KEY_ENV = ['ANTHROPIC_API_KEY', 'ANTHROPIC_KEY_TEST', 'GEMINI_API_KEY', 'AI', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'RESEND_API_KEY',
  'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'MONO_ACQ_TOKEN', 'CF_SAAS_TOKEN', 'CREEM_API_KEY', 'PADDLE_WEBHOOK_SECRET'] as const;
export function keyEnv(env: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of KEY_ENV) out[k] = env[k];
  return out;
}
