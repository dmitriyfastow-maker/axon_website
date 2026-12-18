// The evidence blocks of the home page: real answers of the live free plan, measured on 18 Dec 2026, and two real client
// projects. Every number here was measured or comes from the answer itself — change it only together with a new measurement.
// Runs (seconds, guest, no sign-up, EN+RU+UA): site 29.0 17.4 20.7 21.8 78.7 30.7 25.4 · calculation 13.3 34.3 17.3 11.4
// · letter 8.7 8.5 12.1 · plan 26.5 75.1 44.5. Shown: the median, rounded; the slowest run is named in the note.
import type { Lang } from '../i18n';

/** Live card payment is not connected yet. Switch to true only when the owner opens payments: the plan dialog, the note
 *  under the prices and the FAQ answer follow. */
export const PAY_LIVE = false;

type Proof = {
  h: string; p: string; you: string; note: string; ask: string;
  site: { q: string; t: string; b: string; alt: string };
  calc: { q: string; t: string; rows: [string, string][]; b: string };
  letter: { q: string; t: string; x: string; b: string };
  plan: { q: string; t: string; rows: [string, string][]; b: string };
  stepsH: string; steps: [string, string][];
  caseH: string; caseP: string; cases: [string, string, string, string][]; caseAll: string;
  payNote: string; payDlg: string; payGo: string; payFaq: string;
  endQ: string;
};

export const PROOF: Record<Lang, Proof> = {
  en: {
    h: 'Four requests. Four finished results.', p: 'Not mock-ups: these are answers Vax gave on the free plan, without sign-up.', you: 'You write', ask: 'Try this one →',
    note: 'Typical time over 17 runs on the live free plan, 18 December 2026. The slowest run took 79 seconds. Your task may take more or less.',
    site: { q: 'Make a website for my coffee shop Morning Bean in Cork with table booking', t: 'about 25 s', b: 'A site with photos, texts and a booking form. Sign in by email and it opens at its own address.', alt: 'The Morning Bean coffee shop site made by Vax' },
    calc: { q: 'I sell 40 loaves a day at $6, ingredients cost $2 each, rent is $1,800. Am I profitable over 26 days?', t: 'about 15 s', rows: [['Profit a month', '$2,360'], ['Loaves a day to break even', '18']], b: 'The answer, plus a calculator where you change the numbers yourself.' },
    letter: { q: 'A letter to my landlord: no heating for 9 days, fix it within 5 days. Polite but firm.', t: 'about 9 s', x: '“I kindly request that you arrange for a qualified engineer to repair the system within the next 5 days.”', b: 'A finished letter: add the landlord’s name and send it.' },
    plan: { q: 'A 14-day launch plan for my watercolour course', t: 'about 45 s', rows: [['Day 1', 'A work-in-progress video'], ['Day 7', 'The waitlist opens'], ['Day 8', 'Launch day'], ['Day 12', 'Answers to doubts']], b: 'Every day has its task and its goal.' },
    stepsH: 'How it goes', steps: [['Write the task', 'In your own words, by text or voice. You can attach a file or a photo.'], ['Take the result', 'A page, a document or a calculator opens next to the chat. Anything to change, you just say.'], ['Put it to work', 'Publish the site, send the letter, keep the plan. The project stays in your workspace, and you continue from there.']],
    caseH: 'Built for real companies', caseP: 'Two large systems our team made for clients.',
    cases: [['TrichoTech', 'Medicine', 'A platform for hair and scalp doctors: AI image analysis, treatment plans and patient records.', 'case-tricho'], ['AiPro Partners', 'Partner network', 'Partner accounts, referral links, analytics, training and a promo store in one platform.', 'case-aipro']], caseAll: 'All examples',
    payNote: 'Card payment is being connected, so nothing is charged now. Choose a plan and leave your email: we will write when it opens. The free plan works meanwhile.',
    payDlg: 'Card payment is being connected. Leave your email and we will write to you when this plan opens. Nothing is charged now; the free plan already works.', payGo: 'Tell me when it opens',
    payFaq: 'Start free, no card needed. Card payment for the bigger plans is being connected: choose a plan, leave your email, and we will write when it opens. Before the first payment you will see the price, the period and the next charge date. If you change your mind within 14 days of the first payment, we refund the price minus the days already used.',
    endQ: 'Start with one task. You will see in a minute whether I am useful.',
  },
  ru: {
    h: 'Четыре просьбы. Четыре готовых результата.', p: 'Это не макеты: так Vax ответил на бесплатном тарифе, без регистрации.', you: 'Вы пишете', ask: 'Попробовать так же →',
    note: 'Обычное время по 17 запускам на живом сайте, бесплатный тариф, 18 декабря 2026. Самый долгий занял 79 секунд. Ваша задача может занять больше или меньше.',
    site: { q: 'Сделай сайт для моей кофейни «Утро» с бронью столиков', t: 'около 25 с', b: 'Сайт с фотографиями, текстами и формой брони. Войдите по почте, и он откроется по своему адресу.', alt: 'Сайт кофейни «Утро», который сделал Vax' },
    calc: { q: 'Продаю 40 буханок в день по $6, продукты на одну — $2, аренда $1800. Я в плюсе за 26 дней?', t: 'около 15 с', rows: [['Прибыль за месяц', '$2360'], ['Буханок в день, чтобы выйти в ноль', '18']], b: 'Ответ и калькулятор, где цифры можно менять самому.' },
    letter: { q: 'Письмо арендодателю: 9 дней нет отопления, починить за 5 дней. Вежливо, но твёрдо.', t: 'около 9 с', x: '«Я прошу организовать ремонт или замену неисправного оборудования в срок до…»', b: 'Готовое письмо: впишите имя арендодателя, дату и отправляйте.' },
    plan: { q: 'План запуска онлайн-курса по акварели на 14 дней', t: 'около 45 с', rows: [['День 1', 'Выбрать одну узкую тему'], ['День 3', 'Бесплатный полезный файл'], ['День 5', 'Видео процесса'], ['День 8', 'Старт продаж']], b: 'На каждый день — задача и что именно сделать.' },
    stepsH: 'Как это происходит', steps: [['Напишите задачу', 'Своими словами, текстом или голосом. Можно приложить файл или фото.'], ['Заберите результат', 'Страница, документ или калькулятор открывается рядом с чатом. Что поправить — просто скажите.'], ['Пустите в дело', 'Опубликуйте сайт, отправьте письмо, идите по плану. Проект остаётся в кабинете, и вы продолжаете с того же места.']],
    caseH: 'Сделано для настоящих компаний', caseP: 'Две большие системы, которые наша команда сделала для клиентов.',
    cases: [['TrichoTech', 'Медицина', 'Платформа для врачей-трихологов: ИИ-анализ снимков, планы лечения и карты пациентов.', 'case-tricho'], ['AiPro Partners', 'Партнёрская сеть', 'Кабинеты партнёров, реферальные ссылки, аналитика, обучение и магазин промо в одной платформе.', 'case-aipro']], caseAll: 'Все примеры',
    payNote: 'Оплату картой сейчас подключаем, поэтому ничего не списывается. Выберите тариф и оставьте почту — напишем, когда откроется. Бесплатный тариф уже работает.',
    payDlg: 'Оплату картой сейчас подключаем. Оставьте почту, и мы напишем, когда этот тариф откроется. Сейчас ничего не списывается, бесплатный тариф уже работает.', payGo: 'Напишите мне, когда откроется',
    payFaq: 'Начать можно бесплатно, карта не нужна. Оплату картой для больших тарифов сейчас подключаем: выберите тариф, оставьте почту, и мы напишем, когда она откроется. Перед первой оплатой вы увидите цену, период и дату следующего списания. Передумали в течение 14 дней после первой оплаты — вернём цену за вычетом прошедших дней.',
    endQ: 'Начните с одной задачи. Через минуту станет понятно, полезен я вам или нет.',
  },
  ua: {
    h: 'Чотири прохання. Чотири готові результати.', p: 'Це не макети: так Vax відповів на безкоштовному тарифі, без реєстрації.', you: 'Ви пишете', ask: 'Спробувати так само →',
    note: 'Звичайний час за 17 запусками на живому сайті, безкоштовний тариф, 18 грудня 2026. Найдовший тривав 79 секунд. Ваше завдання може забрати більше або менше.',
    site: { q: 'Зроби сайт для моєї кавʼярні «Ранок» з бронюванням столиків', t: 'близько 25 с', b: 'Сайт із фотографіями, текстами й формою бронювання. Увійдіть поштою, і він відкриється за своєю адресою.', alt: 'Сайт кавʼярні «Ранок», який зробив Vax' },
    calc: { q: 'Продаю 40 буханок на день по $6, продукти на одну — $2, оренда $1800. Чи я в плюсі за 26 днів?', t: 'близько 15 с', rows: [['Прибуток за місяць', '$2360'], ['Буханок на день, щоб вийти в нуль', '18']], b: 'Відповідь і калькулятор, де цифри можна міняти самому.' },
    letter: { q: 'Лист орендодавцю: 9 днів немає опалення, полагодити за 5 днів. Ввічливо, але твердо.', t: 'близько 9 с', x: '«Будь ласка, підтвердьте отримання цього листа та повідомте про запланований час візиту майстра».', b: 'Готовий лист: впишіть імʼя орендодавця, дату й надсилайте.' },
    plan: { q: 'План запуску онлайн-курсу з акварелі на 14 днів', t: 'близько 45 с', rows: [['День 1', 'Визначити тему й для кого курс'], ['День 5', 'Показати процес у відео'], ['День 8', 'Старт продажів'], ['День 10', 'Відповіді на питання']], b: 'На кожен день — завдання й що саме зробити.' },
    stepsH: 'Як це відбувається', steps: [['Напишіть завдання', 'Своїми словами, текстом або голосом. Можна додати файл чи фото.'], ['Заберіть результат', 'Сторінка, документ або калькулятор відкривається поруч із чатом. Що змінити — просто скажіть.'], ['Пустіть у справу', 'Опублікуйте сайт, надішліть лист, рухайтеся за планом. Проєкт лишається в кабінеті, і ви продовжуєте з того ж місця.']],
    caseH: 'Зроблено для справжніх компаній', caseP: 'Дві великі системи, які наша команда зробила для клієнтів.',
    cases: [['TrichoTech', 'Медицина', 'Платформа для лікарів-трихологів: ШІ-аналіз знімків, плани лікування й картки пацієнтів.', 'case-tricho'], ['AiPro Partners', 'Партнерська мережа', 'Кабінети партнерів, реферальні посилання, аналітика, навчання й магазин промо в одній платформі.', 'case-aipro']], caseAll: 'Усі приклади',
    payNote: 'Оплату карткою зараз підключаємо, тому нічого не списується. Оберіть тариф і залиште пошту — напишемо, коли відкриється. Безкоштовний тариф уже працює.',
    payDlg: 'Оплату карткою зараз підключаємо. Залиште пошту, і ми напишемо, коли цей тариф відкриється. Зараз нічого не списується, безкоштовний тариф уже працює.', payGo: 'Напишіть мені, коли відкриється',
    payFaq: 'Почати можна безкоштовно, картка не потрібна. Оплату карткою для більших тарифів зараз підключаємо: оберіть тариф, залиште пошту, і ми напишемо, коли вона відкриється. Перед першою оплатою ви побачите ціну, період і дату наступного списання. Передумали протягом 14 днів після першої оплати — повернемо ціну за вирахуванням днів, що минули.',
    endQ: 'Почніть з одного завдання. За хвилину стане зрозуміло, чи я вам корисний.',
  },
};
