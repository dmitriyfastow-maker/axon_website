// «Память» v2 (03.12, owner: «красиво, но бесполезно — для галочки»). Designed around the jobs a person does with memory:
//  1. see at a glance what Vax knows (a short summary + how well it knows you),
//  2. fill the gaps that would make Vax more useful — one tap each,
//  3. find, fix or delete any fact and see where it came from and when it changed,
//  4. start a task from any fact («план по этому проекту», «напомни клиенту»),
//  5. see connections they did not notice (Vax's findings, each with a ready action),
//  6. tell Vax something new by text or voice,
//  7. explore everything as a living graph — a mode with focus on one node, not the main screen.
// The four old notes stay below, explained better (rule «улучшать, а не удалять»).
import type { MKind, MNode } from './mind';

type R = Record<string, any>;
type VItem = { t: string; d: string; q: string };
export type MemOpts = {
  lang: string; me?: string;
  load: (rebuild?: boolean) => Promise<{ nodes: MNode[]; chats: Record<string, string>; at?: string | null } | null>;
  save: (b: Record<string, unknown>) => Promise<MNode | null | boolean>;
  say: (text: string) => Promise<MNode[] | null>;
  view?: (rebuild?: boolean) => Promise<{ see: string; strong: VItem[]; blind: VItem[]; next: VItem[]; at: string } | null>;
  task: (q: string, chat: number | null, project: number | null) => void;
  openChat: (id: number) => void;
  notes: HTMLElement; // the old four fields (a <form>)
  mic?: (button: HTMLButtonElement, field: HTMLInputElement) => void;
  graphHost: () => HTMLElement; // where the full-screen graph mounts (inside the dialog, so it sits on top)
};

const ORDER: MKind[] = ['goal', 'project', 'person', 'fact', 'pref', 'limit', 'idea', 'doc'];
const COLOR: Record<string, string> = { goal: '#e0a800', project: '#14a3b8', person: '#e0569a', fact: '#6b78f0', pref: '#1fa874', limit: '#e5683e', doc: '#7aa51f', idea: '#a45ee6' };
const ICON: Record<string, string> = { goal: '🎯', project: '🚀', person: '👤', fact: '📌', pref: '💚', limit: '⛔', doc: '📄', idea: '💡' };

const TX: Record<string, R> = {
  ru: {
    viewH: '👁 Взгляд со стороны', viewSub: 'Что Vax видит по вашим целям, проектам и просьбам — честно, с шагом для каждого вывода.', vStrong: '💪 Сильные стороны', vBlind: '🙈 Слепые зоны', vNext: '🧭 Куда идти дальше', vLoading: 'Смотрю на ваши дела со стороны…', vAgain: '↻ Посмотреть заново', vEmpty: 'Расскажите о целях и делах выше — и Vax покажет, что видит со стороны.', vWhen: 'обновлено {d}', more2: 'Действия', factsH: '📚 Всё, что Vax помнит',
    h: 'Что Vax знает о вас', sub: 'Vax опирается на это в каждом разговоре. Всё можно поправить, у каждого факта виден источник.',
    know: 'Vax знает вас на {p}%', knowHint: 'Чем полнее память, тем точнее планы, тексты и сайты — без лишних вопросов.',
    sayPh: 'Расскажите что-то новое: «Мои клиенты — мамы с детьми, бюджет $200 в месяц»', sayBtn: 'Запомнить', saying: 'Раскладываю по памяти…', said: 'Запомнил: {n}',
    gapsH: 'Чего не хватает, чтобы помогать лучше', gapOther: 'Свой ответ…', gapSave: 'Сохранить',
    gaps: {
      goal: ['Ваша главная цель на ближайшие 3 месяца?', ['Больше клиентов', 'Запустить своё дело', 'Автоматизировать рутину', 'Выйти на новый доход']],
      person: ['Кто ваши клиенты?', ['Местные жители рядом', 'Малый бизнес', 'Молодые семьи', 'Компании']],
      pref: ['Как мне с вами общаться?', ['Коротко и по делу', 'Подробно, с объяснениями', 'Тепло и по-дружески', 'Официально']],
      limit: ['Какой бюджет и время на развитие?', ['Пока без бюджета', 'До $100 в месяц', '$100–500 в месяц', 'Больше $500 в месяц']],
      place: ['Где вы работаете?', ['Онлайн по всему миру', 'Киев', 'Днепр', 'Львов']],
    },
    changesH: 'Недавно изменилось', insH: 'Связи, которые вы могли не заметить', doIt: 'Сделать',
    find: 'Найти в памяти…', all: 'Всё', graph: '🌌 Исследовать связи', graphHint: 'Живая карта: что с чем связано', refresh: '↻ Обновить из разговоров', refreshing: 'Перечитываю ваши разговоры…',
    k: { goal: 'Цели', project: 'Проекты', person: 'Люди', fact: 'Факты', pref: 'Предпочтения', limit: 'Ограничения', doc: 'Документы и сайты', idea: 'Идеи и находки' },
    one: { goal: 'Цель', project: 'Проект', person: 'Человек', fact: 'Факт', pref: 'Предпочтение', limit: 'Ограничение', doc: 'Документ', idea: 'Идея' },
    from: 'из «{c}»', you: 'вы', vax: 'Vax', edit: 'Изменить', del: 'Удалить', delQ: 'Убрать из памяти?', save: 'Сохранить', cancel: 'Отмена', onMap: 'На карте', task: 'Задача',
    more: 'Ещё {n}', less: 'Свернуть', none: 'Ничего не найдено', empty: 'Память пока пустая. Ответьте на пару вопросов выше или расскажите о себе — и Vax начнёт помнить.',
    notesH: '📌 Главное о вас — Vax читает в каждом ответе', notesP: 'Четыре коротких поля: чем вы занимаетесь, цели, текущий проект, ограничения. Самый быстрый способ, чтобы Vax сразу отвечал под вас. Заполняются и сами — поправить можно в любой момент. Здесь же — загрузить файл в память, скачать её или перенести из другого ИИ.',
    newTag: 'новое', loading: 'Собираю, что я о вас знаю…', ownTask: 'Своя задача…',
    q: {
      goal: ['План, как достичь: {l}'], project: ['Что дальше по проекту «{l}» — 3 шага и сделай первый', 'План продвижения для «{l}» на месяц'],
      person: ['Напиши напоминание для: {l}', 'Как лучше работать с: {l}'], fact: ['Как использовать: {l}'], pref: ['Пересмотри мои результаты с учётом: {l}'],
      limit: ['Как добиться цели при ограничении: {l}'], doc: ['Улучши «{l}»'], idea: ['Разверни в план: {l}'],
    },
  },
  ua: {
    viewH: '👁 Погляд збоку', viewSub: 'Що Vax бачить за вашими цілями, проєктами й проханнями — чесно, з кроком для кожного висновку.', vStrong: '💪 Сильні сторони', vBlind: '🙈 Сліпі зони', vNext: '🧭 Куди йти далі', vLoading: 'Дивлюся на ваші справи збоку…', vAgain: '↻ Подивитися знову', vEmpty: 'Розкажіть про цілі й справи вище — і Vax покаже, що бачить збоку.', vWhen: 'оновлено {d}', more2: 'Дії', factsH: '📚 Усе, що Vax пам\'ятає',
    h: 'Що Vax знає про вас', sub: 'Vax спирається на це в кожній розмові. Усе можна виправити, у кожного факту видно джерело.',
    know: 'Vax знає вас на {p}%', knowHint: 'Що повніша памʼять, то точніші плани, тексти й сайти — без зайвих питань.',
    sayPh: 'Розкажіть щось нове: «Мої клієнти — мами з дітьми, бюджет $200 на місяць»', sayBtn: 'Запамʼятати', saying: 'Розкладаю по памʼяті…', said: 'Запамʼятав: {n}',
    gapsH: 'Чого бракує, щоб допомагати краще', gapOther: 'Своя відповідь…', gapSave: 'Зберегти',
    gaps: {
      goal: ['Ваша головна ціль на найближчі 3 місяці?', ['Більше клієнтів', 'Запустити свою справу', 'Автоматизувати рутину', 'Новий дохід']],
      person: ['Хто ваші клієнти?', ['Місцеві мешканці', 'Малий бізнес', 'Молоді родини', 'Компанії']],
      pref: ['Як мені з вами спілкуватися?', ['Коротко й по суті', 'Детально, з поясненнями', 'Тепло й по-дружньому', 'Офіційно']],
      limit: ['Який бюджет і час на розвиток?', ['Поки без бюджету', 'До $100 на місяць', '$100–500 на місяць', 'Понад $500 на місяць']],
      place: ['Де ви працюєте?', ['Онлайн по всьому світу', 'Київ', 'Дніпро', 'Львів']],
    },
    changesH: 'Нещодавно змінилося', insH: 'Звʼязки, яких ви могли не помітити', doIt: 'Зробити',
    find: 'Знайти в памʼяті…', all: 'Усе', graph: '🌌 Дослідити звʼязки', graphHint: 'Жива карта: що з чим повʼязано', refresh: '↻ Оновити з розмов', refreshing: 'Перечитую ваші розмови…',
    k: { goal: 'Цілі', project: 'Проєкти', person: 'Люди', fact: 'Факти', pref: 'Вподобання', limit: 'Обмеження', doc: 'Документи й сайти', idea: 'Ідеї та знахідки' },
    one: { goal: 'Ціль', project: 'Проєкт', person: 'Людина', fact: 'Факт', pref: 'Вподобання', limit: 'Обмеження', doc: 'Документ', idea: 'Ідея' },
    from: 'з «{c}»', you: 'ви', vax: 'Vax', edit: 'Змінити', del: 'Видалити', delQ: 'Прибрати з памʼяті?', save: 'Зберегти', cancel: 'Скасувати', onMap: 'На карті', task: 'Завдання',
    more: 'Ще {n}', less: 'Згорнути', none: 'Нічого не знайдено', empty: 'Памʼять поки порожня. Дайте відповідь на кілька питань вище або розкажіть про себе — і Vax почне памʼятати.',
    notesH: '📌 Головне про вас — Vax читає в кожній відповіді', notesP: 'Чотири короткі поля: чим ви займаєтесь, цілі, поточний проєкт, обмеження. Найшвидший спосіб, щоб Vax одразу відповідав під вас. Заповнюються й самі — виправити можна будь-коли. Тут же — завантажити файл у памʼять, завантажити її собі або перенести з іншого ШІ.',
    newTag: 'нове', loading: 'Збираю, що я про вас знаю…', ownTask: 'Своє завдання…',
    q: {
      goal: ['План, як досягти: {l}'], project: ['Що далі по проєкту «{l}» — 3 кроки і зроби перший', 'План просування для «{l}» на місяць'],
      person: ['Напиши нагадування для: {l}', 'Як краще працювати з: {l}'], fact: ['Як використати: {l}'], pref: ['Переглянь мої результати з урахуванням: {l}'],
      limit: ['Як досягти цілі з обмеженням: {l}'], doc: ['Покращ «{l}»'], idea: ['Розгорни в план: {l}'],
    },
  },
  en: {
    viewH: '👁 An outside view', viewSub: 'What Vax sees in your goals, projects and requests — honestly, with a step for each point.', vStrong: '💪 Strengths', vBlind: '🙈 Blind spots', vNext: '🧭 Where to go next', vLoading: 'Looking at your work from the outside…', vAgain: '↻ Look again', vEmpty: 'Tell Vax about your goals and work above — and it will show what it sees from the outside.', vWhen: 'updated {d}', more2: 'Actions', factsH: '📚 Everything Vax remembers',
    h: 'What Vax knows about you', sub: 'Vax builds on this in every chat. Everything can be fixed, and every fact shows its source.',
    know: 'Vax knows you {p}%', knowHint: 'The fuller the memory, the sharper the plans, texts and sites — with no extra questions.',
    sayPh: 'Tell me something new: “My clients are young parents, budget $200 a month”', sayBtn: 'Remember', saying: 'Putting it into memory…', said: 'Remembered: {n}',
    gapsH: 'What is missing to help you better', gapOther: 'Your own answer…', gapSave: 'Save',
    gaps: {
      goal: ['Your main goal for the next 3 months?', ['More clients', 'Start my own business', 'Automate the routine', 'A new income']],
      person: ['Who are your clients?', ['Local people nearby', 'Small businesses', 'Young families', 'Companies']],
      pref: ['How should I talk to you?', ['Short and to the point', 'In detail, with reasons', 'Warm and friendly', 'Formal']],
      limit: ['Budget and time for growth?', ['No budget yet', 'Up to $100 a month', '$100–500 a month', 'Over $500 a month']],
      place: ['Where do you work?', ['Online, worldwide', 'London', 'New York', 'Berlin']],
    },
    changesH: 'Recently changed', insH: 'Connections you may have missed', doIt: 'Do it',
    find: 'Search your memory…', all: 'All', graph: '🌌 Explore connections', graphHint: 'A living map of what links to what', refresh: '↻ Refresh from chats', refreshing: 'Re-reading your chats…',
    k: { goal: 'Goals', project: 'Projects', person: 'People', fact: 'Facts', pref: 'Preferences', limit: 'Limits', doc: 'Documents and sites', idea: 'Ideas and findings' },
    one: { goal: 'Goal', project: 'Project', person: 'Person', fact: 'Fact', pref: 'Preference', limit: 'Limit', doc: 'Document', idea: 'Idea' },
    from: 'from “{c}”', you: 'you', vax: 'Vax', edit: 'Edit', del: 'Delete', delQ: 'Remove from memory?', save: 'Save', cancel: 'Cancel', onMap: 'On the map', task: 'Task',
    more: '{n} more', less: 'Show less', none: 'Nothing found', empty: 'Memory is empty so far. Answer a couple of questions above or tell Vax about yourself — and it starts remembering.',
    notesH: '📌 The essentials — Vax reads them in every answer', notesP: 'Four short fields: what you do, your goals, your current project, your limits. The fastest way to make every answer fit you. They also fill in by themselves; edit any time. Here you can also add a file to memory, download it or bring memory from another AI.',
    newTag: 'new', loading: 'Gathering what I know about you…', ownTask: 'Your own task…',
    q: {
      goal: ['A plan to reach: {l}'], project: ['What is next for «{l}» — 3 steps, and do the first', 'A one-month promotion plan for «{l}»'],
      person: ['Write a reminder for: {l}', 'How to work best with: {l}'], fact: ['How to use: {l}'], pref: ['Review my results with this in mind: {l}'],
      limit: ['How to reach my goal with this limit: {l}'], doc: ['Improve «{l}»'], idea: ['Turn into a plan: {l}'],
    },
  },
};

const CSS = `
.mem2{display:flex;flex-direction:column;gap:14px}
.mem2 .mhero{position:relative;overflow:hidden;border-radius:20px;padding:20px;color:#eef2ff;background:radial-gradient(120% 140% at 85% 0%,#2a3f9a 0%,#0e1748 45%,#070b26 100%)}
.mem2 .mhero canvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;opacity:.9}
.mem2 .mhero>*:not(canvas){position:relative}
.mem2 .mhero h3{margin:0 0 4px;font-size:22px;line-height:1.2;color:#fff}
.mem2 .mhero p{margin:0;color:#c6d0f5;font-size:14px;max-width:620px}
.mem2 .mkn{display:flex;align-items:center;gap:14px;margin-top:16px;flex-wrap:wrap}
.mem2 .mring{flex:0 0 64px!important;--p:0;width:64px;height:64px;border-radius:50%;background:conic-gradient(#7ef0d0 calc(var(--p)*1%),rgba(255,255,255,.12) 0);display:grid;place-items:center;flex:0 0 auto;transition:--p .8s}
.mem2 .mring b{width:50px;height:50px;border-radius:50%;background:#0b1240;display:grid;place-items:center;font-size:15px;color:#fff}
.mem2 .mkn .mknt{flex:1 1 200px;min-width:0}.mem2 .mkn strong{display:block;font-size:16px;color:#fff}.mem2 .mkn small{color:#aebbe6;font-size:13px}
.mem2 .mstat{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}
.mem2 .mstat button{display:flex;gap:6px;align-items:center;border-radius:99px;padding:6px 11px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.07);color:#eef2ff;font:600 12.5px/1 inherit;cursor:pointer}
.mem2 .mstat i{width:8px;height:8px;border-radius:50%;background:currentColor;box-shadow:0 0 8px currentColor}
.mem2 .msay{display:flex!important;flex-direction:row!important;gap:8px;margin-top:16px}
.mem2 .msay input{flex:1 1 auto;min-width:0;height:44px;border-radius:14px;border:1px solid rgba(255,255,255,.2);background:rgba(4,8,32,.6);color:#fff;padding:0 14px;font:15px/1 inherit;margin:0;width:auto}
.mem2 .msay input::placeholder{color:#93a2d6}
.mem2 .msay button{flex:0 0 auto;height:44px;border-radius:14px;border:0;padding:0 16px;font:700 14px/1 inherit;cursor:pointer;width:auto}
.mem2 .msay .mgo{background:linear-gradient(135deg,#7ef0d0,#7d8cff);color:#071034}
.mem2 .msay .mic{background:rgba(255,255,255,.1);color:#fff;width:44px;padding:0;display:grid;place-items:center}
.mem2 .msay .mic svg{width:18px;height:18px}
.mem2 .mnote{font-size:13px;color:#aef3d9;margin-top:8px;min-height:1px}
.mem2 .mexp{display:flex;gap:10px;align-items:center;margin-top:14px;flex-wrap:wrap}
.mem2 .mexp button{border-radius:12px;padding:10px 14px;border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.08);color:#fff;font:700 14px/1 inherit;cursor:pointer;width:auto}
.mem2 .mexp small{color:#aebbe6}
.mem2 h4{margin:4px 0 0;font-size:15px}
.mem2 .mgaps{display:grid;grid-template-columns:1fr;gap:10px}
.mem2 .mgap{border:1px dashed var(--line2,var(--line));border-radius:16px;padding:14px;background:var(--surf,transparent)}
.mem2 .mgap b{display:block;font-size:15px;margin-bottom:10px}
.mem2 .mgrow{display:flex!important;flex-direction:row!important;flex-wrap:wrap;gap:8px;align-items:center}
.mem2 .mgrow .mchips{flex:0 1 auto}
.mem2 .mgrow form{flex:1 1 240px;margin-top:0!important;max-width:420px}
.mem2 .mchips{display:flex!important;flex-direction:row!important;flex-wrap:wrap;gap:6px}
.mem2 .mchips button{display:inline-flex!important;border-radius:99px;padding:7px 11px;border:1px solid var(--line);background:var(--bg);color:var(--ink);font:13px/1.2 inherit;cursor:pointer;width:auto}
.mem2 .mchips button:hover{border-color:var(--acc)}
.mem2 .mgap form{display:flex!important;flex-direction:row!important;gap:6px;margin-top:8px}
.mem2 .mgap input{flex:1 1 auto;min-width:0;height:36px;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--ink);padding:0 10px;font:14px inherit;margin:0;width:auto}
.mem2 .mgap form button{flex:0 0 auto;width:auto;border-radius:10px;border:0;background:var(--ink);color:var(--bg);padding:0 12px;font:600 13px inherit;cursor:pointer}
.mem2 .mins{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px}
.mem2 .min{border-radius:16px;padding:14px;background:linear-gradient(135deg,rgba(164,94,230,.12),rgba(20,163,184,.1));border:1px solid rgba(164,94,230,.3)}
.mem2 .min b{display:block;margin-bottom:4px}.mem2 .min p{margin:0 0 10px;color:var(--mut);font-size:13.5px}
.mem2 .min button{width:auto;border:0;border-radius:10px;padding:8px 12px;background:#a45ee6;color:#fff;font:700 13px inherit;cursor:pointer}
.mem2 .mchg{display:flex;gap:8px;overflow-x:auto;scrollbar-width:none;padding-bottom:2px}
.mem2 .mchg::-webkit-scrollbar{display:none}
.mem2 .mchg button{flex:0 0 auto;width:auto;max-width:240px;text-align:left;border:1px solid var(--line);background:var(--bg);color:var(--ink);border-radius:12px;padding:8px 10px;font:13px/1.3 inherit;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mem2 .mtools{display:flex;gap:8px;align-items:center;flex-wrap:wrap;position:sticky;top:-16px;z-index:3;background:var(--surf,var(--bg));margin:0 -16px;padding:12px 16px 10px;box-shadow:0 10px 12px -12px rgba(0,0,0,.7)}
.mem2 .mtools input{flex:1 1 200px;min-width:0;height:38px;border-radius:12px;border:1px solid var(--line);background:var(--bg);color:var(--ink);padding:0 12px;font:14px inherit;margin:0;width:auto}
.mem2 .mfil{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;flex:1 1 100%}
.mem2 .mfil::-webkit-scrollbar{display:none}
.mem2 .mfil button{flex:0 0 auto;width:auto;border-radius:99px;padding:6px 11px;border:1px solid var(--line);background:var(--bg);color:var(--ink);font:600 12.5px/1 inherit;cursor:pointer;white-space:nowrap}
.mem2 .mfil button[aria-pressed=true]{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.mem2 .mtools .mref{flex:0 0 auto;width:auto;border-radius:12px;padding:0 12px;height:38px;border:1px solid var(--line);background:var(--bg);color:var(--ink);font:600 13px inherit;cursor:pointer}
.mem2 .mgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px}
.mem2 .mgroup{border:1px solid var(--line);border-radius:18px;padding:12px 12px 6px;background:var(--surf,transparent);min-width:0}
.mem2 .mgroup>.mghd{display:flex;justify-content:flex-start;text-align:left;align-items:center;gap:8px;margin:0 2px 8px;font:700 14px/1.2 inherit}
.mem2 .mgroup>.mghd i{width:10px;height:10px;border-radius:50%}
.mem2 .mgroup>.mghd span{color:var(--mut);font-weight:600}
.mem2 .mfact{border-radius:12px;padding:9px 10px;margin:0 -2px 6px;transition:background .15s}
.mem2 .mfact:hover,.mem2 .mfact:focus-within{background:var(--surf2,rgba(127,127,127,.08))}
.mem2 .mfact .t{display:flex;gap:6px;align-items:baseline;font-size:14.5px;font-weight:600;line-height:1.3;word-break:break-word}
.mem2 .mfact .t em{font-style:normal;font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:#1fa874;border:1px solid currentColor;border-radius:99px;padding:1px 6px;flex:0 0 auto}
.mem2 .mfact .d{font-size:13px;color:var(--mut);margin-top:2px;word-break:break-word}
.mem2 .mfact .d a{color:var(--acc)}
.mem2 .mfact .s{display:flex;gap:4px 10px;flex-wrap:wrap;align-items:center;margin-top:6px;font-size:12px;color:var(--mut)}
.mem2 .mfact .s button{width:auto;border:0;background:none;padding:0;color:var(--mut);font:12px inherit;cursor:pointer;text-decoration:underline;text-underline-offset:2px}
.mem2 .mfact .s button:hover{color:var(--ink)}
.mem2 .mfact .s .mgo{font-size:12px!important;background:none!important;padding:0!important;color:var(--acc);font-weight:700;text-decoration:none}
.mem2 .mfact form{display:flex;flex-direction:column;gap:6px;margin-top:4px}
.mem2 .mfact form input,.mem2 .mfact form textarea{width:100%;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--ink);padding:8px 10px;font:14px/1.35 inherit;margin:0}
.mem2 .mfact form div{display:flex;gap:6px}
.mem2 .mfact form button{width:auto;border-radius:10px;padding:7px 12px;font:600 13px inherit;cursor:pointer;border:1px solid var(--line);background:var(--bg);color:var(--ink)}
.mem2 .mfact form button.mp{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.mem2 .mmore{width:100%;border:0;background:none;color:var(--acc);font:600 13px inherit;padding:6px 0 8px;cursor:pointer}
.mem2 .mtq{display:flex;flex-direction:column;gap:6px;margin-top:8px}
.mem2 .mtq button{width:100%;text-align:left;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--ink);padding:8px 10px;font:13px/1.3 inherit;cursor:pointer}
.mem2 .mtq button:hover{border-color:var(--acc)}
.mem2 .mtq form{display:flex!important;flex-direction:row!important;gap:6px;align-items:stretch}.mem2 .mtq input{flex:1 1 auto;min-width:0;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--ink);padding:8px 10px;font:13px inherit;margin:0;width:auto}
.mem2 .mtq form button{width:auto!important;flex:0 0 auto;padding:0 14px;background:var(--ink);color:var(--bg)}
.mem2 .mempty{color:var(--mut);padding:8px 2px}
.mem2 .mnotes{border:1px solid rgba(232,184,74,.5);border-radius:20px;padding:18px 20px;background:linear-gradient(135deg,rgba(232,184,74,.10),rgba(126,240,208,.05))}
.mem2 .mnotes>summary{cursor:pointer;font-weight:800;font-size:18px;line-height:1.3}
.mem2 .mnotes>p{color:var(--mut);font-size:14px;margin:8px 0 14px;max-width:760px}
.mem2 .mnotes .pf{grid-template-columns:repeat(2,minmax(0,1fr))}
@media (max-width:560px){.mem2 .mnotes .pf,.mem2 .mnotes .memacts{grid-template-columns:1fr!important}}
.mem2 .mnotes .pf>p,.mem2 .mnotes .pf>.memacts,.mem2 .mnotes .pf>button{grid-column:1/-1}
.mem2 .mnotes .pf>p{display:none}
.mem2 .mnotes .memacts{grid-template-columns:repeat(2,minmax(0,1fr));margin-bottom:4px}
.mem2 .mnotes .pf>button{justify-self:start;min-width:180px}
.mem2 .mflash{animation:mflash 1.6s ease}
@keyframes mflash{0%{background:rgba(126,240,208,.35)}100%{background:transparent}}
.memgraph{position:fixed;inset:0;z-index:2147483000}
.mem2 .mview{margin:18px 0 6px;border-radius:20px;padding:20px;background:linear-gradient(180deg,rgba(125,140,255,.08),rgba(126,240,208,.05));border:1px solid rgba(125,140,255,.25)}
.mem2 .mvh h4{margin:0;font-size:19px}.mem2 .mvh small{display:block;opacity:.7;margin-top:4px;font-size:13.5px;line-height:1.45}
.mem2 .mvsee{font-size:16px;line-height:1.55;margin:14px 0 4px;font-weight:500}
.mem2 .mvload{opacity:.7;margin:14px 0 0;font-size:14.5px}
.mem2 .mvcols{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:14px}
.mem2 .mvc{display:grid;gap:10px;align-content:start}.mem2 .mvt{font-size:14px;letter-spacing:.02em}
.mem2 .mvi{background:var(--surf,#fff);border:1px solid var(--line,#e5e7ef);border-radius:14px;padding:12px 13px;display:grid;gap:6px;border-top:3px solid #7d8cff}
.mem2 .mv-strong .mvi{border-top-color:#1fa874}.mem2 .mv-blind .mvi{border-top-color:#e5683e}.mem2 .mv-next .mvi{border-top-color:#7d8cff}
.mem2 .mvi strong{font-size:14.5px;line-height:1.35}.mem2 .mvi p{margin:0;font-size:13.5px;line-height:1.5;opacity:.8}
.mem2 .mvs{display:flex;flex-direction:column;gap:8px;align-items:flex-start;background:rgba(125,140,255,.08);border-radius:10px;padding:7px 8px 7px 10px}
.mem2 .mvs span{font-size:13px;line-height:1.4}
.mem2 .mvdo{flex:none;border:0;border-radius:999px;padding:7px 14px;font:700 13px/1 inherit;cursor:pointer;background:linear-gradient(135deg,#7ef0d0,#7d8cff);color:#071034}
.mem2 .mvf{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:12px}.mem2 .mvf small{opacity:.6}
.mem2 .mvre{border:1px solid var(--line,#e5e7ef);background:none;border-radius:999px;padding:6px 12px;font:600 13px/1 inherit;cursor:pointer;color:inherit}
.mem2 .mfh{margin:22px 0 8px;font-size:17px}
.mem2 .mdots{border:0;background:none;cursor:pointer;font-size:16px;line-height:1;padding:0 6px;color:inherit;opacity:.7}.mem2 .macts{display:inline-flex;gap:10px;flex-wrap:wrap}
@media (max-width:900px){.mem2 .mvcols{grid-template-columns:1fr}}
@media (max-width:640px){.mem2 .mview{padding:16px}.mem2 .mvs{flex-direction:column;align-items:stretch}.mem2 .mvdo{padding:10px}.mem2 .mhero{padding:16px}.mem2 .mhero h3{font-size:19px}.mem2 .mgrid{grid-template-columns:1fr}.mem2 .msay .mgo{padding:0 12px;flex:1 1 auto}.mem2 .msay{flex-wrap:wrap!important}.mem2 .msay input{flex:1 1 100%}}
@media (prefers-reduced-motion:reduce){.mem2 .mflash{animation:none}}
`;

export function mountMemory(host: HTMLElement, o: MemOpts) {
  const t = TX[o.lang] ?? TX.en;
  if (!document.getElementById('mem2-css')) { const st = document.createElement('style'); st.id = 'mem2-css'; st.textContent = CSS; document.head.append(st); }
  const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const btn = (cls: string, text: string, on: () => void) => { const b = h('button', cls, text); b.type = 'button'; b.onclick = on; return b; };
  let nodes: MNode[] = [], chats: Record<string, string> = {};
  let filter: MKind | 'all' = 'all', q = '';
  const openG = new Set<string>(), editing = new Set<number>(), tasking = new Set<number>();
  let flashId = 0;

  const root = h('div', 'mem2');
  /* --- hero: summary, how well Vax knows you, quick input, explore --- */
  const hero = h('section', 'mhero'), sky = h('canvas'); sky.setAttribute('aria-hidden', 'true');
  const ring = h('div', 'mring'), ringB = h('b'); ring.append(ringB);
  const knT = h('strong'), knS = h('small', '', t.knowHint), kn = h('div', 'mkn'), knTxt = h('div', 'mknt'); knTxt.append(knT, knS); kn.append(ring, knTxt);
  const stats = h('div', 'mstat');
  const sayF = h('form', 'msay'), sayI = h('input') as HTMLInputElement; sayI.placeholder = t.sayPh; sayI.setAttribute('aria-label', t.sayPh); sayI.maxLength = 1500;
  const mic = h('button', 'mic'); mic.type = 'button'; mic.setAttribute('aria-label', 'Voice'); mic.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
  const go = h('button', 'mgo', t.sayBtn); go.type = 'submit';
  sayF.append(sayI, mic, go);
  if (o.mic) o.mic(mic, sayI); else mic.hidden = true;
  const note = h('div', 'mnote');
  const exp = h('div', 'mexp'); exp.append(btn('', t.graph, () => openGraph()), h('small', '', t.graphHint));
  const h3 = h('h3', '', t.h);
  hero.append(sky, h3, h('p', '', t.sub), kn, stats, sayF, note, exp);
  /* --- sections --- */
  const gapsBox = h('section'), insBox = h('section'), chgBox = h('section'), viewBox = h('section', 'mview'), factsH = h('h4', 'mfh', t.factsH);
  const tools = h('div', 'mtools'), find = h('input') as HTMLInputElement; find.type = 'search'; find.placeholder = t.find; find.setAttribute('aria-label', t.find);
  const fil = h('div', 'mfil'), refresh = btn('mref', t.refresh, async () => { refresh.disabled = true; refresh.textContent = t.refreshing; await load(true); refresh.disabled = false; refresh.textContent = t.refresh; paintView(true); });
  tools.append(find, refresh, fil);
  const grid = h('div', 'mgrid');
  const notes = h('details', 'mnotes') as HTMLDetailsElement; notes.open = true; notes.append(h('summary', '', t.notesH), h('p', '', t.notesP), o.notes);
  // 04.12 (owner: «проще и понятнее, дать узнать больше о себе»): the outside view comes right after the summary; one
  // question at a time; the lists of findings and «recently changed» are gone (the view and the «new» tags say it).
  // 04.12 (owner: «заметки почти не видно, а они важные»): the pinned essentials sit right after the questions, open.
  root.append(hero, viewBox, gapsBox, notes, factsH, tools, grid);
  host.replaceChildren(root);
  grid.append(h('p', 'mempty', t.loading));

  /* --- a quiet starfield in the hero (the same spark look as the graph) --- */
  (() => {
    const c0 = sky.getContext('2d'); if (!c0) return; const c = c0;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const st = Array.from({ length: 90 }, () => ({ x: Math.random(), y: Math.random(), r: Math.random() * 1.4 + 0.3, p: Math.random() * 6.28, s: 0.5 + Math.random() * 1.5 }));
    let on = true, raf = 0;
    const io = new IntersectionObserver((e) => { on = !!e[0]?.isIntersecting; if (on && !raf) raf = requestAnimationFrame(draw); }); io.observe(hero);
    function draw(now: number) {
      raf = 0; if (!sky.isConnected) { io.disconnect(); return; }
      const W = hero.clientWidth, H = hero.clientHeight, d = Math.min(2, devicePixelRatio || 1);
      if (sky.width !== Math.round(W * d)) { sky.width = Math.round(W * d); sky.height = Math.round(H * d); }
      c.setTransform(d, 0, 0, d, 0, 0); c.clearRect(0, 0, W, H);
      for (const s of st) { const a = reduce ? 0.5 : 0.25 + 0.75 * Math.abs(Math.sin(now / 1000 * s.s + s.p)); c.fillStyle = `rgba(200,225,255,${0.55 * a})`; c.beginPath(); c.arc(s.x * W, s.y * H, s.r, 0, 6.283); c.fill(); }
      if (on && !reduce && !document.hidden) raf = requestAnimationFrame(draw);
    }
    raf = requestAnimationFrame(draw);
  })();

  /* --- the outside view: portrait, strengths, blind spots, where next — each with «Сделать» --- */
  async function paintView(rebuild = false) {
    if (!o.view) { viewBox.remove(); return; }
    const head = h('div', 'mvh'); head.append(h('h4', '', t.viewH), h('small', '', t.viewSub));
    viewBox.replaceChildren(head, h('p', 'mvload', t.vLoading));
    const v = await o.view(rebuild).catch(() => null);
    viewBox.replaceChildren(head);
    if (!v) { viewBox.append(h('p', 'mvload', t.vEmpty)); return; }
    if (v.see) viewBox.append(h('p', 'mvsee', v.see));
    const cols = h('div', 'mvcols');
    for (const [key, title] of [['strong', t.vStrong], ['blind', t.vBlind], ['next', t.vNext]] as const) {
      const list = v[key]; if (!list?.length) continue;
      const col = h('div', 'mvc mv-' + key); col.append(h('b', 'mvt', title));
      for (const it of list) {
        const c = h('div', 'mvi'); c.append(h('strong', '', it.t));
        if (it.d) c.append(h('p', '', it.d));
        const step = h('div', 'mvs'); step.append(h('span', '', '→ ' + it.q), btn('mvdo', t.doIt, () => o.task(it.q, null, null)));
        c.append(step); col.append(c);
      }
      cols.append(col);
    }
    const foot = h('div', 'mvf'); const d = new Date(v.at.replace(' ', 'T') + 'Z');
    foot.append(h('small', '', isNaN(+d) ? '' : t.vWhen.replace('{d}', d.toLocaleDateString(o.lang === 'ua' ? 'uk' : o.lang, { day: 'numeric', month: 'short' }))), btn('mvre', t.vAgain, () => paintView(true)));
    viewBox.append(cols, foot);
  }
  paintView();

  /* --- data --- */
  async function load(rebuild = false) {
    const d = await o.load(rebuild).catch(() => null);
    if (!d) { grid.replaceChildren(h('p', 'mempty', '⚠')); return; }
    nodes = d.nodes || []; chats = d.chats || {};
    paint();
  }
  const isNew = (n: MNode) => Date.now() - Date.parse(n.at.replace(' ', 'T') + 'Z') < 3 * 864e5;
  const when = (n: MNode) => { const d = new Date(n.at.replace(' ', 'T') + 'Z'); return isNaN(+d) ? '' : d.toLocaleDateString(o.lang === 'ua' ? 'uk' : o.lang, { day: 'numeric', month: 'short' }); };
  const has = (re: RegExp) => nodes.some((n) => re.test(`${n.label} ${n.detail}`));
  function gapList(): string[] {
    const g: string[] = [];
    if (!nodes.some((n) => n.kind === 'goal')) g.push('goal');
    if (!nodes.some((n) => n.kind === 'person') && !has(/клиент|client|покупател|аудитор|audience/i)) g.push('person');
    if (!nodes.some((n) => n.kind === 'pref')) g.push('pref');
    if (!nodes.some((n) => n.kind === 'limit') && !has(/бюджет|budget|\$\s?\d|\d\s?(грн|\$|usd)/i)) g.push('limit');
    if (!has(/город|адрес|ул\.|улиц|вул\.|місто|city|address|street|онлайн|online|киев|київ|днепр|дніпро|львов|львів|одес|харьк|харків|london|berlin|lisbon|лиссабон/i)) g.push('place');
    return g;
  }
  function paint() {
    // How well Vax knows you: the five basics + how rich the tree is.
    const gaps = gapList(), basics = 5 - gaps.length;
    const rich = Math.min(1, nodes.filter((n) => n.kind !== 'doc').length / 25);
    const pct = Math.round(basics * 14 + rich * 30);
    ring.style.setProperty('--p', String(pct)); ringB.textContent = pct + '%'; knT.textContent = t.know.replace('{p}', String(pct));
    stats.replaceChildren(...ORDER.filter((k) => nodes.some((n) => n.kind === k)).map((k) => {
      const b = btn('', `${t.k[k]} ${nodes.filter((n) => n.kind === k).length}`, () => { filter = k; paintGrid(); tools.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
      const i = h('i'); i.style.color = COLOR[k]; b.prepend(i); return b;
    }));
    // Gaps: one tap fills each.
    gapsBox.replaceChildren();
    if (gaps.length) {
      const list = h('div', 'mgaps');
      for (const g of gaps.slice(0, 1)) {
        const [qq, opts] = t.gaps[g] as [string, string[]];
        const card = h('div', 'mgap'); card.append(h('b', '', qq));
        const kind: MKind = g === 'place' ? 'fact' : g === 'person' ? 'person' : (g as MKind);
        const label = (v: string) => (g === 'place' ? `${o.lang === 'en' ? 'Location' : o.lang === 'ua' ? 'Місце роботи' : 'Место работы'}: ${v}` : g === 'person' ? `${o.lang === 'en' ? 'Clients' : o.lang === 'ua' ? 'Клієнти' : 'Клиенты'}: ${v}` : v);
        const put = async (v: string) => { card.style.opacity = '.5'; const r = await o.save({ op: 'add', kind, label: label(v).slice(0, 80) }); if (r && typeof r === 'object') { nodes.push(r); flashId = r.id; } paint(); };
        const chips = h('div', 'mchips'); for (const v of opts) chips.append(btn('', v, () => put(v)));
        const f = h('form'), i = h('input') as HTMLInputElement; i.placeholder = t.gapOther; i.setAttribute('aria-label', qq); i.maxLength = 80;
        const sb = h('button', '', t.gapSave); f.append(i, sb); f.onsubmit = (e) => { e.preventDefault(); if (i.value.trim()) put(i.value.trim()); };
        const row = h('div', 'mgrow'); row.append(chips, f); card.append(row); list.append(card);
      }
      gapsBox.append(h('h4', '', t.gapsH + (gaps.length > 1 ? ` · 1/${gaps.length}` : '')), list);
    }
    // Vax's findings: connections with a ready action.
    const ins = nodes.filter((n) => n.ins);
    insBox.replaceChildren();
    if (ins.length && !o.view) {
      const list = h('div', 'mins');
      for (const n of ins) {
        const [d, act] = n.detail.split('\n→ ');
        const c = h('div', 'min'); c.append(h('b', '', '🔗 ' + n.label), h('p', '', d || ''));
        if (act) c.append(btn('', `${t.doIt}: ${act}`.slice(0, 120), () => o.task(act, null, null)));
        list.append(c);
      }
      insBox.append(h('h4', '', t.insH), list);
    }
    // What changed lately (newest first).
    const recent = [...nodes].filter((n) => !n.ins && n.kind !== 'doc').sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 8).filter(isNew);
    chgBox.replaceChildren();
    if (recent.length && !o.view) {
      const row = h('div', 'mchg');
      for (const n of recent) row.append(btn('', `${ICON[n.kind]} ${n.label} · ${when(n)}`, () => { filter = 'all'; q = ''; find.value = ''; flashId = n.id; paintGrid(); }));
      chgBox.append(h('h4', '', t.changesH), row);
    }
    paintGrid();
  }
  function paintGrid() {
    fil.replaceChildren(...(['all', ...ORDER.filter((k) => nodes.some((n) => n.kind === k))] as (MKind | 'all')[]).map((k) => {
      const b = btn('', k === 'all' ? `${t.all} ${nodes.length}` : `${ICON[k]} ${t.k[k]}`, () => { filter = k; paintGrid(); });
      b.setAttribute('aria-pressed', String(filter === k)); return b;
    }));
    const ql = q.toLowerCase();
    const show = nodes.filter((n) => !n.ins && (filter === 'all' || n.kind === filter) && (!ql || `${n.label} ${n.detail}`.toLowerCase().includes(ql)));
    grid.replaceChildren();
    if (!nodes.length) { grid.append(h('p', 'mempty', t.empty)); return; }
    if (!show.length) { grid.append(h('p', 'mempty', t.none)); return; }
    for (const k of ORDER) {
      const list = show.filter((n) => n.kind === k).sort((a, b) => (a.at < b.at ? 1 : -1));
      if (!list.length) continue;
      const g = h('section', 'mgroup'), hd = h('div', 'mghd'), dot = h('i'); dot.style.background = COLOR[k];
      hd.append(dot, `${t.k[k]} `, h('span', '', String(list.length))); g.append(hd);
      const max = openG.has(k) || ql || filter !== 'all' ? 200 : 5;
      for (const n of list.slice(0, max)) g.append(fact(n));
      if (list.length > 5 && !ql && filter === 'all') g.append(btn('mmore', openG.has(k) ? t.less : t.more.replace('{n}', String(list.length - 5)), () => { openG.has(k) ? openG.delete(k) : openG.add(k); paintGrid(); }));
      grid.append(g);
    }
    if (flashId) { const el = grid.querySelector<HTMLElement>(`[data-n="${flashId}"]`); if (el) { el.classList.add('mflash'); el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } flashId = 0; }
  }
  function fact(n: MNode): HTMLElement {
    const box = h('div', 'mfact'); box.dataset.n = String(n.id);
    if (editing.has(n.id)) {
      const f = h('form'), i1 = h('input') as HTMLInputElement, i2 = h('textarea') as HTMLTextAreaElement;
      i1.value = n.label; i1.maxLength = 80; i1.required = true; i1.setAttribute('aria-label', t.edit); i2.value = n.detail; i2.rows = 2; i2.maxLength = 600;
      const row = h('div'), sv = h('button', 'mp', t.save), cn = btn('', t.cancel, () => { editing.delete(n.id); paintGrid(); });
      row.append(sv, cn); f.append(i1, i2, row);
      f.onsubmit = async (e) => { e.preventDefault(); const r = await o.save({ op: 'edit', id: n.id, label: i1.value, detail: i2.value }); if (r && typeof r === 'object') nodes = nodes.map((x) => (x.id === r.id ? r : x)); editing.delete(n.id); flashId = n.id; paint(); };
      box.append(f); setTimeout(() => i1.focus(), 20); return box;
    }
    const tt = h('div', 't', n.label); if (isNew(n)) tt.append(h('em', '', t.newTag));
    box.append(tt);
    if (n.detail) {
      const d = h('div', 'd');
      if (/^https?:\/\//.test(n.detail)) { const a = h('a', '', n.detail.replace(/^https?:\/\//, '')) as HTMLAnchorElement; a.href = n.detail; a.target = '_blank'; a.rel = 'noopener'; d.append(a); } else d.textContent = n.detail;
      box.append(d);
    }
    const s = h('div', 's');
    const src = n.chat && chats[n.chat] ? btn('', t.from.replace('{c}', chats[n.chat].slice(0, 40)), () => o.openChat(n.chat!)) : h('span', '', n.src === 'you' ? t.you : t.vax);
    s.append(src, h('span', '', when(n)));
    s.append(btn('mgo', '▶ ' + t.task, () => { tasking.has(n.id) ? tasking.delete(n.id) : tasking.add(n.id); paintGrid(); }));
    const acts = h('span', 'macts'); acts.hidden = true;
    s.append(btn('mdots', '⋯', () => { acts.hidden = !acts.hidden; }), acts);
    acts.append(btn('', t.edit, () => { editing.add(n.id); paintGrid(); }), btn('', t.onMap, () => openGraph(n.id)), btn('', t.del, async () => { if (!confirm(t.delQ)) return; await o.save({ op: 'del', id: n.id }); nodes = nodes.filter((x) => x.id !== n.id); paint(); }));
    box.append(s);
    if (tasking.has(n.id)) {
      const par = n.parent ? nodes.find((x) => x.id === n.parent) : null;
      const ctx = [n.detail && !/^https?:/.test(n.detail) ? n.detail : '', par ? par.label : ''].filter(Boolean).join('. ');
      const run = (x: string) => o.task(x + (ctx ? `\n(${ctx})` : ''), n.chat, n.project ?? par?.project ?? null);
      const tq = h('div', 'mtq');
      for (const tpl of (t.q[n.kind] as string[]) || []) tq.append(btn('', '→ ' + tpl.replace('{l}', n.label), () => run(tpl.replace('{l}', n.label))));
      const f = h('form'), i = h('input') as HTMLInputElement; i.placeholder = t.ownTask; i.setAttribute('aria-label', t.ownTask);
      const b = h('button', '', '→'); f.append(i, b); f.onsubmit = (e) => { e.preventDefault(); if (i.value.trim()) run(`${i.value.trim()} — ${n.label}`); };
      tq.append(f); box.append(tq);
    }
    return box;
  }

  /* --- interactions --- */
  let ft = 0;
  find.oninput = () => { clearTimeout(ft); ft = window.setTimeout(() => { q = find.value.trim(); paintGrid(); }, 120); };
  sayF.onsubmit = async (e) => {
    e.preventDefault(); const v = sayI.value.trim(); if (!v) return;
    go.disabled = true; note.textContent = t.saying;
    const made = await o.say(v).catch(() => null);
    go.disabled = false;
    if (made && made.length) {
      sayI.value = '';
      for (const m of made) { const i = nodes.findIndex((x) => x.id === m.id); if (i >= 0) nodes[i] = m; else nodes.push(m); }
      note.textContent = t.said.replace('{n}', made.map((m) => m.label).join(' · '));
      flashId = made[0].id; filter = 'all'; paint();
    } else note.textContent = '⚠';
  };
  async function openGraph(focus?: number) {
    const holder = h('div', 'memgraph'); o.graphHost().append(holder);
    const { mountMind } = await import('./mind');
    const stop = mountMind(holder, { lang: o.lang, me: o.me, load: o.load, save: o.save, task: (...a) => { close(); o.task(...a); }, openChat: (id) => { close(); o.openChat(id); }, full: true, focus, data: { nodes, chats }, onClose: () => close() });
    function close() { stop(); holder.remove(); load(); }
  }
  load();
}
