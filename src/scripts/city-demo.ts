// Demo cities for partners (29.11, Eye п.6): a partner shows a client how the account looks when it works —
// a salon, a restaurant, a building company and an online shop. Everything here is invented test data and the page
// says so; nothing is read from or written to anyone's account. /demo/city/?ref=CODE keeps the partner's link.
type L = 'ru' | 'ua' | 'en';
type Biz = { key: string; name: string; chats: [string, number, number, string][]; objs: [string, string, string][]; ach: [boolean, boolean, boolean, boolean]; mem: string; talk: [string, string, string?][] };

const DATA: Record<L, Biz[]> = {
  ru: [
    { key: 'salon', name: 'Салон красоты «Лаванда»', mem: 'Пишем тепло, на «вы». Запись только через сайт. По понедельникам выходной.', ach: [true, true, true, true],
      chats: [['Сайт салона с записью', 42, 3, 'ok'], ['Ответы на отзывы', 18, 6, 'ok'], ['Акция ко Дню матери', 9, 2, 'run']],
      objs: [['site', 'ok', 'Сайт работает'], ['crm', 'warn', 'Заявки: 2 ждут ответа'], ['book', 'ok', 'Запись: 14 впереди'], ['rev', 'ok', 'Отзывы: 37'], ['pay', 'ok', 'Оплаты подключены']],
      talk: [['Сделай сайт салона с онлайн-записью к мастерам', 'Готово: сайт с ценами, мастерами и записью. Клиент выбирает услугу и время — заявка падает в CRM.', 'site'], ['Добавь напоминание клиентам за день до визита', 'Включил: за 24 часа клиент получает напоминание, может перенести или отменить по ссылке.']] },
    { key: 'cafe', name: 'Ресторан «Тёплый двор»', mem: 'Меню меняется по сезонам. Банкеты от 10 человек — только по звонку менеджера.', ach: [true, true, false, true],
      chats: [['Меню и бронь столиков', 35, 4, 'ok'], ['Посты на неделю', 22, 7, 'ok']],
      objs: [['site', 'ok', 'Сайт работает'], ['crm', 'ok', 'Заявки: 58'], ['book', 'ok', 'Бронь: 9 впереди'], ['rev', 'warn', 'Отзывы: 3 ждут одобрения']],
      talk: [['Сделай сайт с меню и бронью столика', 'Готово: меню с фото, бронь на дату и количество гостей, подтверждение гостю.', 'site'], ['Напиши посты на неделю', 'Готово: 7 постов с фото блюд и временем публикации.', 'doc']] },
    { key: 'build', name: 'Стройка «Крепкий дом»', mem: 'Смета только после замера. Гарантия 3 года. Работаем по области.', ach: [true, true, false, false],
      chats: [['Сайт и калькулятор ремонта', 28, 2, 'ok'], ['Смета для клиента', 12, 1, 'warn']],
      objs: [['site', 'ok', 'Сайт работает'], ['crm', 'warn', 'Заявки: 1 ждёт ответа'], ['partner', 'ok', 'Партнёры: 4']],
      talk: [['Нужен сайт и калькулятор стоимости ремонта', 'Готово: сайт с работами и калькулятор — клиент вводит площадь и тип ремонта, видит примерную цену и оставляет заявку на замер.', 'tool']] },
    { key: 'shop', name: 'Магазин «Зелёная полка»', mem: 'Доставка по стране 1–3 дня. Возврат 14 дней. Скидки только по промокоду.', ach: [true, false, false, false],
      chats: [['Каталог и корзина', 16, 1, 'ok'], ['Описания товаров', 7, 0, 'idle']],
      objs: [['site', 'ok', 'Сайт работает'], ['crm', 'idle', 'Заявки: 0']],
      talk: [['Сделай магазин комнатных растений', 'Готово: каталог, корзина, оформление заказа. Следующий шаг — подключить оплату и показать магазин людям.', 'site']] },
  ],
  ua: [
    { key: 'salon', name: 'Салон краси «Лаванда»', mem: 'Пишемо тепло, на «ви». Запис лише через сайт. У понеділок вихідний.', ach: [true, true, true, true],
      chats: [['Сайт салону із записом', 42, 3, 'ok'], ['Відповіді на відгуки', 18, 6, 'ok'], ['Акція до Дня матері', 9, 2, 'run']],
      objs: [['site', 'ok', 'Сайт працює'], ['crm', 'warn', 'Заявки: 2 чекають відповіді'], ['book', 'ok', 'Запис: 14 попереду'], ['rev', 'ok', 'Відгуки: 37'], ['pay', 'ok', 'Оплати підключені']],
      talk: [['Зроби сайт салону з онлайн-записом до майстрів', 'Готово: сайт із цінами, майстрами й записом. Клієнт обирає послугу й час — заявка падає в CRM.', 'site'], ['Додай нагадування клієнтам за день до візиту', 'Увімкнув: за 24 години клієнт отримує нагадування, може перенести чи скасувати за посиланням.']] },
    { key: 'cafe', name: 'Ресторан «Теплий двір»', mem: 'Меню змінюється за сезонами. Банкети від 10 осіб — лише через дзвінок менеджера.', ach: [true, true, false, true],
      chats: [['Меню й бронювання столиків', 35, 4, 'ok'], ['Пости на тиждень', 22, 7, 'ok']],
      objs: [['site', 'ok', 'Сайт працює'], ['crm', 'ok', 'Заявки: 58'], ['book', 'ok', 'Бронь: 9 попереду'], ['rev', 'warn', 'Відгуки: 3 чекають схвалення']],
      talk: [['Зроби сайт із меню й бронюванням столика', 'Готово: меню з фото, бронь на дату й кількість гостей, підтвердження гостю.', 'site'], ['Напиши пости на тиждень', 'Готово: 7 постів із фото страв і часом публікації.', 'doc']] },
    { key: 'build', name: 'Будівництво «Міцний дім»', mem: 'Кошторис лише після заміру. Гарантія 3 роки. Працюємо по області.', ach: [true, true, false, false],
      chats: [['Сайт і калькулятор ремонту', 28, 2, 'ok'], ['Кошторис для клієнта', 12, 1, 'warn']],
      objs: [['site', 'ok', 'Сайт працює'], ['crm', 'warn', 'Заявки: 1 чекає відповіді'], ['partner', 'ok', 'Партнери: 4']],
      talk: [['Потрібен сайт і калькулятор вартості ремонту', 'Готово: сайт із роботами й калькулятор — клієнт вводить площу й тип ремонту, бачить орієнтовну ціну й лишає заявку на замір.', 'tool']] },
    { key: 'shop', name: 'Магазин «Зелена полиця»', mem: 'Доставка по країні 1–3 дні. Повернення 14 днів. Знижки лише за промокодом.', ach: [true, false, false, false],
      chats: [['Каталог і кошик', 16, 1, 'ok'], ['Описи товарів', 7, 0, 'idle']],
      objs: [['site', 'ok', 'Сайт працює'], ['crm', 'idle', 'Заявки: 0']],
      talk: [['Зроби магазин кімнатних рослин', 'Готово: каталог, кошик, оформлення замовлення. Наступний крок — підключити оплату й показати магазин людям.', 'site']] },
  ],
  en: [
    { key: 'salon', name: 'Lavender beauty salon', mem: 'Warm, polite tone. Bookings only through the site. Closed on Mondays.', ach: [true, true, true, true],
      chats: [['Salon site with booking', 42, 3, 'ok'], ['Replies to reviews', 18, 6, 'ok'], ['Mother’s Day offer', 9, 2, 'run']],
      objs: [['site', 'ok', 'Site is live'], ['crm', 'warn', 'Requests: 2 waiting for a reply'], ['book', 'ok', 'Bookings: 14 ahead'], ['rev', 'ok', 'Reviews: 37'], ['pay', 'ok', 'Payments connected']],
      talk: [['Make a salon site with online booking', 'Done: a site with prices, stylists and booking. A client picks a service and a time, and the request lands in the CRM.', 'site'], ['Remind clients a day before the visit', 'On: 24 hours before, the client gets a reminder and can move or cancel by the link.']] },
    { key: 'cafe', name: 'Warm Yard restaurant', mem: 'The menu changes with the seasons. Banquets from 10 guests only by a call with the manager.', ach: [true, true, false, true],
      chats: [['Menu and table booking', 35, 4, 'ok'], ['Posts for the week', 22, 7, 'ok']],
      objs: [['site', 'ok', 'Site is live'], ['crm', 'ok', 'Requests: 58'], ['book', 'ok', 'Bookings: 9 ahead'], ['rev', 'warn', 'Reviews: 3 waiting for approval']],
      talk: [['Make a site with the menu and table booking', 'Done: a menu with photos, booking for a date and party size, a confirmation for the guest.', 'site'], ['Write posts for the week', 'Done: 7 posts with dish photos and posting times.', 'doc']] },
    { key: 'build', name: 'Solid Home builders', mem: 'An estimate only after measuring. 3-year warranty. We work across the region.', ach: [true, true, false, false],
      chats: [['Site and renovation calculator', 28, 2, 'ok'], ['An estimate for a client', 12, 1, 'warn']],
      objs: [['site', 'ok', 'Site is live'], ['crm', 'warn', 'Requests: 1 waiting for a reply'], ['partner', 'ok', 'Partners: 4']],
      talk: [['I need a site and a renovation cost calculator', 'Done: a site with past work and a calculator — the client enters the area and the type of work, sees a rough price and books a measuring visit.', 'tool']] },
    { key: 'shop', name: 'Green Shelf shop', mem: 'Delivery across the country in 1–3 days. 14-day returns. Discounts only with a promo code.', ach: [true, false, false, false],
      chats: [['Catalogue and cart', 16, 1, 'ok'], ['Product descriptions', 7, 0, 'idle']],
      objs: [['site', 'ok', 'Site is live'], ['crm', 'idle', 'Requests: 0']],
      talk: [['Make a shop for house plants', 'Done: a catalogue, a cart and checkout. Next step: connect payments and show the shop to people.', 'site']] },
  ],
};

const LINKS: Record<string, [string, string][]> = { salon: [['site', 'crm'], ['crm', 'book'], ['book', 'pay']], cafe: [['site', 'crm'], ['crm', 'book']], build: [['site', 'crm'], ['partner', 'site']], shop: [['site', 'crm']] };
const stamp = (minAgo: number) => new Date(Date.now() - minAgo * 60000).toISOString().slice(0, 19).replace('T', ' ');

/** The data the city expects from /api/ws/eye, built from the demo businesses (only=key shows one business). */
export function demoCity(lang: string, only?: string) {
  const list = (DATA[(lang as L)] || DATA.en).filter((b) => !only || b.key === only);
  const city: any[] = [], projects: any[] = [], biz: any[] = [], chats: Record<number, any> = {}, mem: Record<number, string> = {};
  list.forEach((b, i) => {
    const pid = 9001 + i;
    let results = 0;
    b.chats.forEach(([title, msgs, res, st], j) => {
      const id = pid * 10 + j, kind = b.talk[0]?.[2] || 'site';
      results += res;
      city.push({ id, title, project: pid, msgs, results: res, last: stamp(20 + i * 90 + j * 400), site: kind === 'site' ? Math.min(res, 1) : 0, doc: kind === 'doc' ? res : 0, tool: kind === 'tool' ? Math.min(res, 1) : 0, img: 0, st });
      chats[id] = { msgs: j === 0 ? b.talk.flatMap(([q, a, k], n) => [{ role: 'user', content: q }, { role: 'assistant', content: a, id: id * 100 + n, ...(k ? { [k]: { title: q.slice(0, 60) } } : {}) }]) : [] };
    });
    projects.push({ id: pid, name: b.name, chats: b.chats.length, results, last: stamp(20 + i * 90) });
    biz.push({ project: pid, biz: pid, name: b.name, objs: b.objs.map(([kind, st, label]) => ({ kind, st, label, tab: kind })), links: (LINKS[b.key] || []).filter(([a, c]) => b.objs.some((o) => o[0] === a) && b.objs.some((o) => o[0] === c)).map(([a, c]) => [a, c, 5]), ach: { site: b.ach[0], lead: b.ach[1], paid: b.ach[2], auto: b.ach[3] } });
    mem[pid] = b.mem;
  });
  const links: [number, number][] = list.length > 1 ? [[9001, 9002]] : [];
  return { data: { city, projects, links, biz }, chat: (id: number) => Promise.resolve(chats[id] || { msgs: [] }), memory: (p: number) => Promise.resolve({ text: mem[p] || '' }) };
}

export const DEMO_KEYS = ['salon', 'cafe', 'build', 'shop'];
export function demoNames(lang: string) { return (DATA[(lang as L)] || DATA.en).map((b) => ({ key: b.key, name: b.name })); }
