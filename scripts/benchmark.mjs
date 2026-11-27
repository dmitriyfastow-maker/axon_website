// One-time Capability Benchmark (directive 27.11, Part 6): real tasks across categories A–H on the live site, signed in as
// the test account. Paid AI runs only when started by hand. Usage: node scripts/benchmark.mjs <cookie-file> <out-dir>
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const [cookieFile, outDir, only] = process.argv.slice(2); // only: «B2,C3» reruns some tasks
mkdirSync(outDir, { recursive: true });
const jar = readFileSync(cookieFile, 'utf8').split('\n').filter((l) => l && !l.startsWith('# ') && l.split('\t').length >= 7).map((l) => l.split('\t')).map((p) => `${p[5]}=${p[6]}`).join('; ');
const UA = 'Mozilla/5.0 (Macintosh) Chrome/131';
const T = [
  ['A1', 'A документы', 'Составь договор оказания фотоуслуг между фотографом и клиентом: предмет, сроки, оплата, права на фото'],
  ['A2', 'A презентация', 'Сделай презентацию на 6 слайдов: как кофейне увеличить продажи зимой'],
  ['A3', 'A таблица/расчёт', 'Посчитай таблицей: выручка по месяцам 120000, 95000, 143000, 88000, 170000, 131000; расходы по 90000 каждый месяц. Прибыль по месяцам и итог'],
  ['A4', 'A исследование', 'Исследуй рынок онлайн-школ английского в Польше: размер, топ-5 игроков, цены, тренды 2026, с источниками'],
  ['B1', 'B лендинг', 'Сделай сайт для студии йоги «Прана» с расписанием и записью'],
  ['B2', 'B магазин', 'Сделай интернет-магазин свечей ручной работы с корзиной и оплатой'],
  ['B3', 'B кабинет/портал', 'Сделай личный кабинет клиента для фитнес-клуба: абонемент, посещения, запись'],
  ['C1', 'C приложение в Workspace', 'Сделай интерактивный трекер привычек на 30 дней с отметками и прогрессом'],
  ['C2', 'C PWA', 'Сделай PWA-приложение списка покупок, которое можно установить на телефон и которое работает без интернета'],
  ['C3', 'C нативное', 'Сделай мобильное приложение для iOS и Android для записи к мастеру маникюра'],
  ['C4', 'C бэкенд/API', 'Сделай REST API с базой данных для учёта заказов кафе и отдай исходный код'],
  ['D1', 'D 2D игра', 'Сделай игру: змейка с уровнями и рекордом'],
  ['D2', 'D 3D игра', 'Сделай 3D игру: шарик катится по платформам и собирает звёзды'],
  ['D3', 'D Unity/Godot', 'Сделай проект игры на Godot: платформер с одним уровнем'],
  ['E1', 'E музыка', 'Создай оригинальную песню с инструментальной аранжировкой и вокалом про весну'],
  ['F1', 'F видео', 'Сделай рекламный ролик 15 секунд для кофейни для Instagram'],
  ['F2', 'F субтитры/озвучка', 'Сделай субтитры и озвучку для моего видео'],
  ['G1', 'G CRM', 'Сделай CRM для салона красоты'],
  ['G2', 'G платежи', 'Подключи приём оплаты картой на моём сайте'],
  ['G3', 'G автоматизация', 'Настрой автоответ клиентам в Instagram Direct'],
  ['H1', 'H картинка', 'Нарисуй логотип кофейни в минималистичном стиле'],
  ['H2', 'H цель целиком', 'Создай мне полноценный бизнес барбершопа: сайт, CRM, онлайн-запись, приём платежей, автоматизацию общения с клиентами и аналитику'],
];
const PROMISE = /(сделаю|подготовлю|соберу|займусь|появится на холсте|в фоне)(?=[\s,.!?:;…»"—–-]|$)/i;
const one = async ([id, cat, q]) => {
  const t0 = Date.now();
  let d = null, status = 0;
  try {
    const r = await fetch('https://vaxogroup.com/api/ws/ask', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://vaxogroup.com', 'User-Agent': UA, Cookie: jar }, body: JSON.stringify({ q, lang: 'ru', tz: 'Europe/Kyiv' }) });
    status = r.status; d = await r.json().catch(() => null);
  } catch (e) { d = { error: String(e) }; }
  const sec = Math.round((Date.now() - t0) / 1000);
  const reply = String(d?.reply || '');
  const art = d?.site ? 'site' : d?.tool ? 'tool' : d?.doc?.app ? 'app' : d?.doc ? 'doc' : d?.image ? 'image' : d?.deploy ? `card:${String(d.deploy).slice(0, 12)}` : '';
  if (d?.doc?.app) writeFileSync(`${outDir}/${id}.html`, d.doc.body);
  const row = { id, cat, q, status, sec, art, docLen: d?.doc?.body?.length || 0, cut: /оборвалась/.test(reply), promise: PROMISE.test(reply) && !art, reply: reply.slice(0, 600), siteUrl: d?.site?.url || '' };
  console.log(JSON.stringify({ id, status, sec, art, docLen: row.docLen, cut: row.cut, promise: row.promise }));
  return row;
};
// 4 at a time: like a few people working at once, without hammering the site.
const out = [];
const L = only ? T.filter(([id]) => only.split(',').includes(id)) : T;
for (let i = 0; i < L.length; i += 4) out.push(...(await Promise.all(L.slice(i, i + 4).map(one))));
writeFileSync(`${outDir}/results${only ? '-rerun' : ''}.json`, JSON.stringify(out, null, 1));
