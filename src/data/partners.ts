// Partner program terms — the single source of truth for the landing page (/partners/) and the cabinet.
// Every partner gets the full rates from day one. Change a number here and every page follows.
import type { Lang } from '../i18n';

/** Single tier (first commercial version): one sale pays one partner — the one whose link the client signed
 *  up and bought by. No sponsor (team) share and no share of friends invited by a partner's clients. */
export const legacyTier = (): boolean => false;
/** Version of the partner terms a partner must accept before a payout profile, a payout request or the first commission
 *  is paid out. Bump it whenever the partner terms change. */
export const PARTNER_TERMS_VERSION = '2026-12-08';
/** Commission, %. */
export const RATES = {
  agencyOwn: 50, // client the partner (or a client) brought: 50% of the first payment (Dmitry, 31.10.2026)
  agencyGiven: 20, // warm lead Vaxo hands to the partner to close
  agencyRenewal: 30, // every renewal / monthly payment, for life
  fullCycle: 50, // brought the client AND closed the deal on a call
  clipFirst: 50, // legacy content plan A — now the same as everyone
  clipLife: 30, // legacy content plan B — now the same as everyone
  products: 50, // our digital products
  offers: 70, // share of the payout Vaxo receives from partner offers
  team: 0, // no second level (single tier)
  viral: 0, // no share of friends invited by clients
  cashback: 5, // clients get 5% of each renewal back as extra work volume (Vax bonuses)
  holdDays: 14, // commission becomes payable after the refund window
};

/** Who actually pays partners (09.12.2026). The payment provider (Merchant of Record) is not chosen yet (Creem / PayPro
 *  Global under review), so every partner-facing payout text is built from this one object: set `provider`, `min` and
 *  `schedule` when the contract is signed and all pages follow. While `provider` is null nothing promises a date,
 *  a minimum or a method, and Vaxo never takes payout requests or bank details (the provider pays directly after KYC). */
export const PAYOUT: { provider: string | null; min: string | null; schedule: Record<'en' | 'ru' | 'ua', string> | null } = {
  provider: null,
  min: null,
  schedule: null,
};
export function payoutLine(lang: 'en' | 'ru' | 'ua'): string {
  const p = PAYOUT, hold = RATES.holdDays;
  const who = { en: p.provider ? `our payment provider ${p.provider}` : 'our payment provider (Merchant of Record)', ru: p.provider ? `наш платёжный сервис ${p.provider}` : 'наш платёжный сервис (Merchant of Record)', ua: p.provider ? `наш платіжний сервіс ${p.provider}` : 'наш платіжний сервіс (Merchant of Record)' }[lang];
  const when = p.schedule ? p.schedule[lang] : { en: 'The payout schedule, methods and minimum will be shown here once the provider is connected.', ru: 'График, способы и минимум выплат появятся здесь, когда сервис будет подключён.', ua: 'Графік, способи й мінімум виплат з’являться тут, коли сервіс буде підключено.' }[lang];
  const min = p.min ? { en: ` Minimum payout: ${p.min}; smaller sums carry over.`, ru: ` Минимальная выплата: ${p.min}; меньшие суммы копятся.`, ua: ` Мінімальна виплата: ${p.min}; менші суми накопичуються.` }[lang] : '';
  return {
    en: `Commissions are paid to you directly by ${who}, after a short identity check on its side — Vaxo never asks for or stores your bank details and takes no payout requests. A commission becomes payable after the ${hold}-day refund window. ${when}${min}`,
    ru: `Комиссию вам напрямую выплачивает ${who} после короткой проверки личности на его стороне — Vaxo не запрашивает и не хранит ваши банковские данные и не принимает заявки на выплату. Комиссия становится доступной после ${hold} дней на возврат. ${when}${min}`,
    ua: `Комісію вам напряму виплачує ${who} після короткої перевірки особи на його боці — Vaxo не запитує й не зберігає ваші банківські дані та не приймає заявки на виплату. Комісія стає доступною після ${hold} днів на повернення. ${when}${min}`,
  }[lang];
}

/** Platform prices (Decision 29, 31.10.2026): subscription a month, website build range, templates range. */
export const PRICES = { lite: 8, personal: 19, care: 39, growth: 129, pro: 299, templates: [9, 67] };

/** Calculator inputs; the calculator uses the middle of each range. */
export const CALC = {
  packages: [39, 129, 299], // first payment of a new subscription: Pro / Max / Ultra
  project: 1238, // a Max year paid upfront: 12 × $129 − 20% (Decision 50)
  template: 10, // single templates cost $9–$12
  bundle: 67, // all templates in one bundle
  support: 129, // the Max plan (plans: $39 / $129 / $299 a month)
};

export type CalcRow = { id: 'pk' | 'pr' | 'tp' | 'bd' | 'sp'; label: string; hint: string; max: number; step: number; value: number };

type Text = {
  meta: { title: string; description: string };
  eyebrow: string;
  h1: string;
  sub: string;
  join: string;
  login: string;
  flow: string[];
  stats: [number, string, string][]; // value, suffix/prefix pattern, label
  aloneH: string;
  aloneSub: string;
  alone: [string, string, string][]; // icon, title, text
  promoteH: string;
  directions: { name: string; rate: string; price: string; what: string; points: string[]; cta?: [string, 'earn' | 'shop' | 'cab'] }[];
  calcH: string;
  calcSub: string;
  calcRows: CalcRow[];
  calcPkg: string[];
  calcMonth: string;
  calcYear: string;
  calcNote: string;
  academyH: string;
  academySub: string;
  modules: [string, string][];
  ways: [string, string][];
  stepsH: string;
  steps: [string, string][];
  teamH: string;
  teamP: string;
  teamPoints: string[];
  soonTag: string;
  soonH: string;
  soonP: string;
  faqH: string;
  faq: [string, string][];
  rules: string;
  rulesLink: string;
  finalH: string;
  finalP: string;
  create: string;
};

const r = RATES;
const c = CALC;

const en: Text = {
  meta: {
    title: 'Vaxo Partners — earn by recommending Vax',
    description: `Recommend Vax — the platform that does the work: sites, apps, AI, ads and content. ${r.agencyOwn}% on services, ${r.products}% on templates, free training.`,
  },
  eyebrow: 'Partner program',
  h1: 'Recommend Vax and earn 50% of the first payment, then 30% every month.',
  sub: 'Share your link to Vax — the AI that does the work: sites, CRM, texts, calculations. You get a share of every payment your client makes, for as long as they stay. Free to join.',
  join: 'Become a partner →',
  login: 'Log in',
  flow: ['Your link', 'The client starts free', 'The client pays', 'You get paid'],
  stats: [
    [r.agencyOwn, '%', 'on Vaxo plans'],
    [r.products, '%', 'on our templates'],
    [r.agencyRenewal, '+%', 'every month the client pays'],
    [r.holdDays, ' days', 'from payment to payout'],
  ],
  aloneH: 'You are not on your own',
  aloneSub: 'Never sold anything online? That is fine. Your pitch is one line: “try an AI partner that moves first — free to start”.',
  alone: [
    ['🎓', 'Step-by-step training', 'Videos, posts, personal messages, communities — what to do, in what order, with examples.'],
    ['🤖', 'AI does the hard part', 'Ready prompts with your link already inside. One click and Vax writes the post or script for you, right in Vaxo.'],
    ['🦝', 'Vax sells with you', 'Vax talks to your client first: asks the goal, shows the plan and price, explains why, and does the work. You just bring people.'],
  ],
  promoteH: 'What you promote — and what you earn',
  directions: [
    {
      name: 'Vaxo plans',
      rate: `${r.agencyOwn}%`,
      price: 'plans from $19/mo',
      what: 'Vax does the work itself for anyone — from personal tasks to companies: sites, apps, AI, ads, content.',
      points: [`${r.agencyOwn}% of the first payment — any plan, month or year`, `+${r.agencyRenewal}% — every renewal and monthly payment, for life`, 'Your client gets 12 templates as a gift'],
      cta: ['Count my income →', 'earn'],
    },
    {
      name: 'Our templates',
      rate: `${r.products}%`,
      price: '$9 – $67',
      what: 'Ready-made templates and guides for everyday and work tasks. A cheap, easy first purchase — great for content.',
      points: ['Half of every sale is yours', 'Bundle of all templates — $67', 'Instant download, no support needed from you'],
      cta: ['See the templates →', 'shop'],
    },
  ],
  calcH: 'Count your income',
  calcSub: 'Real prices from our site. Move the sliders — every line shows exactly how it is counted.',
  calcRows: [
    { id: 'pk', label: 'New clients on a plan', hint: `${r.agencyOwn}% of their first payment`, max: 20, step: 1, value: 2 },
    { id: 'pr', label: 'Clients paying for a year (Max, $1,238)', hint: `${r.agencyOwn}% of $${c.project}`, max: 10, step: 1, value: 0 },
    { id: 'tp', label: 'Single templates ($9–$12)', hint: `${r.products}% of $${c.template}`, max: 200, step: 5, value: 20 },
    { id: 'bd', label: 'Template bundles ($67)', hint: `${r.products}% of $${c.bundle}`, max: 50, step: 1, value: 3 },
    { id: 'sp', label: 'Clients who keep paying (Max $129)', hint: `${r.agencyRenewal}% of $${c.support} every month`, max: 30, step: 1, value: 2 },
  ],
  calcPkg: ['Pro', 'Max', 'Ultra'],
  calcMonth: 'per month',
  calcYear: 'per year',
  calcNote: `Templates are counted at $${c.template} and monthly plans at Max $${c.support}/month. Example math, not a promise: real income depends only on real sales.`,
  academyH: 'Free training inside the cabinet',
  academySub: 'Short, practical lessons. Each one shows the free way to start and the maximum way for faster results.',
  modules: [
    ['Start here', 'How the money is made and your first 3 actions today'],
    ['Video factory', 'Short videos with AI: scripts, hooks, editing, posting'],
    ['Posts & your profile', 'A profile that sells, captions and a weekly content plan'],
    ['Personal messages', 'Find businesses, write to them personally, follow up — without spam'],
    ['Communities', 'Help in groups and forums so people come to you'],
    ['When someone answers', 'What to say and how to help them start in Vaxo'],
  ],
  ways: [
    ['Free way', 'A free Vaxo account and your phone. Vax writes the texts and scripts with you. Enough to start and earn.'],
    ['Maximum way', 'A paid Vaxo plan: Vax remembers your offer and style, writes a week of content in one go on the strongest AI models. Upgrade when you see results.'],
  ],
  stepsH: 'How it works',
  steps: [
    ['Sign up', 'Free, takes a minute. 18+ only.'],
    ['Follow “Start here”', 'A short checklist in your cabinet tells you exactly what to do first.'],
    ['Share honestly', 'Videos, posts, personal messages — with ready AI prompts.'],
    ['Paid by our payment provider', `For real sales, after the ${r.holdDays}-day refund window.`],
  ],
  teamH: 'Grow a team, earn from it',
  teamP: `Invite people with your personal link. They get the same terms. You earn only from your own clients.`,
  teamPoints: ['Only for real sales — never for the invite itself', 'Your team and their results are in your cabinet', 'Ready prompts to explain the program honestly'],
  soonTag: 'Soon',
  soonH: 'Prize draws for active partners',
  soonP: 'Regular draws and challenges with prizes for partners who post and help clients. Join now to take part from the first one.',
  faqH: 'Questions',
  faq: [
    ['Can clients invite people too?', 'Yes, by a personal link: the newcomer gets all 12 templates free. Clients get no money and no extra volume for it. Partners get money. One person counts once — by the first link.'],
    ['Does it cost anything?', 'No. Signing up, the cabinet, training and the AI toolkit are free.'],
    ['I have never worked online. Can I do it?', 'Yes. The “Start here” checklist and training show every step. AI writes the texts with you.'],
    ['How much will I earn?', 'It depends only on real sales you bring. The calculator above shows the exact math. We never promise income.'],
    ['When and how do I get paid?', `Every week, for money that has stayed with us ${r.holdDays} days (refund protection). You choose the way in the cabinet: a Ukrainian FOP account (100%), a Ukrainian card without a FOP under a civil contract (we withhold the taxes, ≈63% arrives), or Wise / Payoneer / a bank (the bank’s transfer fee of ≈$15–40 comes off the payout).`],
    ['Where can I promote?', 'Anywhere, honestly: social media, video, blogs, communities, your own clients. No spam, no fake reviews, no paid clicks.'],
    ['Does my buyer have to register?', 'Only an email — that is the lightest possible start. A buyer who comes by your link and pays for even one template is remembered by that email for good.'],
    ['Do I earn when the same person buys again?', `Yes, for life. Whatever that person buys later with the same email — templates, a plan, a project — pays you ${r.agencyRenewal}% every time. The first purchase pays ${r.agencyOwn}%.`],
    ['Can I be paid in crypto?', 'Not for now. Crypto payouts will be possible only once Ukraine’s virtual-assets law is in force and confirmed for our business. Money you earned is never lost: choose a FOP account, Wise, Payoneer or a bank. If our payment partner confirms USDC payouts to partners, we will offer them.'],
  ],
  rules: '18+ only. Honest promotion only.',
  rulesLink: 'Read the full partner rules',
  finalH: 'Ready to start?',
  finalP: 'Create your free account and get your first link in a minute.',
  create: 'Create account →',
};

const ua: Text = {
  meta: {
    title: 'Партнерка Vaxo — заробляйте, рекомендуючи Vax',
    description: `Рекомендуйте Vax — платформу, яка робить роботу: сайти, застосунки, ШІ, реклама, контент. ${r.agencyOwn}% з послуг, ${r.products}% з шаблонів, навчання безкоштовно.`,
  },
  eyebrow: 'Партнерська програма',
  h1: 'Рекомендуйте Vax і отримуйте 50% першої оплати, а далі 30% щомісяця.',
  sub: 'Діліться посиланням на Vax — ШІ, який сам робить роботу: сайти, CRM, тексти, розрахунки. Ви отримуєте частку кожної оплати клієнта, поки він з нами. Участь безкоштовна.',
  join: 'Стати партнером →',
  login: 'Увійти',
  flow: ['Ваше посилання', 'Клієнт починає безкоштовно', 'Клієнт оплачує', 'Вам виплата'],
  stats: [
    [r.agencyOwn, '%', 'з підписок Vaxo'],
    [r.products, '%', 'з наших шаблонів'],
    [r.agencyRenewal, '+%', 'щомісяця, поки клієнт платить'],
    [r.holdDays, ' днів', 'від оплати до виплати'],
  ],
  aloneH: 'Ви не самі',
  aloneSub: 'Ніколи нічого не продавали онлайн? Нічого страшного. Ваша фраза — одна: «спробуй ШІ-партнера, який діє першим, старт безкоштовний».',
  alone: [
    ['🎓', 'Покрокове навчання', 'Відео, пости, особисті повідомлення, спільноти — що робити, в якому порядку, з прикладами.'],
    ['🤖', 'Складне робить ШІ', 'Готові промпти з вашим посиланням. Один клік — і Vax пише пост чи сценарій за вас, прямо у Vaxo.'],
    ['🦝', 'Продає разом з вами Vax', 'Vax першим говорить із клієнтом: питає мету, показує план і ціну, пояснює чому. Робота — на нашій команді. Ви лише приводите людей.'],
  ],
  promoteH: 'Що рекомендуєте — і скільки заробляєте',
  directions: [
    {
      name: 'Підписки Vaxo',
      rate: `${r.agencyOwn}%`,
      price: 'підписка від $19/міс',
      what: 'Vax сам робить роботу для будь-кого — від особистих справ до компаній: сайти, застосунки, ШІ, реклама, контент.',
      points: [`${r.agencyOwn}% першої оплати — будь-який тариф, місяць чи рік`, `+${r.agencyRenewal}% — кожне продовження і щомісячна оплата, назавжди`, 'Ваш клієнт отримує 12 шаблонів у подарунок'],
      cta: ['Порахувати мій дохід →', 'earn'],
    },
    {
      name: 'Наші шаблони',
      rate: `${r.products}%`,
      price: '$9 – $67',
      what: 'Готові шаблони та посібники для побутових і робочих задач. Дешева і легка перша покупка — ідеально для контенту.',
      points: ['Половина кожного продажу — ваша', 'Набір усіх шаблонів — $67', 'Миттєве завантаження, підтримка від вас не потрібна'],
      cta: ['Подивитися шаблони →', 'shop'],
    },
  ],
  calcH: 'Порахуйте свій дохід',
  calcSub: 'Реальні ціни з нашого сайту. Рухайте повзунки — кожен рядок показує, як саме рахується.',
  calcRows: [
    { id: 'pk', label: 'Нові клієнти на підписці', hint: `${r.agencyOwn}% їхньої першої оплати`, max: 20, step: 1, value: 2 },
    { id: 'pr', label: 'Клієнти, що оплатили рік (Макс, $1 238)', hint: `${r.agencyOwn}% від $${c.project}`, max: 10, step: 1, value: 0 },
    { id: 'tp', label: 'Окремі шаблони ($9–$12)', hint: `${r.products}% від $${c.template}`, max: 200, step: 5, value: 20 },
    { id: 'bd', label: 'Набори шаблонів ($67)', hint: `${r.products}% від $${c.bundle}`, max: 50, step: 1, value: 3 },
    { id: 'sp', label: 'Клієнти, які платять далі (Макс $129)', hint: `${r.agencyRenewal}% від $${c.support} щомісяця`, max: 30, step: 1, value: 2 },
  ],
  calcPkg: ['Pro', 'Max', 'Ultra'],
  calcMonth: 'на місяць',
  calcYear: 'на рік',
  calcNote: `Шаблон рахуємо по $${c.template}, підписку — Макс $${c.support}/міс. Це приклад, а не обіцянка: дохід залежить лише від реальних продажів.`,
  academyH: 'Безкоштовне навчання в кабінеті',
  academySub: 'Короткі практичні уроки. У кожному — безкоштовний спосіб почати і максимальний — для швидшого результату.',
  modules: [
    ['З чого почати', 'Як заробляються гроші і ваші перші 3 дії сьогодні'],
    ['Завод відео', 'Короткі відео з ШІ: сценарії, гачки, монтаж, публікація'],
    ['Пости і профіль', 'Профіль, що продає, підписи і план контенту на тиждень'],
    ['Особисті повідомлення', 'Знайти бізнеси, написати особисто, нагадати — без спаму'],
    ['Спільноти', 'Допомагайте в групах і форумах — і люди прийдуть до вас'],
    ['Коли людина відповіла', 'Що сказати і як допомогти їй почати у Vaxo'],
  ],
  ways: [
    ['Безкоштовний шлях', 'Безкоштовний акаунт Vaxo і ваш телефон. Vax пише тексти й сценарії разом із вами. Цього достатньо, щоб почати й заробити.'],
    ['Максимум', 'Платний тариф Vaxo: Vax пам’ятає ваш офер і стиль, пише контент на тиждень за раз на найсильніших ШІ-моделях. Переходьте, коли побачите результат.'],
  ],
  stepsH: 'Як це працює',
  steps: [
    ['Реєстрація', 'Безкоштовно, за хвилину. Лише 18+.'],
    ['Пройдіть «З чого почати»', 'Короткий чек-лист у кабінеті підкаже, що робити першим.'],
    ['Рекомендуйте чесно', 'Відео, пости, особисті повідомлення — з готовими ШІ-промптами.'],
    ['Виплачує платіжний сервіс', `За реальні продажі, через ${r.holdDays} днів після оплати клієнта.`],
  ],
  teamH: 'Збирайте команду — заробляйте з неї',
  teamP: `Запрошуйте людей своїм посиланням. Вони отримують ті самі умови. Ви заробляєте лише з власних клієнтів.`,
  teamPoints: ['Лише за реальні продажі — ніколи за саме запрошення', 'Ваша команда та її результати — у кабінеті', 'Готові промпти, щоб чесно пояснити програму'],
  soonTag: 'Скоро',
  soonH: 'Розіграші для активних партнерів',
  soonP: 'Регулярні розіграші та челенджі з призами для тих, хто публікує контент і допомагає клієнтам. Приєднуйтесь зараз, щоб брати участь з першого.',
  faqH: 'Питання',
  faq: [
    ['Клієнти теж можуть запрошувати?', 'Так, за особистим посиланням: новачок отримує всі 12 шаблонів безкоштовно. Клієнти за це не отримують ні грошей, ні додаткового обсягу. Партнери отримують гроші. Одна людина зараховується один раз — за першим посиланням.'],
    ['Це щось коштує?', 'Ні. Реєстрація, кабінет, навчання та ШІ-набір — безкоштовні.'],
    ['Я ніколи не працював онлайн. Впораюсь?', 'Так. Чек-лист «З чого почати» і навчання показують кожен крок. Тексти ШІ пише разом з вами.'],
    ['Скільки я зароблю?', 'Залежить лише від реальних продажів. Калькулятор вище показує точний розрахунок. Ми ніколи не обіцяємо дохід.'],
    ['Коли і як виплати?', `Щотижня, за гроші, які пробули в нас ${r.holdDays} днів (захист від повернень). Спосіб обираєте в кабінеті: рахунок ФОП (100%), картка в Україні без ФОП за договором ЦПХ (податки утримуємо ми, надходить ≈63%) або Wise / Payoneer / банк (комісія банку за переказ ≈$15–40 віднімається з виплати).`],
    ['Де можна рекламувати?', 'Будь-де, чесно: соцмережі, відео, блоги, спільноти, ваші клієнти. Без спаму, фейкових відгуків і купленого трафіку.'],
    ['Чи має покупець реєструватися?', 'Лише email — це найлегший старт. Покупця, який прийшов за вашим посиланням і оплатив навіть один шаблон, ми запам’ятовуємо за цим email назавжди.'],
    ['Чи заробляю я, коли ця людина купує знову?', `Так, назавжди. Усе, що вона купить пізніше з тим самим email — шаблони, тариф, проєкт — щоразу приносить вам ${r.agencyRenewal}%. Перша покупка дає ${r.agencyOwn}%.`],
    ['Чи можна виплати в крипті?', 'Поки що ні. Виплати в криптовалюті будуть можливі лише після того, як закон України про віртуальні активи набере чинності й буде підтверджений для нашого бізнесу. Зароблене не зникає: оберіть рахунок ФОП, Wise, Payoneer або банк. Якщо наш платіжний партнер підтвердить виплати партнерам у USDC, ми їх запропонуємо.'],
  ],
  rules: 'Лише 18+. Лише чесна реклама.',
  rulesLink: 'Повні правила партнерів',
  finalH: 'Готові почати?',
  finalP: 'Створіть безкоштовний акаунт і отримайте перше посилання за хвилину.',
  create: 'Створити акаунт →',
};

const ru: Text = {
  meta: {
    title: 'Партнёрка Vaxo — зарабатывайте, рекомендуя Vax',
    description: `Рекомендуйте Vax — платформу, которая делает работу: сайты, приложения, ИИ, реклама, контент. ${r.agencyOwn}% с услуг, ${r.products}% с шаблонов, обучение бесплатно.`,
  },
  eyebrow: 'Партнёрская программа',
  h1: 'Рекомендуйте Vax и получайте 50% первой оплаты, а дальше 30% каждый месяц.',
  sub: 'Делитесь ссылкой на Vax — ИИ, который сам делает работу: сайты, CRM, тексты, расчёты. Вы получаете долю каждой оплаты клиента, пока он с нами. Участие бесплатное.',
  join: 'Стать партнёром →',
  login: 'Войти',
  flow: ['Ваша ссылка', 'Клиент начинает бесплатно', 'Клиент оплачивает', 'Вам выплата'],
  stats: [
    [r.agencyOwn, '%', 'с подписок Vaxo'],
    [r.products, '%', 'с наших шаблонов'],
    [r.agencyRenewal, '+%', 'каждый месяц, пока клиент платит'],
    [r.holdDays, ' дней', 'от оплаты до выплаты'],
  ],
  aloneH: 'Вы не одни',
  aloneSub: 'Никогда ничего не продавали онлайн? Ничего страшного. Ваша фраза — одна: «попробуй ИИ-партнёра, который действует первым, старт бесплатный».',
  alone: [
    ['🎓', 'Пошаговое обучение', 'Видео, посты, личные сообщения, сообщества — что делать, в каком порядке, с примерами.'],
    ['🤖', 'Сложное делает ИИ', 'Готовые промпты с вашей ссылкой внутри. Один клик — и Vax пишет пост или сценарий за вас, прямо в Vaxo.'],
    ['🦝', 'Продаёт вместе с вами Vax', 'Vax сам говорит с клиентом, показывает тарифы и делает работу. Вы только делитесь ссылкой.'],
  ],
  promoteH: 'Что рекомендуете — и сколько зарабатываете',
  directions: [
    {
      name: 'Подписки Vaxo',
      rate: `${r.agencyOwn}%`,
      price: 'подписка от $19/мес',
      what: 'Vax сам делает работу для любого — от личных дел до компаний: сайты, приложения, ИИ, реклама, контент.',
      points: [`${r.agencyOwn}% первой оплаты — любой тариф, месяц или год`, `+${r.agencyRenewal}% — каждое продление и ежемесячная оплата, навсегда`, 'Ваш клиент получает 12 шаблонов в подарок'],
      cta: ['Посчитать мой доход →', 'earn'],
    },
    {
      name: 'Наши шаблоны',
      rate: `${r.products}%`,
      price: '$9 – $67',
      what: 'Готовые шаблоны и руководства для бытовых и рабочих задач. Дешёвая и лёгкая первая покупка — идеально для контента.',
      points: ['Половина каждой продажи — ваша', 'Набор всех шаблонов — $67', 'Мгновенная загрузка, поддержка от вас не нужна'],
      cta: ['Посмотреть шаблоны →', 'shop'],
    },
  ],
  calcH: 'Посчитайте свой доход',
  calcSub: 'Реальные цены с нашего сайта. Двигайте ползунки — каждая строка показывает, как именно считается.',
  calcRows: [
    { id: 'pk', label: 'Новые клиенты на подписке', hint: `${r.agencyOwn}% их первой оплаты`, max: 20, step: 1, value: 2 },
    { id: 'pr', label: 'Клиенты, оплатившие год (Макс, $1 238)', hint: `${r.agencyOwn}% от $${c.project}`, max: 10, step: 1, value: 0 },
    { id: 'tp', label: 'Отдельные шаблоны ($9–$12)', hint: `${r.products}% от $${c.template}`, max: 200, step: 5, value: 20 },
    { id: 'bd', label: 'Наборы шаблонов ($67)', hint: `${r.products}% от $${c.bundle}`, max: 50, step: 1, value: 3 },
    { id: 'sp', label: 'Клиенты, которые платят дальше (Макс $129)', hint: `${r.agencyRenewal}% от $${c.support} каждый месяц`, max: 30, step: 1, value: 2 },
  ],
  calcPkg: ['Pro', 'Max', 'Ultra'],
  calcMonth: 'в месяц',
  calcYear: 'в год',
  calcNote: `Шаблон считаем по $${c.template}, подписку — Макс $${c.support}/мес. Это пример, а не обещание: доход зависит только от реальных продаж.`,
  academyH: 'Бесплатное обучение в кабинете',
  academySub: 'Короткие практичные уроки. В каждом — бесплатный способ начать и максимальный — для более быстрого результата.',
  modules: [
    ['С чего начать', 'Как зарабатываются деньги и ваши первые 3 действия сегодня'],
    ['Завод видео', 'Короткие видео с ИИ: сценарии, хуки, монтаж, публикация'],
    ['Посты и профиль', 'Продающий профиль, подписи и контент-план на неделю'],
    ['Личные сообщения', 'Найти бизнесы, написать лично, напомнить — без спама'],
    ['Сообщества', 'Помогайте в группах и форумах — и люди придут к вам'],
    ['Когда человек ответил', 'Что сказать и как помочь ему начать в Vaxo'],
  ],
  ways: [
    ['Бесплатный путь', 'Бесплатный аккаунт Vaxo и ваш телефон. Vax пишет тексты и сценарии вместе с вами. Этого достаточно, чтобы начать и заработать.'],
    ['Максимум', 'Платный тариф Vaxo: Vax помнит ваш оффер и стиль, пишет контент на неделю за раз на самых сильных ИИ-моделях. Переходите, когда увидите результат.'],
  ],
  stepsH: 'Как это работает',
  steps: [
    ['Регистрация', 'Бесплатно, за минуту. Только 18+.'],
    ['Пройдите «С чего начать»', 'Короткий чек-лист в кабинете подскажет, что делать первым.'],
    ['Рекомендуйте честно', 'Видео, посты, личные сообщения — с готовыми ИИ-промптами.'],
    ['Выплачивает платёжный сервис', `За реальные продажи, через ${r.holdDays} дней после оплаты клиента.`],
  ],
  teamH: 'Собирайте команду — зарабатывайте с неё',
  teamP: `Приглашайте людей своей ссылкой. Они получают те же условия. Вы зарабатываете только со своих клиентов.`,
  teamPoints: ['Только за реальные продажи — никогда за само приглашение', 'Ваша команда и её результаты — в кабинете', 'Готовые промпты, чтобы честно объяснить программу'],
  soonTag: 'Скоро',
  soonH: 'Розыгрыши для активных партнёров',
  soonP: 'Регулярные розыгрыши и челленджи с призами для тех, кто публикует контент и помогает клиентам. Присоединяйтесь сейчас, чтобы участвовать с первого.',
  faqH: 'Вопросы',
  faq: [
    ['Клиенты тоже могут приглашать?', 'Да, по личной ссылке: новичок получает все 12 шаблонов бесплатно. Клиенты за это не получают ни денег, ни дополнительного объёма. Партнёры получают деньги. Один человек засчитывается один раз — по первой ссылке.'],
    ['Это что-то стоит?', 'Нет. Регистрация, кабинет, обучение и ИИ-набор — бесплатные.'],
    ['Я никогда не работал онлайн. Справлюсь?', 'Да. Чек-лист «С чего начать» и обучение показывают каждый шаг. Тексты ИИ пишет вместе с вами.'],
    ['Сколько я заработаю?', 'Зависит только от реальных продаж. Калькулятор выше показывает точный расчёт. Мы никогда не обещаем доход.'],
    ['Когда и как выплаты?', `Каждую неделю, за деньги, которые пробыли у нас ${r.holdDays} дней (защита от возвратов). Способ выбираете в кабинете: счёт ФОП (100%), карта в Украине без ФОП по договору ГПХ (налоги удерживаем мы, приходит ≈63%) или Wise / Payoneer / банк (комиссия банка за перевод ≈$15–40 вычитается из выплаты).`],
    ['Где можно рекламировать?', 'Где угодно, честно: соцсети, видео, блоги, сообщества, ваши клиенты. Без спама, фейковых отзывов и купленного трафика.'],
    ['Должен ли покупатель регистрироваться?', 'Только email — это самый лёгкий старт. Покупателя, который пришёл по вашей ссылке и оплатил хотя бы один шаблон, мы запоминаем по этому email навсегда.'],
    ['Зарабатываю ли я, когда этот человек покупает снова?', `Да, навсегда. Всё, что он купит позже с тем же email — шаблоны, тариф, проект — каждый раз приносит вам ${r.agencyRenewal}%. Первая покупка даёт ${r.agencyOwn}%.`],
    ['Можно ли выплаты в крипте?', 'Пока нет. Выплаты в криптовалюте будут возможны только после того, как закон Украины о виртуальных активах вступит в силу и будет подтверждён для нашего бизнеса. Заработанное не пропадает: выберите счёт ФОП, Wise, Payoneer или банк. Если наш платёжный партнёр подтвердит выплаты партнёрам в USDC, мы их предложим.'],
  ],
  rules: 'Только 18+. Только честная реклама.',
  rulesLink: 'Полные правила партнёров',
  finalH: 'Готовы начать?',
  finalP: 'Создайте бесплатный аккаунт и получите первую ссылку за минуту.',
  create: 'Создать аккаунт →',
};

export const PARTNERS_TEXT: Record<Lang, Text> = { en, ua, ru };
