// «Город Vaxo» — the all-seeing eye as a living city (21.11, Dmitry: «like the city of AI agents: a web that pulls in all
// the details, where you can look and give tasks»). Every chat is a building (height = how much was talked, lit floors and
// a beacon = finished results), every project is a district, your HQ stands in the middle (level, characteristics, the view
// from the side). Glowing roads (the web) tie the HQ to each district, memory links between projects are arcs of light, and
// Vax's agents run along them. Click a building — its office opens with the latest talk and a field to give it a task.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

type CChat = { id: number; title: string; project: number | null; msgs: number; results: number; last: string | null; site: number; doc: number; tool: number; img: number; st?: 'ok' | 'warn' | 'err' | 'run' | 'idle' | null; tk?: { id: number; title: string; status: string; note: string | null; goal: string } };
/** VAX Core-1: the building's light is its latest task's state. */
const ST_COLOR: Record<string, number> = { ok: 0x2ecc71, warn: 0xf2a93b, err: 0xe5484d, run: 0x57d3e6, idle: 0x8a8f98 };
type CProj = { id: number; name: string; chats: number; results: number; last: string | null };
export type CityOpts = {
  lang: string;
  data: { city?: CChat[]; projects?: CProj[]; links?: [number, number][]; biz?: { project: number; biz: number; name: string; objs: { kind: string; st: string; label: string; tab: string }[]; links: [string, string, number][]; ach?: { site: boolean; lead: boolean; paid: boolean; auto: boolean } }[] };
  level?: { n: number; name: string; xp?: number };
  sheet: () => Node; // the character sheet (level, six characteristics, the view from the side)
  openChat: (id: number) => void;
  openProject: (id: number, tab?: string) => void;
  task: (q: string, chat: number | null, project: number | null) => void;
  openResult: (chat: number, msgId: number) => void; // a monitor in the office → that result on the canvas
  askHere: (q: string, chat: number) => Promise<{ text: string; kind: string; title: string } | null>; // a task given inside the office
  /** Demo city (29.11, Eye п.6): the chat and the project memory come from here instead of the account API. */
  chatData?: (id: number) => Promise<any>;
  memory?: (project: number) => Promise<{ text?: string } | null>;
  /** Demo city (29.11): an extra block in the district panel, e.g. "leave a request as a client"; closeCity closes the 3D city. */
  districtExtra?: (project: number, closeCity: () => void) => Node | null;
  /** 07.12: talk to Vax right here (Live: voice, camera, screen); the call lives inside the Eye while it is open. */
  live?: (city: { summary: string; show: (q: string) => string }) => void;
};

// 05.12: «1 разговоров» → «1 разговор»: numbers with the right word form (ru/ua: 1 / 2–4 / 5+; en: 1 / many)
const PL: Record<string, Record<string, string>> = {"ru": {"proj": "проект|проекта|проектов", "chats": "разговор|разговора|разговоров", "res": "результат|результата|результатов", "agents": "агент|агента|агентов", "msgs": "сообщение|сообщения|сообщений"}, "ua": {"proj": "проєкт|проєкти|проєктів", "chats": "розмова|розмови|розмов", "res": "результат|результати|результатів", "agents": "агент|агенти|агентів", "msgs": "повідомлення|повідомлення|повідомлень"}, "en": {"proj": "project|projects", "chats": "chat|chats", "res": "result|results", "agents": "agent|agents", "msgs": "message|messages"}};
const nw = (lang: string, k: string, n: number): string => {
  const f = (PL[lang] || PL.en)[k]?.split('|'); if (!f) return `${n} ${k}`;
  if (f.length === 2) return `${n} ${n === 1 ? f[0] : f[1]}`;
  const a = Math.abs(n) % 100, b = a % 10;
  return `${n} ${a > 10 && a < 20 ? f[2] : b === 1 ? f[0] : b >= 2 && b <= 4 ? f[1] : f[2]}`;
};

const TX: Record<string, Record<string, string>> = {
  ru: { view: '🎬 Режим просмотра', viewT: 'Только город и плавный облёт камеры — для роликов и просто полюбоваться', viewX: 'Esc или тап — выйти', gH: 'Как читать город', g1: '🏙 Здание — разговор или задача. Чем выше и ярче, тем больше сделано', g2: '📁 Квартал — проект. В центре — ваш штаб', g3: '🟢 готово · 🟠 ждёт вас · 🔴 не получилось · 🔵 в работе', g4: '👆 Нажмите на здание: увидите, что там, и дадите задачу', needH: 'Сейчас важно', calm: 'Всё спокойно: нет ошибок и задач, которые ждут вас.', newT: '+ Дать новую задачу', ach: 'Достижения квартала', a_site: '🏗 Сайт работает: +этаж', a_lead: '🪧 Первая заявка: вывеска', a_paid: '👑 Первая оплата: золотая крыша', a_auto: '📡 Задача сделана: антенна', a_none: 'Здание растёт за настоящие результаты: сайт, заявка, оплата, сделанная задача.', fAll: 'Все', fAtt: '🟠 Требует внимания', fErr: '🔴 Ошибки', fRun: '🔵 В работе', bOpen: 'Открыть и управлять →', b_ok: '🟢 Работает', b_warn: '🟠 Требует вашего внимания', b_err: '🔴 Ошибка', b_idle: '⚪ Нет активности 30 дней', allOk: '🟢 Всё работает — нечего исправлять', noSite: 'Сайта в проектах пока нет', cmdNew: '/новая задача,/new,/нове завдання', cmdSite: '/открыть сайт,/site,/відкрити сайт', cmdFix: '/исправить,/fix,/виправити', cmdHint: 'Команды: /исправить · /открыть сайт · /новая задача …', musOn: '♪ Музыка', musOff: '♪ Без музыки', office: 'Офис', enter: '🏢 Зайти в офис', back: '← В город', taskO: 'Задача агентам этого офиса…', working: 'Работаю…', idle: 'Жду задачу', agents: 'агентов', openR: 'Открыть', kd_site: 'Сайт', kd_doc: 'Документ', kd_tool: 'Инструмент', kd_image: 'Картинка', results: 'Результаты на мониторах', reply: 'Ответ', now: 'Сейчас в работе', none: 'Пока без результатов — дайте задачу, и агент сядет за стол.', busy: 'Vax занят другой задачей — подождите пару секунд.', officeHint: 'Нажмите на монитор — откроется результат · задача внизу справа', title: 'Город Vaxo', proj: 'проектов', chats: 'разговоров', res: 'результатов', find: 'Найти здание или квартал…', reset: '⌂ Обзор', hint: 'Тяните — повернуть · колесо — ближе · нажмите на здание, квартал или штаб', solo: 'Отдельные разговоры', hq: 'Ваш штаб', open: 'Открыть разговор', openP: 'Открыть проект', taskC: 'Дать задачу этому разговору…', taskP: 'Новая задача в этом проекте…', taskN: 'Первая задача для Vax…', go: 'Отправить', last: 'Последнее в разговоре', msgs: 'сообщений', made: 'Сделано', mk_site: 'сайтов', mk_doc: 'документов', mk_tool: 'инструментов', mk_img: 'картинок', mem: 'Память проекта', noMem: 'Правил пока нет — Vax запомнит их сам или впишите в обзоре проекта.', inP: 'Разговоры квартала', dist: 'Квартал проекта', empty: 'Город пока пустой. Дайте Vax первую задачу — и здесь вырастет первое здание.', ago: 'активность', loading: 'Строю город…', glErr: 'Ваш браузер не показывает 3D. Ниже — то же самое списком.' },
  ua: { view: '🎬 Режим перегляду', viewT: 'Лише місто і плавний обліт камери — для роликів і щоб помилуватися', viewX: 'Esc або тап — вийти', gH: 'Як читати місто', g1: '🏙 Будівля — розмова або задача. Чим вища і яскравіша, тим більше зроблено', g2: '📁 Квартал — проєкт. У центрі — ваш штаб', g3: '🟢 готово · 🟠 чекає на вас · 🔴 не вийшло · 🔵 у роботі', g4: '👆 Натисніть на будівлю: побачите, що там, і дасте задачу', needH: 'Зараз важливо', calm: 'Усе спокійно: немає помилок і задач, що чекають на вас.', newT: '+ Дати нову задачу', ach: 'Досягнення кварталу', a_site: '🏗 Сайт працює: +поверх', a_lead: '🪧 Перша заявка: вивіска', a_paid: '👑 Перша оплата: золотий дах', a_auto: '📡 Завдання виконано: антена', a_none: 'Будівля росте за справжні результати: сайт, заявка, оплата, виконане завдання.', fAll: 'Усі', fAtt: '🟠 Потребує уваги', fErr: '🔴 Помилки', fRun: '🔵 У роботі', bOpen: 'Відкрити й керувати →', b_ok: '🟢 Працює', b_warn: '🟠 Потребує вашої уваги', b_err: '🔴 Помилка', b_idle: '⚪ Немає активності 30 днів', allOk: '🟢 Усе працює — нічого виправляти', noSite: 'Сайту в проєктах поки немає', cmdNew: '/нове завдання,/new,/новая задача', cmdSite: '/відкрити сайт,/site,/открыть сайт', cmdFix: '/виправити,/fix,/исправить', cmdHint: 'Команди: /виправити · /відкрити сайт · /нове завдання …', musOn: '♪ Музика', musOff: '♪ Без музики', office: 'Офіс', enter: '🏢 Зайти в офіс', back: '← До міста', taskO: 'Завдання агентам цього офісу…', working: 'Працюю…', idle: 'Чекаю завдання', agents: 'агентів', openR: 'Відкрити', kd_site: 'Сайт', kd_doc: 'Документ', kd_tool: 'Інструмент', kd_image: 'Картинка', results: 'Результати на моніторах', reply: 'Відповідь', now: 'Зараз у роботі', none: 'Поки без результатів — дайте завдання, і агент сяде за стіл.', busy: 'Vax зайнятий іншим завданням — зачекайте кілька секунд.', officeHint: 'Натисніть на монітор — відкриється результат · завдання внизу праворуч', title: 'Місто Vaxo', proj: 'проєктів', chats: 'розмов', res: 'результатів', find: 'Знайти будівлю чи квартал…', reset: '⌂ Огляд', hint: 'Тягніть — повернути · коліщатко — ближче · натисніть на будівлю, квартал чи штаб', solo: 'Окремі розмови', hq: 'Ваш штаб', open: 'Відкрити розмову', openP: 'Відкрити проєкт', taskC: 'Дати завдання цій розмові…', taskP: 'Нове завдання в цьому проєкті…', taskN: 'Перше завдання для Vax…', go: 'Надіслати', last: 'Останнє в розмові', msgs: 'повідомлень', made: 'Зроблено', mk_site: 'сайтів', mk_doc: 'документів', mk_tool: 'інструментів', mk_img: 'картинок', mem: 'Памʼять проєкту', noMem: 'Правил поки немає — Vax запамʼятає їх сам або впишіть в огляді проєкту.', inP: 'Розмови кварталу', dist: 'Квартал проєкту', empty: 'Місто поки порожнє. Дайте Vax перше завдання — і тут виросте перша будівля.', ago: 'активність', loading: 'Будую місто…', glErr: 'Ваш браузер не показує 3D. Нижче — те саме списком.' },
  en: { view: '🎬 Viewing mode', viewT: 'Just the city and a smooth camera flight — for videos or simply to enjoy', viewX: 'Esc or tap to exit', gH: 'How to read the city', g1: '🏙 A building is a chat or a task. Taller and brighter means more done', g2: '📁 A district is a project. Your HQ is in the middle', g3: '🟢 done · 🟠 waiting for you · 🔴 failed · 🔵 in progress', g4: '👆 Tap a building to see what is inside and give it a task', needH: 'Needs you now', calm: 'All calm: no errors and nothing waiting for you.', newT: '+ Give a new task', ach: 'District achievements', a_site: '🏗 Site is live: +floor', a_lead: '🪧 First request: a sign', a_paid: '👑 First payment: a golden roof', a_auto: '📡 A task done: an antenna', a_none: 'The building grows for real results: a site, a request, a payment, a finished task.', fAll: 'All', fAtt: '🟠 Needs attention', fErr: '🔴 Errors', fRun: '🔵 In progress', bOpen: 'Open and manage →', b_ok: '🟢 Working', b_warn: '🟠 Needs your attention', b_err: '🔴 Error', b_idle: '⚪ No activity for 30 days', allOk: '🟢 Everything works — nothing to fix', noSite: 'No site in your projects yet', cmdNew: '/new,/new task', cmdSite: '/site,/open site', cmdFix: '/fix', cmdHint: 'Commands: /fix · /site · /new …', musOn: '♪ Music', musOff: '♪ No music', office: 'Office', enter: '🏢 Enter the office', back: '← Back to the city', taskO: 'A task for this office’s agents…', working: 'Working…', idle: 'Waiting for a task', agents: 'agents', openR: 'Open', kd_site: 'Site', kd_doc: 'Document', kd_tool: 'Tool', kd_image: 'Image', results: 'Results on the monitors', reply: 'Answer', now: 'In progress', none: 'No results yet — give a task and an agent sits down at a desk.', busy: 'Vax is busy with another task — wait a few seconds.', officeHint: 'Click a monitor to open the result · the task field is on the right', title: 'Vaxo City', proj: 'projects', chats: 'chats', res: 'results', find: 'Find a building or district…', reset: '⌂ Overview', hint: 'Drag to turn · wheel to zoom · click a building, a district or the HQ', solo: 'Separate chats', hq: 'Your HQ', open: 'Open the chat', openP: 'Open the project', taskC: 'Give this chat a task…', taskP: 'A new task in this project…', taskN: 'A first task for Vax…', go: 'Send', last: 'Latest in the chat', msgs: 'messages', made: 'Made', mk_site: 'sites', mk_doc: 'documents', mk_tool: 'tools', mk_img: 'images', mem: 'Project memory', noMem: 'No rules yet — Vax learns them itself, or write them in the project overview.', inP: 'Chats in this district', dist: 'Project district', empty: 'The city is empty so far. Give Vax a first task and the first building grows here.', ago: 'active', loading: 'Building the city…', glErr: 'Your browser cannot show 3D. Below is the same as a list.' },
};

const CSS = `
.vxc{position:fixed;inset:0;width:100vw;height:100vh;max-width:none;max-height:none;margin:0;border:0;padding:0;background:#04060a;color:#eef0f4;font:14px/1.5 Inter,system-ui,sans-serif;overflow:hidden}
.vxc[data-theme="light"]{background:#e8edf4;color:#10141c}
.vxc::backdrop{background:#000}
.vxc canvas.c-gl{position:absolute;inset:0;width:100%;height:100%;display:block;cursor:grab}
.vxc canvas.c-gl:active{cursor:grabbing}
.vxc .c-top{position:absolute;left:12px;right:12px;top:10px;display:flex;gap:10px;align-items:center;z-index:3;pointer-events:none}
.vxc .c-top>*{pointer-events:auto}
.vxc .c-flt{display:flex;gap:4px;padding:4px}.vxc .c-flt button{font:inherit;font-size:12px;border:0;background:transparent;color:inherit;padding:4px 8px;border-radius:8px;cursor:pointer}.vxc .c-flt button[aria-pressed=true]{background:rgba(242,169,59,.3)}
@media (max-width:760px){.vxc .c-flt{display:none}}
.vxc .c-glass{background:rgba(10,14,22,.62);border:1px solid rgba(87,211,230,.22);backdrop-filter:blur(14px);border-radius:16px}
.vxc[data-theme="light"] .c-glass{background:rgba(255,255,255,.78);border-color:rgba(15,120,140,.2)}
.vxc .c-brand{padding:9px 14px;display:flex;gap:12px;align-items:baseline;white-space:nowrap}
.vxc .c-brand b{font:800 17px Sora,Inter,sans-serif}.vxc .c-brand b i{color:#f2a93b;font-style:normal}
.vxc .c-brand small{opacity:.7;font-size:12.5px}
.vxc .c-find{flex:1;max-width:360px;padding:0 6px 0 12px;display:flex;align-items:center}
.vxc .c-find input{flex:1;min-width:0;border:0;background:none;color:inherit;font:500 14px Inter,sans-serif;padding:10px 0;outline:none}
.vxc .c-btn{font:600 13px Inter,sans-serif;color:inherit;padding:9px 14px;cursor:pointer;white-space:nowrap}
.vxc .c-x{margin-left:auto;font-size:22px;line-height:1;padding:8px 13px;cursor:pointer;color:inherit}
.vxc .c-hint{position:absolute;left:50%;bottom:12px;transform:translateX(-50%);padding:7px 14px;font-size:12.5px;opacity:.85;z-index:3;white-space:nowrap;max-width:94vw;overflow:hidden;text-overflow:ellipsis}
.vxc .c-lbl{transition:opacity .25s;position:absolute;left:0;top:0;transform:translate(-50%,-100%);pointer-events:auto;cursor:pointer;z-index:2;padding:6px 12px;border-radius:3px;font:600 14px Georgia,'Times New Roman',serif;letter-spacing:.01em;white-space:nowrap;background:linear-gradient(180deg,rgba(38,30,22,.82),rgba(18,14,10,.82));border:1px solid rgba(255,214,150,.6);outline:1px solid rgba(255,214,150,.18);outline-offset:2px;color:#fff6e4;text-shadow:0 0 10px rgba(255,210,140,.55);box-shadow:0 0 20px rgba(255,190,90,.3)}
.vxc .c-lbl small{display:block;font-weight:500;font-size:11px;opacity:.75}
.vxc .c-lbl.hq{border-color:rgba(255,200,100,.95);font-size:16px;box-shadow:0 0 28px rgba(255,190,90,.5)}
.vxc[data-theme="light"] .c-lbl{color:#fff6e4}
.vxc .c-tip{position:absolute;z-index:4;pointer-events:none;padding:6px 10px;border-radius:10px;font-size:12.5px;max-width:280px;transform:translate(14px,14px)}
.vxc .c-pan{position:absolute;right:12px;top:66px;bottom:52px;width:min(380px,calc(100vw - 24px));z-index:3;display:flex;flex-direction:column;overflow:hidden;animation:cin .45s cubic-bezier(.2,.8,.2,1) both}
@keyframes cin{from{opacity:0;transform:translateX(24px)}}
.vxc .c-pan[hidden]{display:none}
.vxc .c-ph{display:flex;justify-content:space-between;gap:10px;align-items:flex-start;padding:14px 16px 6px}
.vxc .c-ph h3{margin:0;font:700 17px Sora,Inter,sans-serif;line-height:1.3}
.vxc .c-ph small{display:block;opacity:.65;font-size:12px;margin-bottom:3px;text-transform:uppercase;letter-spacing:.08em;font-family:ui-monospace,monospace}
.vxc .c-pb{padding:4px 16px 14px;overflow:auto;display:grid;gap:10px;align-content:start}
.vxc .c-chips{display:flex;flex-wrap:wrap;gap:6px}.vxc .c-chips span{padding:5px 10px;border-radius:999px;font-size:12.5px;background:rgba(87,211,230,.1);border:1px solid rgba(87,211,230,.25)}
.vxc .c-sec{font:600 11px ui-monospace,monospace;letter-spacing:.1em;text-transform:uppercase;opacity:.6;margin-top:4px}
.vxc .c-msg{font-size:13px;line-height:1.45;padding:8px 10px;border-radius:12px;border-left:3px solid #57d3e6;background:rgba(127,127,127,.08);display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}
.vxc .c-msg.u{border-left-color:#f2a93b;opacity:.8}
.vxc .c-row{display:flex;gap:8px;flex-wrap:wrap}
.vxc .c-pri{border:0;border-radius:999px;padding:9px 15px;font:600 13px Inter,sans-serif;background:#f2a93b;color:#1a1205;cursor:pointer}
.vxc .c-sec2{border:1px solid rgba(127,127,127,.35);border-radius:999px;padding:8px 14px;font:600 13px Inter,sans-serif;background:none;color:inherit;cursor:pointer}
.vxc .c-task{display:flex;gap:6px;padding:4px 4px 4px 12px;border-radius:999px;border:1px solid rgba(242,169,59,.5);background:rgba(242,169,59,.06)}
.vxc .c-task input{flex:1;min-width:0;border:0;background:none;color:inherit;font:500 14px Inter,sans-serif;outline:none}
.vxc .c-task button{border:0;border-radius:999px;padding:7px 13px;background:#f2a93b;color:#1a1205;font:600 13px Inter,sans-serif;cursor:pointer}
.vxc .c-list button{display:flex;justify-content:space-between;gap:8px;width:100%;text-align:left;padding:8px 10px;border-radius:12px;border:1px solid rgba(127,127,127,.2);background:none;color:inherit;font:500 13px Inter,sans-serif;cursor:pointer;margin-bottom:6px}
.vxc .c-list button:hover{border-color:#f2a93b}
.vxc .c-list small{opacity:.6;white-space:nowrap}
.vxc .c-empty{position:absolute;left:50%;top:58%;transform:translate(-50%,0);z-index:3;padding:16px;width:min(460px,90vw);display:grid;gap:10px;text-align:center}
.vxc .c-load{position:absolute;inset:0;display:grid;place-items:center;font:600 14px ui-monospace,monospace;letter-spacing:.12em;text-transform:uppercase;color:#57d3e6;z-index:1}
.vxc .c-flt button{white-space:nowrap}.vxc .c-find{min-width:140px}
.vxc .c-view{border:0;border-radius:16px;background:linear-gradient(135deg,#f2a93b,#ff7a59);color:#1a1205;box-shadow:0 6px 24px rgba(242,169,59,.45)}
.vxc .c-view:hover{filter:brightness(1.08)}
.vxc .c-guide{position:absolute;left:12px;bottom:12px;z-index:3;width:min(330px,calc(100vw - 24px));padding:0;overflow:hidden;font-size:12.5px;line-height:1.45}
.vxc .c-gh{display:flex;justify-content:space-between;align-items:center;width:100%;border:0;background:none;color:inherit;font:700 13px Sora,Inter,sans-serif;padding:10px 14px;cursor:pointer}
.vxc .c-gh span{transition:transform .2s}.vxc .c-guide.min .c-gh span{transform:rotate(-90deg)}
.vxc .c-gb{padding:0 14px 12px;display:grid;gap:5px}.vxc .c-gb p{margin:0;opacity:.88}
.vxc .c-guide.min .c-gb{display:none}
.vxc .c-now{display:grid;gap:5px}.vxc .c-now button{display:flex;gap:8px;align-items:center;text-align:left;border:1px solid rgba(127,127,127,.25);border-radius:10px;background:none;color:inherit;font:500 12.5px Inter,sans-serif;padding:6px 9px;cursor:pointer}
.vxc .c-now button:hover{border-color:#f2a93b}.vxc .c-now small{opacity:.75}
.vxc .c-bar{position:absolute;left:0;right:0;height:0;background:#000;z-index:5;transition:height .9s cubic-bezier(.6,0,.2,1);pointer-events:none}.vxc .c-bar1{top:0}.vxc .c-bar2{bottom:0}
.vxc .c-vx{position:absolute;left:50%;bottom:9vh;transform:translateX(-50%);z-index:6;color:#fff;font:600 13px Inter,sans-serif;letter-spacing:.04em;padding:8px 16px;border-radius:999px;background:rgba(0,0,0,.45);opacity:0;transition:opacity .6s;pointer-events:none}
.vxc .c-live{background:linear-gradient(135deg,#57d3e6,#b9f3fb);color:#04222a;font-weight:700;border:0;border-radius:16px}
.vxc .c-lbl.site{border-color:rgba(127,230,245,.85);background:linear-gradient(180deg,rgba(14,40,52,.86),rgba(8,20,28,.86));color:#dffbff;box-shadow:0 0 18px rgba(87,211,230,.35)}.vxc .c-lbl.site small{color:#7fe6f5}
.vxc .c-lbl.lock{border-style:dashed;border-color:rgba(255,214,150,.9);background:linear-gradient(180deg,rgba(60,40,10,.7),rgba(20,14,6,.7));animation:clock 2.4s ease-in-out infinite}
@keyframes clock{50%{box-shadow:0 0 24px rgba(255,200,100,.6)}}
.vxc .c-xp{position:absolute;left:50%;bottom:52px;transform:translateX(-50%);z-index:3;display:flex;align-items:center;gap:10px;padding:8px 16px;color:inherit;font:inherit;font-size:12.5px;cursor:pointer;white-space:nowrap;max-width:94vw;overflow:hidden}
.vxc .c-xp b{color:#ffd28a}.vxc[data-theme="light"] .c-xp b{color:#a8650a}
.vxc .c-xpt{width:130px;height:7px;border-radius:9px;background:rgba(127,127,127,.25);overflow:hidden;flex:none}
.vxc .c-xpt i{display:block;height:100%;border-radius:9px;background:linear-gradient(90deg,#f2a93b,#ffd28a,#7fe6f5);box-shadow:0 0 12px #f2a93b}
.vxc .c-xpl{display:grid;gap:6px}.vxc .c-xpr{display:grid;grid-template-columns:1fr auto;gap:2px 10px;padding:8px 10px;border-radius:12px;background:rgba(127,127,127,.08);opacity:.62}.vxc .c-xpr.on{opacity:1;background:rgba(242,169,59,.16)}.vxc .c-xpr small{grid-column:1;opacity:.75}.vxc .c-xpr span{grid-row:1/3;grid-column:2;align-self:center;font-size:12px}
.vxc .c-unl{position:absolute;left:50%;top:20%;transform:translateX(-50%);z-index:5;padding:18px 30px;text-align:center;display:grid;gap:4px;pointer-events:none;animation:cunl .7s cubic-bezier(.2,1.4,.4,1);transition:opacity .8s}
.vxc .c-unl b{font-size:28px;line-height:1.2}.vxc .c-unl small{letter-spacing:.08em;text-transform:uppercase;opacity:.8}.vxc .c-unl.out{opacity:0}
@keyframes cunl{from{opacity:0;transform:translate(-50%,24px) scale(.8)}}
@media (max-width:760px){.vxc .c-xp{bottom:12px}.vxc .c-xpt{width:70px}}
.vxc.clean .c-top,.vxc.clean .c-hint,.vxc.clean .c-pan,.vxc.clean .c-tip,.vxc.clean .c-guide,.vxc.clean .c-empty,.vxc.clean .c-lbl,.vxc.clean .c-xp{display:none!important}
.vxc.clean{cursor:none}.vxc.clean canvas.c-gl{cursor:none}
.vxc.clean .c-bar{height:0}.vxc.clean.vxhint .c-vx{opacity:1}
/* 08.12 (Dmitry: «сверху все функции не вмещаются при 100%»): the bar wraps instead of running off the screen, long
   labels turn into icons on narrower screens, the search shrinks first. */
.vxc .c-top{flex-wrap:wrap;row-gap:8px}.vxc .c-find{flex:1 1 160px;min-width:120px;max-width:280px}
@media (max-width:1560px){.vxc .c-brand small{display:none}.vxc .c-flt button{padding-left:9px;padding-right:9px}}
@media (max-width:1380px){.vxc .c-live span{display:none}.vxc .c-view{font-size:0;padding:9px 12px}.vxc .c-view::before{content:'🎬';font-size:16px}.vxc .c-mus{font-size:0;padding:9px 12px}.vxc .c-mus::before{content:'♪';font-size:16px}}
@media (max-width:1100px){.vxc .c-flt{order:5;flex-basis:100%;justify-content:flex-start;width:max-content;max-width:100%;overflow-x:auto}}
@media (max-width:760px){.vxc .c-top{gap:6px;left:8px;right:8px}.vxc .c-brand,.vxc .c-reset{display:none}.vxc .c-find{min-width:0;flex:1}.vxc .c-mus{padding:9px 11px;font-size:0}.vxc .c-mus::before{content:'♪';font-size:16px}.vxc .c-x{margin-left:0}.vxc .c-view{padding:9px 10px;font-size:0}.vxc .c-view::before{content:'🎬';font-size:18px}.vxc .c-guide{bottom:auto;top:62px}}
.vxc .c-sheet .eye{max-width:100%}
.vxc .c-sheet .eyegrid{grid-template-columns:1fr!important}.vxc .c-sheet .eyerad{max-width:260px;margin:0 auto}
.vxc .c-sheet button.lnk{background:none;border:0;color:#f2a93b;cursor:pointer;padding:0;font:600 12.5px Inter,sans-serif;text-decoration:underline;justify-self:start}
.vxc .c-sheet button.pri{border:0;border-radius:999px;padding:8px 14px;font:600 13px Inter,sans-serif;background:#f2a93b;color:#1a1205;cursor:pointer}
.vxc .c-sheet .eyering span{background:transparent}
.vxc .c-sheet h4{margin:6px 0 0;font:600 11px ui-monospace,monospace;letter-spacing:.1em;text-transform:uppercase;opacity:.6}
@media (max-width:760px){.vxc .c-brand small,.vxc .c-hint{display:none}.vxc .c-pan{top:auto;bottom:10px;height:58vh;right:10px;left:10px;width:auto}.vxc .c-find{max-width:none}}
`;


// Our own ambient music for the city (21.11, Dmitry: «a melody that fits the atmosphere, can be switched on and off»).
// Made live in the browser (no recordings, nothing borrowed): warm slow chords, a soft echoing arpeggio, a deep bass,
// all through a long reverb. Calm, a little cosmic — like a city at night that works for you.
// 05.12 (Dmitry: «the Eye glitches badly»): creating the AudioContext and the reverb blocked the page for up to 6 s right
// when the city opened (a browser waits for the sound device). Now nothing is made until the music is really needed —
// the first touch inside the city or the music button — so the city opens at once.
type Amb = { setOn: (on: boolean) => void; blip: () => void; stop: () => void };
export function ambient(): Amb {
  let real: Amb | null = null, dead = false;
  return {
    setOn: (v) => { if (dead) return; if (!v) { real?.setOn(false); return; } if (!real) { try { real = makeAmbient(); } catch { return; } } real.setOn(true); },
    blip: () => real?.blip(),
    stop: () => { dead = true; real?.stop(); },
  };
}
function makeAmbient(): Amb {
  const AC = (window as any).AudioContext || (window as any).webkitAudioContext; const ac: AudioContext = new AC(); (window as any).__vxMus = ac;
  const master = ac.createGain(); master.gain.value = 0; master.connect(ac.destination);
  // a long soft reverb made from decaying noise
  const conv = ac.createConvolver(); { const len = Math.round(ac.sampleRate * 2.4), b = ac.createBuffer(2, len, ac.sampleRate); for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < len; i++) { const f = 1 - i / len, f2 = f * f; d[i] = (Math.random() * 2 - 1) * f2 * Math.sqrt(f); } } conv.buffer = b; }
  const wet = ac.createGain(); wet.gain.value = 0.55; conv.connect(wet); wet.connect(master);
  const dry = ac.createGain(); dry.gain.value = 0.5; dry.connect(master);
  const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; lp.Q.value = 0.6; lp.connect(dry); lp.connect(conv);
  const lfo = ac.createOscillator(), lfoG = ac.createGain(); lfo.frequency.value = 0.05; lfoG.gain.value = 380; lfo.connect(lfoG); lfoG.connect(lp.frequency); lfo.start();
  const echo = ac.createDelay(1.5); echo.delayTime.value = 0.42; const fb = ac.createGain(); fb.gain.value = 0.38; echo.connect(fb); fb.connect(echo); echo.connect(conv); echo.connect(dry);
  const hz = (n: number) => 440 * Math.pow(2, (n - 69) / 12);
  // A minor colours: Am9 → Fmaj7 → Cmaj7 → G6(add9)
  const CH = [[57, 60, 64, 67, 71], [53, 57, 60, 64, 69], [48, 55, 59, 64, 67], [55, 59, 62, 64, 69]];
  let on = false, step = 0, timer: number | null = null, arp: number | null = null;
  const pad = (notes: number[], t: number, dur: number) => {
    for (const n of notes) for (const det of [-7, 6]) {
      const o = ac.createOscillator(), g = ac.createGain(); o.type = 'sawtooth'; o.frequency.value = hz(n); o.detune.value = det;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.022, t + 2.5); g.gain.setValueAtTime(0.022, t + dur - 2.5); g.gain.linearRampToValueAtTime(0, t + dur + 1.5);
      o.connect(g); g.connect(lp); o.start(t); o.stop(t + dur + 1.6);
    }
    const b = ac.createOscillator(), bg = ac.createGain(); b.type = 'sine'; b.frequency.value = hz(notes[0] - 12);
    bg.gain.setValueAtTime(0, t); bg.gain.linearRampToValueAtTime(0.09, t + 1.5); bg.gain.linearRampToValueAtTime(0, t + dur + 1); b.connect(bg); bg.connect(dry); b.start(t); b.stop(t + dur + 1.1);
  };
  const pluck = (n: number, t: number, v = 0.05) => { const o = ac.createOscillator(), g = ac.createGain(); o.type = 'triangle'; o.frequency.value = hz(n); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0008, t + 1.4); o.connect(g); g.connect(echo); g.connect(dry); o.start(t); o.stop(t + 1.5); };
  const bar = () => { const t = ac.currentTime + 0.05, ch = CH[step % CH.length]; pad(ch, t, 8); step++; };
  const tick = () => { if (Math.random() < 0.62) { const ch = CH[(step + CH.length - 1) % CH.length]; pluck(ch[Math.floor(Math.random() * ch.length)] + 12 + (Math.random() < 0.25 ? 12 : 0), ac.currentTime + 0.02); } };
  const start = () => { if (timer) return; bar(); timer = window.setInterval(bar, 8000); arp = window.setInterval(tick, 420); };
  const halt = () => { if (timer) clearInterval(timer); if (arp) clearInterval(arp); timer = arp = null; };
  return {
    setOn: (v: boolean) => { on = v; if (v) { ac.resume().catch(() => {}); start(); master.gain.cancelScheduledValues(ac.currentTime); master.gain.linearRampToValueAtTime(0.85, ac.currentTime + 2.5); } else { master.gain.cancelScheduledValues(ac.currentTime); master.gain.linearRampToValueAtTime(0, ac.currentTime + 0.8); setTimeout(() => { if (!on) halt(); }, 900); } },
    blip: () => { if (!on) return; const t = ac.currentTime; const o = ac.createOscillator(), g = ac.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(880, t); o.frequency.exponentialRampToValueAtTime(1320, t + 0.08); g.gain.setValueAtTime(0.06, t); g.gain.exponentialRampToValueAtTime(0.0008, t + 0.35); o.connect(g); g.connect(dry); g.connect(conv); o.start(t); o.stop(t + 0.4); },
    stop: () => { halt(); try { lfo.stop(); } catch { /* */ } ac.close().catch(() => {}); },
  };
}

export function openCity(o: CityOpts): void {
  const t = TX[o.lang] || TX.en;
  if (!document.getElementById('vxc-css')) { const st = document.createElement('style'); st.id = 'vxc-css'; st.textContent = CSS; document.head.append(st); }
  const theme = (document.documentElement.getAttribute('data-theme') || 'light') === 'dark' ? 'dark' : 'light';
  // 04.12 (Dmitry: «jaw-dropping»): the 3D scene is always cinematic — a golden sunset with the light theme, a neon night
  // with the dark one. `dark` styles the scene's materials (lit windows, glow); `dusk` picks the sky.
  const dusk = theme !== 'dark', dark = true;
  const chats = (o.data.city || []).map((c) => ({ ...c, msgs: +c.msgs || 0, results: +c.results || 0, site: +c.site || 0, doc: +c.doc || 0, tool: +c.tool || 0, img: +c.img || 0 }));
  const projects = o.data.projects || [];
  const d = document.createElement('dialog'); d.className = 'vxc'; d.dataset.theme = theme;
  const total = chats.reduce((a, c) => a + c.results, 0);
  d.innerHTML = `<div class="c-load">${t.loading}</div>
    <div class="c-top"><div class="c-brand c-glass"><b>${t.title.replace('Vaxo', 'VAXO<i>.</i>')}</b><small>${nw(o.lang, 'proj', projects.length)} · ${nw(o.lang, 'chats', chats.length)} · ${nw(o.lang, 'res', total)}</small></div>
      <label class="c-find c-glass"><input type="search" placeholder="${t.find}" aria-label="${t.find}" title="${t.cmdHint}"></label>
      <div class="c-flt c-glass" role="group"><button type="button" data-f="all" aria-pressed="true">${t.fAll}</button><button type="button" data-f="att" aria-pressed="false">${t.fAtt}</button><button type="button" data-f="err" aria-pressed="false">${t.fErr}</button><button type="button" data-f="run" aria-pressed="false">${t.fRun}</button></div>
      ${o.live ? `<button type="button" class="c-btn c-live" title="${({ ru: 'Спросите Vax голосом прямо в Оке: «что горит?», «покажи кофейню», «что сделать сегодня?» — он видит город и сам облетит нужное здание', ua: 'Запитайте Vax голосом просто в Оці: «що горить?», «покажи кавʼярню» — він бачить місто і сам облетить потрібну будівлю', en: 'Ask Vax by voice right in the Eye: «what needs attention?», «show me the café» — he sees the city and flies to the right building' } as Record<string, string>)[o.lang] || 'Live'}">🎙 <span>Vax Live</span></button>` : ''}<button type="button" class="c-btn c-view" title="${t.viewT}">${t.view}</button><button type="button" class="c-btn c-glass c-reset">${t.reset}</button><button type="button" class="c-btn c-glass c-mus" aria-pressed="false"></button>
      <button type="button" class="c-x c-glass" aria-label="×">×</button></div>
    <div class="c-hint c-glass">${t.hint}</div>
    <aside class="c-pan c-glass" hidden><div class="c-ph"><div><small class="c-kind"></small><h3 class="c-name"></h3></div><button type="button" class="c-btn c-close" aria-label="×">×</button></div><div class="c-pb"></div></aside>
    <div class="c-tip c-glass" hidden></div>
    <section class="c-guide c-glass"><button type="button" class="c-gh" aria-expanded="true">${t.gH}<span>▾</span></button><div class="c-gb"><p>${t.g1}</p><p>${t.g2}</p><p>${t.g3}</p><p>${t.g4}</p><div class="c-sec">${t.needH}</div><div class="c-now"></div></div></section>
    <div class="c-vx">${t.viewX}</div>`;
  document.body.append(d); d.showModal();
  const $ = <E extends HTMLElement>(s: string) => d.querySelector<E>(s)!;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  let alive = true;
  // music: on by default, the choice is remembered
  const mus = ambient(), musB = $<HTMLButtonElement>('.c-mus');
  let musOn = (() => { try { return localStorage.getItem('vx_city_music') !== '0'; } catch { return true; } })();
  const paintMus = () => { musB.textContent = musOn ? t.musOn : t.musOff; musB.setAttribute('aria-pressed', String(musOn)); musB.style.opacity = musOn ? '1' : '.6'; };
  paintMus(); // the sound itself starts on the first touch inside the city (browsers allow sound only after one anyway)
  musB.onclick = () => { musOn = !musOn; try { localStorage.setItem('vx_city_music', musOn ? '1' : '0'); } catch { /* */ } paintMus(); mus.setOn(musOn); };
  // a browser that waits for a touch before playing sound starts the music on the first click inside the city
  d.addEventListener('pointerdown', () => { if (musOn) mus.setOn(true); }, { once: true });

  // ---------- panel (the office / the district / the HQ)
  const pan = $('.c-pan'), pb = $('.c-pb');
  const taskForm = (ph: string, run: (q: string) => void) => { const f = el('form', 'c-task'); const i = el('input'); i.placeholder = ph; i.maxLength = 2000; const b = el('button', '', t.go); b.type = 'submit'; f.append(i, b); f.onsubmit = (e) => { e.preventDefault(); const q = i.value.trim(); if (!q) { i.focus(); return; } close(); run(q); }; return f; };
  const showPanel = (kind: string, name: string, body: Node[]) => { $('.c-kind').textContent = kind; $('.c-name').textContent = name; pb.replaceChildren(...body); pan.hidden = false; };
  const ago = (s: string | null) => { if (!s) return ''; const m = (Date.now() - new Date(s.replace(' ', 'T') + 'Z').getTime()) / 60000; return m < 60 ? Math.max(1, Math.round(m)) + ' мин' : m < 1440 ? Math.round(m / 60) + ' ч' : Math.round(m / 1440) + ' д'; };
  function chatPanel(c: (typeof chats)[number]) {
    const p = projects.find((x) => x.id === c.project);
    const chips = el('div', 'c-chips'); chips.append(el('span', '', `${c.msgs} ${t.msgs}`));
    for (const k of ['site', 'doc', 'tool', 'img'] as const) if (c[k]) chips.append(el('span', '', `${c[k]} ${t['mk_' + k]}`));
    if (c.last) chips.append(el('span', '', `${t.ago} ${ago(c.last)}`));
    const msgs = el('div', 'c-pb0'); msgs.style.cssText = 'display:grid;gap:6px'; msgs.append(el('small', '', '…'));
    (o.chatData ? o.chatData(c.id) : fetch('/api/ws/chat/' + c.id).then((r) => r.json())).then((j) => { msgs.replaceChildren(...(j?.msgs || []).slice(-4).map((m: any) => el('div', 'c-msg' + (m.role === 'user' ? ' u' : ''), String(m.content || (m.doc?.title ? '📄 ' + m.doc.title : '')).replace(/\[\[[^\]]*\]\]/g, '').replace(/\s+/g, ' ').slice(0, 260)))); }).catch(() => msgs.replaceChildren());
    const row = el('div', 'c-row'); const eb = el('button', 'c-pri', t.enter); eb.type = 'button'; eb.onclick = () => enterOffice(c); const ob = el('button', 'c-sec2', t.open + ' →'); ob.type = 'button'; ob.onclick = () => { close(); o.openChat(c.id); }; row.append(eb, ob);
    // VAX Core-1: the same task card as in the chat — its state and, when it failed or was cut, «Continue».
    const SW: Record<string, Record<string, string>> = { ru: { ok: '🟢 Готово и проверено', warn: '🟠 Ждёт вашего решения', err: '🔴 Не получилось', run: '🔵 В работе', idle: '⚪ Давно без дела', task: 'Последняя задача', again: '↻ Продолжить' }, ua: { ok: '🟢 Готово й перевірено', warn: '🟠 Чекає вашого рішення', err: '🔴 Не вийшло', run: '🔵 У роботі', idle: '⚪ Давно без справ', task: 'Останнє завдання', again: '↻ Продовжити' }, en: { ok: '🟢 Done and checked', warn: '🟠 Waits for your decision', err: '🔴 Did not work', run: '🔵 In progress', idle: '⚪ Idle for a while', task: 'Latest task', again: '↻ Continue' } };
    const sw = SW[o.lang] || SW.en, stRow = el('div', 'c-sec');
    if (c.st) { stRow.append(el('b', '', sw[c.st] || ''), ...(c.tk ? [el('small', '', ` · ${sw.task}: ${c.tk.title}`)] : [])); if (c.st === 'err' && c.tk) { const ab = el('button', 'c-sec2', sw.again); ab.type = 'button'; ab.onclick = () => o.task(c.tk!.goal, c.id, null); stRow.append(ab); } }
    showPanel(p ? '📁 ' + p.name : t.solo, c.title, [chips, ...(c.st ? [stRow] : []), taskForm(t.taskC, (q) => o.task(q, c.id, null)), el('div', 'c-sec', t.last), msgs, row]);
  }
  function projPanel(pid: number | null) {
    const p = projects.find((x) => x.id === pid), list = chats.filter((c) => (pid ? c.project === pid : !c.project || !projects.some((x) => x.id === c.project)));
    const chips = el('div', 'c-chips'); chips.append(el('span', '', nw(o.lang, 'chats', list.length)), el('span', '', nw(o.lang, 'res', list.reduce((a, c) => a + c.results, 0))));
    const lst = el('div', 'c-list');
    for (const c of list.slice(0, 30)) { const b = el('button'); b.type = 'button'; b.append(el('span', '', c.title.slice(0, 60)), el('small', '', c.results ? `✦ ${c.results}` : `${c.msgs}`)); b.onclick = () => { flyTo(buildings.find((x) => x.c.id === c.id)!.mesh.position, 14); chatPanel(c); }; lst.append(b); }
    const body: Node[] = [chips];
    if (p) {
      body.push(taskForm(t.taskP, (q) => o.task(q, null, p.id)));
      const extra = o.districtExtra?.(p.id, close); if (extra) body.push(extra);
      const mem = el('div', 'c-msg'); mem.textContent = '…';
      (o.memory ? o.memory(p.id) : fetch(`/api/ws/project/${p.id}/memory`).then((r) => r.json())).then((j) => { mem.textContent = j?.text ? String(j.text).slice(0, 500) : t.noMem; }).catch(() => { mem.textContent = t.noMem; });
      body.push(el('div', 'c-sec', t.mem), mem);
    }
    const ac = pid ? (o.data.biz || []).find((x) => x.project === pid)?.ach : undefined;
    if (ac) { const got = (['site', 'lead', 'paid', 'auto'] as const).filter((k) => ac[k]); const box = el('div', 'c-chips'); for (const k of got) box.append(el('span', '', t['a_' + k])); body.push(el('div', 'c-sec', t.ach), got.length ? box : el('div', 'c-msg', t.a_none)); }
    body.push(el('div', 'c-sec', t.inP), lst);
    if (p) { const ob = el('button', 'c-sec2', t.openP + ' →'); ob.type = 'button'; ob.onclick = () => { close(); o.openProject(p.id); }; body.push(ob); }
    showPanel(t.dist, p ? p.name : t.solo, body);
  }
  function hqPanel() { const w = el('div', 'c-sheet'); w.append(o.sheet()); showPanel(t.hq, o.level ? `★ ${o.level.n} · ${o.level.name}` : t.hq, [taskForm(t.taskN, (q) => o.task(q, null, null)), w]); }
  $('.c-close').onclick = () => { pan.hidden = true; };

  // ---------- 3D
  let renderer: THREE.WebGLRenderer;
  try { renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }); }
  catch { $('.c-load').textContent = t.glErr; mus.stop(); hqPanel(); $('.c-x').onclick = () => { d.close(); d.remove(); }; return; }
  const weak = Math.min(innerWidth, innerHeight) < 600 || (navigator.hardwareConcurrency || 8) <= 4; // phones: no shadows, lighter post
  renderer.setPixelRatio(Math.min(weak ? 1.6 : 2, devicePixelRatio)); renderer.domElement.className = 'c-gl';
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = dusk ? 0.92 : 1.02;
  if (!weak) { renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; }
  d.prepend(renderer.domElement);
  const scene = new THREE.Scene();
  // sky: a gradient dome with a glowing sun (dusk) or a moon haze (night); the fog takes the horizon colour so the city melts into it
  const SKY = dusk ? { top: 0x0d0b14, mid: 0x2a1f2a, hor: 0xb8743a, glow: 0xffd28a, haze: 0x4a3426 } : { top: 0x040508, mid: 0x0f0d12, hor: 0x3a2a1c, glow: 0xffc46a, haze: 0x1d1712 }; // 04.12: warm night, like the example
  scene.background = new THREE.Color(SKY.top); scene.fog = new THREE.Fog(SKY.haze, 90, 330);
  let skyMesh: THREE.Mesh;
  {
    const sky = skyMesh = new THREE.Mesh(new THREE.SphereGeometry(1800, 48, 24), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { haze: { value: new THREE.Color(SKY.haze) }, top: { value: new THREE.Color(SKY.top) }, mid: { value: new THREE.Color(SKY.mid) }, hor: { value: new THREE.Color(SKY.hor) }, glow: { value: new THREE.Color(SKY.glow) }, sun: { value: new THREE.Vector3(-0.55, 0.12, -0.83).normalize() }, k: { value: dusk ? 1 : 0.45 } },
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 haze; uniform vec3 top; uniform vec3 mid; uniform vec3 hor; uniform vec3 glow; uniform vec3 sun; uniform float k; varying vec3 vP;' +
        'void main(){ float h = vP.y; vec3 c = mix(haze, hor, smoothstep(0.0, 0.05, h)); c = mix(c, mid, smoothstep(0.14, 0.5, h)); c = mix(c, top, smoothstep(0.42, 0.95, h));' +
        ' float s = max(dot(normalize(vP), sun), 0.0); c += glow * (pow(s, 8.0) * 0.3 + pow(s, 300.0) * 0.9) * k; gl_FragColor = vec4(c, 1.0);' +
        '\n#include <colorspace_fragment>\n}',
    }));
    sky.renderOrder = -1; scene.add(sky);
    // reflections come from this same sky: glass towers and the wet ground mirror the sunset (or the night glow)
    const envMat = (sky.material as THREE.ShaderMaterial).clone(); envMat.uniforms.k.value = 0; // no sun disc in reflections: no glare on the ground
    const envScene = new THREE.Scene(); envScene.add(new THREE.Mesh(sky.geometry, envMat));
    const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromScene(envScene, 0.02, 0.1, 1000).texture; scene.environmentIntensity = dusk ? 0.9 : 0.6; pm.dispose();
  }
  const cam = new THREE.PerspectiveCamera(48, 1, 0.5, 2600);
  const ctl = new OrbitControls(cam, renderer.domElement);
  ctl.enableDamping = true; ctl.dampingFactor = 0.08; ctl.maxPolarAngle = Math.PI * 0.46; ctl.minDistance = 8; ctl.maxDistance = 160; ctl.autoRotate = true; ctl.autoRotateSpeed = 0.35;
  scene.add(new THREE.HemisphereLight(0xa9bce8, dusk ? 0x3a2a1e : 0x0a0c12, dusk ? 0.75 : 0.6)); // 04.12: a cool sky light keeps the model city blue
  // a low sun from the horizon glow: long warm shadows across the districts
  const sun = new THREE.DirectionalLight(dusk ? 0xffc890 : 0x9fc7ff, dusk ? 1.15 : 0.45); sun.position.set(-90, 34, -130); scene.add(sun);
  if (!weak) { sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); const sc = sun.shadow.camera; sc.left = sc.bottom = -90; sc.right = sc.top = 90; sc.near = 10; sc.far = 400; sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.04; }
  const rim = new THREE.DirectionalLight(dusk ? 0x7c8cff : 0x57d3e6, dusk ? 0.6 : 0.5); rim.position.set(80, 40, 90); scene.add(rim);
  // ground + grid
  // ground: dark wet asphalt that mirrors the sky and the city lights
  const ground = new THREE.Mesh(new THREE.CircleGeometry(1600, 96), new THREE.MeshStandardMaterial({ color: 0xffffff, map: (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d')!; x.fillStyle = '#d3c7ad'; x.fillRect(0, 0, 128, 128); x.fillStyle = '#e4dac5'; x.fillRect(0, 0, 128, 14); x.fillRect(0, 0, 14, 128); x.fillStyle = 'rgba(120,100,70,.18)'; x.fillRect(0, 14, 128, 1); x.fillRect(14, 0, 1, 128); const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; tx.wrapS = tx.wrapT = THREE.RepeatWrapping; tx.repeat.set(3200 / 13, 3200 / 13); tx.offset.set(0.5, 0.5); tx.anisotropy = 8; return tx; })(), roughness: 0.82, metalness: 0, envMapIntensity: 0.4 }) /* 04.12: the light model board with streets */);
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  const grid = new THREE.GridHelper(300, 100, dusk ? 0xffb38a : 0x14364a, dusk ? 0x6a4a7a : 0x0c1b26); (grid.material as THREE.Material).transparent = true; (grid.material as THREE.Material).opacity = 0; grid.visible = false; grid.position.y = 0.02; scene.add(grid);
  // stars (dark) / dust (light)
  { const g = new THREE.BufferGeometry(), n = 700, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = (Math.random() - 0.5) * 400; a[i * 3 + 1] = 20 + Math.random() * 120; a[i * 3 + 2] = (Math.random() - 0.5) * 400; } g.setAttribute('position', new THREE.BufferAttribute(a, 3)); scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: dark ? 0x9fd8ff : 0x9ab, size: dark ? 0.5 : 0.25, transparent: true, opacity: dark ? 0.8 : 0.35 }))); }

  const AMBER = new THREE.Color(0xf2a93b), CYAN = new THREE.Color(0x57d3e6);
  // window textures: lit floors in amber/cyan; more lit windows where more was done
  const winTex = (lit: number, seed: number) => {
    const c = document.createElement('canvas'); c.width = 32; c.height = 64; const x = c.getContext('2d')!;
    x.fillStyle = '#000'; x.fillRect(0, 0, 32, 64);
    let r = seed * 9301 + 49297; const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
    for (let y = 2; y < 64; y += 6) for (let i = 2; i < 32; i += 7) if (rnd() < lit) { x.fillStyle = rnd() < 0.78 ? '#ffc874' : '#7fe6f5'; x.fillRect(i, y, 4, 3); }
    const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; tx.wrapS = tx.wrapT = THREE.RepeatWrapping; tx.magFilter = THREE.NearestFilter; return tx;
  };
  type B = { c: (typeof chats)[number]; mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; base: number; target?: number };
  const buildings: B[] = [], plates: { pid: number | null; mesh: THREE.Mesh; center: THREE.Vector3; lbl: HTMLElement }[] = [];
  const pickables: THREE.Object3D[] = [], beacons: THREE.Mesh[] = [];
  const bizKiosks: { mesh: THREE.Mesh; st: string; light: THREE.Mesh }[] = [];
  const labels: { el: HTMLElement; pos: THREE.Vector3 }[] = [];
  const mkLabel = (html: string, pos: THREE.Vector3, cls = '', onClick?: () => void) => { const e = el('div', 'c-lbl ' + cls); e.innerHTML = html; d.append(e); labels.push({ el: e, pos }); if (onClick) e.onclick = onClick; return e; };
  const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);

  // HQ: the person in the middle
  const lv = o.level?.n || 1, hqH = 9 + lv * 1.6;
  const hq = new THREE.Group();
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 2.6, hqH, 8), new THREE.MeshStandardMaterial({ color: dark ? 0x1a1206 : 0xfff3df, emissive: AMBER, emissiveIntensity: dark ? 0.32 : 0.18, metalness: 0.4, roughness: 0.3 }));
  tower.position.y = hqH / 2; hq.add(tower);
  const crown = new THREE.Mesh(new THREE.OctahedronGeometry(1.4), new THREE.MeshStandardMaterial({ color: 0xffd28a, emissive: AMBER, emissiveIntensity: 2.2 })); crown.position.y = hqH + 1.8; hq.add(crown);
  const rings: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) { const r = new THREE.Mesh(new THREE.TorusGeometry(3.2 + i * 1.1, 0.07, 8, 64), new THREE.MeshBasicMaterial({ color: i === 1 ? 0xf2a93b : 0x57d3e6, transparent: true, opacity: 0.85 })); r.position.y = hqH * (0.45 + i * 0.2); r.rotation.x = Math.PI / 2; hq.add(r); rings.push(r); }
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 1.4, 60, 16, 1, true), new THREE.MeshBasicMaterial({ color: 0xf2a93b, transparent: true, opacity: dark ? 0.12 : 0.08, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
  beam.position.y = hqH + 30; hq.add(beam);
  const pad = new THREE.Mesh(new THREE.RingGeometry(3.5, 4.2, 48), new THREE.MeshBasicMaterial({ color: 0xf2a93b, side: THREE.DoubleSide, transparent: true, opacity: 0.8 })); pad.rotation.x = -Math.PI / 2; pad.position.y = 0.05; hq.add(pad);
  scene.add(hq); tower.userData = { kind: 'hq' }; crown.userData = { kind: 'hq' }; pickables.push(tower, crown);
  mkLabel(`${t.hq}<small>${o.level ? `★ ${o.level.n} · ${esc(o.level.name)}` : ''}</small>`, new THREE.Vector3(0, hqH + 4.4, 0), 'hq', hqPanel);

  // districts
  const groups: { pid: number | null; name: string; list: typeof chats }[] = projects.map((p) => ({ pid: p.id, name: p.name, list: chats.filter((c) => c.project === p.id) }));
  const solo = chats.filter((c) => !c.project || !projects.some((p) => p.id === c.project));
  if (solo.length) groups.push({ pid: null, name: t.solo, list: solo });
  const N = groups.length, R = N <= 1 ? 22 : 24 + N * 2.4;
  const roads: THREE.Vector3[][] = [];
  groups.forEach((g, gi) => {
    const ang = (gi / Math.max(1, N)) * Math.PI * 2 + 0.4, cx = Math.cos(ang) * R, cz = Math.sin(ang) * R;
    // 07.12 night (Dmitry: «мало понятно, бездушно»): a district is ONE landmark tower of its project — every chat is a
    // floor (the oldest at the bottom), lit by its results — instead of a field of identical boxes. Only past 30 floors
    // the oldest chats stand as small houses around the tower. So 12 projects read as 12 towers you can tell apart.
    const FLOORS = 30, TW = 4.4, GAP = TW + 3;
    const ord = [...g.list].sort((a, b) => a.id - b.id);
    const stacks: (typeof chats)[] = []; for (let i = 0; i < ord.length; i += FLOORS) stacks.push(ord.slice(i, i + FLOORS));
    if (!stacks.length) stacks.push([]);
    const tcols = Math.ceil(Math.sqrt(stacks.length)), trows = Math.ceil(stacks.length / tcols);
    const size = Math.max(tcols, trows) * GAP + 3;
    const plate = new THREE.Mesh(new THREE.BoxGeometry(size, 0.3, size), new THREE.MeshStandardMaterial({ color: 0xefe7d6, emissive: 0xffd9a0, emissiveIntensity: 0.08, roughness: 0.6, metalness: 0.05 }));
    plate.receiveShadow = true;
    plate.position.set(cx, 0.15, cz); plate.rotation.y = -ang; plate.userData = { kind: 'proj', pid: g.pid }; scene.add(plate); pickables.push(plate);
    const edge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(size, 0.32, size)), new THREE.LineBasicMaterial({ color: 0xf2c46a, transparent: true, opacity: 0.9 }));
    edge.position.copy(plate.position); edge.rotation.y = -ang; scene.add(edge);
    const lbl = mkLabel(`${g.pid ? '📁 ' : ''}${esc(g.name.slice(0, 40))}<small>${nw(o.lang, 'chats', g.list.length)} · ${nw(o.lang, 'res', g.list.reduce((a, c) => a + c.results, 0))}</small>`, new THREE.Vector3(cx, 0, cz), '', () => { flyTo(new THREE.Vector3(cx, 0, cz), 26); projPanel(g.pid); });
    const center = new THREE.Vector3(cx, 0, cz);
    plates.push({ pid: g.pid, mesh: plate, center, lbl });
    let maxH = 0; const top = { x: cx, z: cz, h: 0 };
    const place = (lx: number, lz: number) => [cx + lx * Math.cos(-ang) - lz * Math.sin(-ang), cz + lx * Math.sin(-ang) + lz * Math.cos(-ang)];
    const addChat = (c: (typeof chats)[number], x: number, z: number, y0: number, w: number, h: number, floor: boolean) => {
      const lit = Math.min(0.92, 0.18 + c.results * 0.12 + c.msgs * 0.01);
      const tex = winTex(lit, c.id); tex.repeat.set(floor ? 2 : 1, Math.max(1, h / 3));
      const mat = new THREE.MeshStandardMaterial({ color: dusk ? 0x2a3350 : 0x101826, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: c.results ? 1.5 : 0.75, metalness: 0.75, roughness: 0.22, envMapIntensity: 1.4 });
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), mat);
      m.position.set(x, y0 + h / 2, z); m.rotation.y = -ang; m.userData = { kind: 'chat', id: c.id }; m.castShadow = m.receiveShadow = true; scene.add(m); pickables.push(m);
      { const line = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(w + 0.04, 0.02, w + 0.04)), new THREE.LineBasicMaterial({ color: c.st ? ST_COLOR[c.st] : c.results ? 0xffc874 : 0x57d3e6, transparent: true, opacity: c.st ? 1 : 0.75 })); line.position.set(x, y0 + h, z); line.rotation.y = -ang; scene.add(line); }
      buildings.push({ c, mesh: m, mat, base: mat.emissiveIntensity });
      // a floor that needs attention (an error, waiting for you, at work) carries a light on its corner
      if (c.st && c.st !== 'ok' && c.st !== 'idle' || (!floor && c.results)) { const bcn = new THREE.Mesh(new THREE.SphereGeometry(c.st === 'err' || c.st === 'warn' ? 0.42 : 0.3, 12, 12), new THREE.MeshBasicMaterial({ color: c.st ? ST_COLOR[c.st] : 0xffc874 })); const [bx, bz] = floor ? place(0, 0) : [x, z]; bcn.position.set(floor ? x + (w / 2 + 0.25) * Math.cos(-ang + Math.PI / 4) * 1.41 : bx, floor ? y0 + h / 2 : y0 + h + 0.75, floor ? z + (w / 2 + 0.25) * Math.sin(-ang + Math.PI / 4) * 1.41 : bz); bcn.userData = { blink: Math.random() * 6 }; scene.add(bcn); beacons.push(bcn); }
    };
    // the towers: floors stacked, slowly narrowing, a glowing seam between them (30 floors a tower, the newest tower tallest)
    stacks.forEach((fl, ti) => {
      const r = Math.floor(ti / tcols), q = ti % tcols;
      const [tx, tz] = stacks.length === 1 ? [cx, cz] : place((q - (tcols - 1) / 2) * GAP, (r - (trows - 1) / 2) * GAP);
      let y = 0.3;
      fl.forEach((c, i) => { const fh = 0.9 + Math.min(0.9, Math.sqrt(c.msgs) * 0.12) + (c.results ? 0.25 : 0); addChat(c, tx, tz, y, TW * (1 - 0.28 * (i / FLOORS)), fh, true); y += fh + 0.06; });
      if (!fl.length) return;
      if (y > top.h) { top.h = y; top.x = tx; top.z = tz; }
      maxH = Math.max(maxH, y);
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.12, 2.6, 6), new THREE.MeshBasicMaterial({ color: 0xcfd8e3 })); mast.position.set(tx, y + 1.3, tz); scene.add(mast);
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 10), new THREE.MeshBasicMaterial({ color: fl.some((c) => c.st === 'err') ? 0xe5484d : 0x57d3e6 })); tip.position.set(tx, y + 2.7, tz); tip.userData = { blink: Math.random() * 6 }; scene.add(tip); beacons.push(tip);
    });
    lbl.dataset.h = String(maxH);
    labels[labels.length - 1].pos.y = maxH + 2.6;
    roads.push([new THREE.Vector3(0, 0.08, 0), new THREE.Vector3(cx, 0.08, cz)]);
    // The Eye 27.11: the district's real business — site, requests, booking, reviews, partners, payments — as kiosks on
    // the edge facing the HQ, each with its honest state; the flow between them (request → CRM → booking → payment) as lit paths.
    const bz = (o.data.biz || []).find((x: { project: number }) => x.project === g.pid);
    // п.5 (29.11): the tallest building of the district grows for verified achievements only.
    const ac = bz?.ach;
    if (ac && top.h) {
      let y = top.h + 0.3; const T = top;
      if (ac.site) { const f = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.1, 1.9), new THREE.MeshStandardMaterial({ color: dark ? 0x14324a : 0xd6eef5, emissive: CYAN, emissiveIntensity: dark ? 0.55 : 0.25, roughness: 0.4 })); f.position.set(T.x, y + 0.55, T.z); f.rotation.y = -ang; scene.add(f); y += 1.1; }
      if (ac.lead) { const sg2 = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 0.6), new THREE.MeshBasicMaterial({ color: 0xf2a93b, side: THREE.DoubleSide })); sg2.position.set(T.x, Math.max(2, top.h * 0.6), T.z); sg2.rotation.y = -ang; sg2.translateZ(-1.2); scene.add(sg2); }
      if (ac.paid) { const roof = new THREE.Mesh(new THREE.ConeGeometry(1.45, 1.2, 4), new THREE.MeshStandardMaterial({ color: 0xd4a017, emissive: 0xffc93c, emissiveIntensity: dark ? 0.7 : 0.35, metalness: 0.9, roughness: 0.25 })); roof.position.set(T.x, y + 0.6, T.z); roof.rotation.y = -ang + Math.PI / 4; scene.add(roof); y += 1.2; }
      if (ac.auto) { const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 1.8, 6), new THREE.MeshBasicMaterial({ color: 0xcfd8e3 })); mast.position.set(T.x, y + 0.9, T.z); scene.add(mast); const tip = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 10), new THREE.MeshBasicMaterial({ color: 0xe5484d })); tip.position.set(T.x, y + 1.85, T.z); tip.userData = { blink: Math.random() * 6 }; scene.add(tip); beacons.push(tip); y += 1.9; }
      maxH = Math.max(maxH, y); lbl.dataset.h = String(maxH); labels[labels.length - 1].pos.y = maxH + 2.6;
    }
    if (bz) {
      const at: Record<string, THREE.Vector3> = {};
      bz.objs.forEach((ob: { kind: string; st: string; label: string; tab: string }, j: number) => {
        const off = (j - (bz.objs.length - 1) / 2) * 2.6, front = -(size / 2 + 1.6);
        const x = cx + off * Math.cos(-ang) - front * Math.sin(-ang), z = cz + off * Math.sin(-ang) + front * Math.cos(-ang);
        const km = new THREE.Mesh(new THREE.CylinderGeometry(1, 1.15, 2.4, 6), new THREE.MeshStandardMaterial({ color: ST_COLOR[ob.st] ?? 0x8a8f98, emissive: ST_COLOR[ob.st] ?? 0x8a8f98, emissiveIntensity: dark ? 0.6 : 0.25, roughness: 0.5 }));
        km.position.set(x, 1.5, z); km.userData = { kind: 'biz', pid: g.pid, ob }; scene.add(km); pickables.push(km);
        const light = new THREE.Mesh(new THREE.SphereGeometry(ob.st === 'ok' || ob.st === 'idle' ? 0.28 : 0.42, 12, 12), new THREE.MeshBasicMaterial({ color: ST_COLOR[ob.st] ?? 0x8a8f98 }));
        light.position.set(x, 3.2, z); light.userData = { blink: Math.random() * 6 }; scene.add(light); beacons.push(light);
        bizKiosks.push({ mesh: km, st: ob.st, light });
        at[ob.kind] = new THREE.Vector3(x, 0.12, z);
      });
      for (const [a, b2, n] of bz.links as [string, string, number][]) if (at[a] && at[b2]) {
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([at[a], at[b2]]), new THREE.LineBasicMaterial({ color: n ? 0x2ecc71 : 0x8a8f98, transparent: true, opacity: n ? 0.9 : 0.35 }));
        scene.add(line);
      }
    }
  });
  // the web: glowing roads from the HQ to every district
  for (const [a, b] of roads) {
    const g = new THREE.BufferGeometry().setFromPoints([a, b]);
    scene.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0x57d3e6, transparent: true, opacity: dark ? 0.75 : 0.6 })));
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(a.distanceTo(b), 0.9), new THREE.MeshBasicMaterial({ color: 0x57d3e6, transparent: true, opacity: dark ? 0.12 : 0.1, depthWrite: false, blending: THREE.AdditiveBlending }));
    glow.position.copy(a.clone().add(b).multiplyScalar(0.5)); glow.rotation.x = -Math.PI / 2; glow.rotation.z = -Math.atan2(b.z - a.z, b.x - a.x); scene.add(glow);
  }
  // memory links between projects: arcs of light
  const arcs: THREE.QuadraticBezierCurve3[] = [];
  for (const [p1, p2] of o.data.links || []) {
    const A = plates.find((x) => x.pid === p1)?.center, Bp = plates.find((x) => x.pid === p2)?.center; if (!A || !Bp) continue;
    const mid = A.clone().add(Bp).multiplyScalar(0.5); mid.y = 10 + A.distanceTo(Bp) * 0.25;
    const curve = new THREE.QuadraticBezierCurve3(A.clone().setY(1), mid, Bp.clone().setY(1)); arcs.push(curve);
    scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(48)), new THREE.LineBasicMaterial({ color: 0xf2a93b, transparent: true, opacity: 0.85 })));
  }
  // Vax's agents running along the web and the arcs
  const agents: { m: THREE.Mesh; path: (t: number) => THREE.Vector3; s: number; o: number }[] = [];
  const agentGeo = new THREE.SphereGeometry(0.28, 10, 10);
  roads.forEach(([a, b], i) => { const k = Math.min(6, 1 + Math.round((groups[i]?.list.reduce((s, c) => s + c.results, 0) || 0) / 2)); for (let j = 0; j < k; j++) { const m = new THREE.Mesh(agentGeo, new THREE.MeshBasicMaterial({ color: j % 2 ? 0xf2a93b : 0x7fe6f5 })); scene.add(m); agents.push({ m, path: (u) => a.clone().lerp(b, u).setY(0.5), s: 0.05 + Math.random() * 0.06, o: Math.random() }); } });
  arcs.forEach((cv) => { for (let j = 0; j < 3; j++) { const m = new THREE.Mesh(agentGeo, new THREE.MeshBasicMaterial({ color: 0xffd28a })); scene.add(m); agents.push({ m, path: (u) => cv.getPoint(u), s: 0.06 + Math.random() * 0.04, o: j / 3 }); } });

  // ---------- life in the city (21.11, Dmitry: «in the example the city was alive»): traffic both ways and on a ring road,
  // people walking round the districts, drones over finished work and flying to the HQ, windows switching on and off,
  // cranes where work is going on right now, sparks over results, shooting stars at night.
  const life: ((tt: number, dt: number) => void)[] = [];
  /** The top floor of every tower and every small house (one per place): where light, drones and sparks belong. */
  const towerTops = () => { const by = new Map<string, B>(); for (const b of buildings) { const k = b.mesh.position.x.toFixed(2) + ',' + b.mesh.position.z.toFixed(2), o2 = by.get(k); if (!o2 || b.mesh.position.y > o2.mesh.position.y) by.set(k, b); } return [...by.values()].sort((a, b2) => b2.mesh.position.y - a.mesh.position.y); };
  const hgt = (m: THREE.Mesh) => m.position.y + (m.geometry as THREE.BoxGeometry).parameters.height / 2; // the top of a house or a floor
  {
    const carGeo = new THREE.BoxGeometry(0.9, 0.36, 0.46), cabGeo = new THREE.BoxGeometry(0.45, 0.24, 0.4), lgGeo = new THREE.BoxGeometry(0.06, 0.12, 0.34);
    const CARS = [0x2b3b52, 0x6b2f3a, 0x2e5a44, 0xe3e7ee, 0xf2a93b, 0x3a3f4a];
    const mkCar = () => {
      const g = new THREE.Group(), mat = new THREE.MeshStandardMaterial({ color: CARS[Math.floor(Math.random() * CARS.length)], metalness: 0.5, roughness: 0.35 });
      const b = new THREE.Mesh(carGeo, mat); b.position.y = 0.28; g.add(b);
      const cab = new THREE.Mesh(cabGeo, mat); cab.position.set(-0.05, 0.56, 0); g.add(cab);
      const hl = new THREE.Mesh(lgGeo, new THREE.MeshBasicMaterial({ color: 0xfff4d6 })); hl.position.set(0.46, 0.28, 0); g.add(hl);
      const tl = new THREE.Mesh(lgGeo, new THREE.MeshBasicMaterial({ color: 0xff4040 })); tl.position.set(-0.46, 0.28, 0); g.add(tl);
      g.scale.setScalar(1.55); scene.add(g); return g;
    };
    roads.forEach(([a, b]) => {
      const dir = b.clone().sub(a), len = dir.length(), ang = Math.atan2(dir.z, dir.x), side = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
      for (let j = 0; j < 4; j++) {
        const car = mkCar(), fwd = j % 2 === 0, sp = (2.6 + Math.random() * 2.4) / len, off = Math.random();
        car.rotation.y = -ang + (fwd ? 0 : Math.PI);
        life.push((tt) => { let u = (off + tt * sp) % 1; if (!fwd) u = 1 - u; const p = a.clone().lerp(b, 0.2 + u * 0.68).addScaledVector(side, fwd ? 0.5 : -0.5); car.position.set(p.x, 0, p.z); });
      }
    });
    const RR = 7.6;
    const ringRoad = new THREE.Mesh(new THREE.RingGeometry(RR - 0.75, RR + 0.75, 72), new THREE.MeshBasicMaterial({ color: dark ? 0x0d1f2c : 0xd3dce6, side: THREE.DoubleSide })); ringRoad.rotation.x = -Math.PI / 2; ringRoad.position.y = 0.03; scene.add(ringRoad);
    const dash = new THREE.Mesh(new THREE.RingGeometry(RR - 0.03, RR + 0.03, 72), new THREE.MeshBasicMaterial({ color: 0xf2a93b, side: THREE.DoubleSide, transparent: true, opacity: 0.6 })); dash.rotation.x = -Math.PI / 2; dash.position.y = 0.05; scene.add(dash);
    for (let j = 0; j < 6; j++) { const car = mkCar(), off = j / 6, sp = 0.035 + Math.random() * 0.02; life.push((tt) => { const an = (off + tt * sp) * Math.PI * 2; car.position.set(Math.cos(an) * (RR + 0.35), 0, Math.sin(an) * (RR + 0.35)); car.rotation.y = -(an + Math.PI / 2); }); }
  }
  // people walking round each district
  plates.forEach((pl, i) => {
    const g = groups[i], n = Math.min(10, 3 + g.list.length), half = (pl.mesh.geometry as THREE.BoxGeometry).parameters.width / 2 + 0.55, a2 = pl.mesh.rotation.y;
    const pg = new THREE.CapsuleGeometry(0.17, 0.42, 4, 8);
    for (let j = 0; j < n; j++) {
      const m = new THREE.Mesh(pg, new THREE.MeshStandardMaterial({ color: [0xf2a93b, 0x57d3e6, 0xeeeeee, 0x8bd17c, 0xe06c75, 0xb48cf2][j % 6], emissive: dark ? 0x1a1a1a : 0x000000 })); scene.add(m);
      const off = Math.random(), sp = (0.012 + Math.random() * 0.016) * (Math.random() < 0.5 ? 1 : -1);
      life.push((tt) => {
        const u = (((off + tt * sp) % 1) + 1) % 1, per = u * 4, k = Math.floor(per), f = per - k;
        const lx = k === 0 ? -half + f * 2 * half : k === 1 ? half : k === 2 ? half - f * 2 * half : -half;
        const lz = k === 0 ? -half : k === 1 ? -half + f * 2 * half : k === 2 ? half : half - f * 2 * half;
        m.position.set(pl.center.x + lx * Math.cos(a2) - lz * Math.sin(a2), 0.4 + Math.abs(Math.sin(tt * 8 + j)) * 0.05, pl.center.z + lx * Math.sin(a2) + lz * Math.cos(a2));
      });
    }
  });
  // street lamps and trees around every district
  { const post = new THREE.CylinderGeometry(0.06, 0.08, 2.4, 6), bulb = new THREE.SphereGeometry(0.2, 10, 10), trunk = new THREE.CylinderGeometry(0.1, 0.14, 0.7, 6), crown = new THREE.ConeGeometry(0.6, 1.5, 8);
    const pm = new THREE.MeshStandardMaterial({ color: 0x3a4250 }), bm = new THREE.MeshBasicMaterial({ color: 0xffd9a0 }), tm = new THREE.MeshStandardMaterial({ color: 0x6b4a2f }), cm1 = new THREE.MeshStandardMaterial({ color: dark ? 0x2f6b46 : 0x58a86c }), cm2 = new THREE.MeshStandardMaterial({ color: dark ? 0x3d7d4e : 0x6cbb7a });
    plates.forEach((pl) => {
      const half = (pl.mesh.geometry as THREE.BoxGeometry).parameters.width / 2 + 1.1, a2 = pl.mesh.rotation.y, at = (lx: number, lz: number) => new THREE.Vector3(pl.center.x + lx * Math.cos(a2) - lz * Math.sin(a2), 0, pl.center.z + lx * Math.sin(a2) + lz * Math.cos(a2));
      for (const [lx, lz] of [[-half, -half], [half, -half], [half, half], [-half, half], [0, -half], [0, half], [-half, 0], [half, 0]]) { const p = at(lx, lz); const m = new THREE.Mesh(post, pm); m.position.set(p.x, 1.2, p.z); scene.add(m); const b = new THREE.Mesh(bulb, bm); b.position.set(p.x, 2.45, p.z); scene.add(b); }
      for (let k = 0; k < 6; k++) { const side = k % 4, f = (Math.random() - 0.5) * 1.6 * half, lx = side === 0 ? f : side === 1 ? half + 0.9 : side === 2 ? f : -half - 0.9, lz = side === 0 ? -half - 0.9 : side === 1 ? f : side === 2 ? half + 0.9 : f; const p = at(lx, lz); const t1 = new THREE.Mesh(trunk, tm); t1.position.set(p.x, 0.35, p.z); scene.add(t1); const c1 = new THREE.Mesh(crown, k % 2 ? cm1 : cm2); c1.position.set(p.x, 1.4, p.z); scene.add(c1); }
    });
  }
  // ---------- 04.12 «город-макет» (Dmitry: «the city is drawn primitively, no wow — make it like the example video»).
  // The example: a dense architectural model on a light board at night — hundreds of blue blocks, white towers glowing
  // with windows, golden pillars of light, a golden orb tower in the middle, a golden river, people on green pads,
  // warm floating lights. Everything below is decoration around the working districts: one draw call per kind
  // (InstancedMesh), lighter on phones.
  {
    const rnd = (() => { let s = 1234567; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
    const nearRoad = (x: number, z: number, w: number) => roads.some(([a, b]) => { const abx = b.x - a.x, abz = b.z - a.z, l2 = abx * abx + abz * abz || 1; let u = ((x - a.x) * abx + (z - a.z) * abz) / l2; u = Math.max(0, Math.min(1, u)); const dx = a.x + abx * u - x, dz = a.z + abz * u - z; return dx * dx + dz * dz < w * w; });
    const nearPlate = (x: number, z: number, pad: number) => plates.some((pl) => { const hw = (pl.mesh.geometry as THREE.BoxGeometry).parameters.width / 2 + pad; return Math.hypot(x - pl.center.x, z - pl.center.z) < hw * 1.42; });
    // the golden river winding across the board
    const river = new THREE.CatmullRomCurve3([[-190, 70], [-120, 52], [-74, 88], [-30, 70], [10, 104], [60, 84], [104, 120], [190, 96]].map(([x, z]) => new THREE.Vector3(x, 0.06, z)));
    const rp = river.getSpacedPoints(400);
    const nearRiver = (x: number, z: number, w: number) => rp.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < w * w);
    {
      const pos: number[] = [], idx: number[] = [], W = 4.2;
      rp.forEach((p, i) => { const q = rp[Math.min(rp.length - 1, i + 1)], r0 = rp[Math.max(0, i - 1)], dx = q.x - r0.x, dz = q.z - r0.z, l = Math.hypot(dx, dz) || 1; pos.push(p.x - (dz / l) * W, 0.07, p.z + (dx / l) * W, p.x + (dz / l) * W, 0.07, p.z - (dx / l) * W); if (i) { const k = i * 2; idx.push(k - 2, k - 1, k, k - 1, k + 1, k); } });
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
      const rv = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xf0cf7a, emissive: 0xc9952e, emissiveIntensity: dark ? 0.55 : 0.35, roughness: 0.35, metalness: 0.2, side: THREE.DoubleSide })); rv.receiveShadow = true; scene.add(rv);
    }
    // the blue model city: lots on a street grid, taller towards the middle
    const lots: { x: number; z: number; w: number; d: number; h: number }[] = [];
    const BLK = 13, MAX = weak ? 95 : 150;
    for (let bx = -MAX; bx <= MAX; bx += BLK) for (let bz = -MAX; bz <= MAX; bz += BLK) {
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
        if (rnd() < 0.42) continue; // a square, a parking lot (07.12: a calmer background, the project towers stand out)
        const w = 2.2 + rnd() * 3, dd = 2.2 + rnd() * 3, x = bx + 2.2 + i * 5.4 + rnd() * 0.6, z = bz + 2.2 + j * 5.4 + rnd() * 0.6, r = Math.hypot(x, z);
        if (r < 13 || r > MAX || nearPlate(x, z, 3) || nearRoad(x, z, 3.2) || nearRiver(x, z, 7)) continue;
        // low houses round the working districts, so the districts and the HQ are never hidden; taller further out
        const near = Math.max(0, 1 - r / 120);
        lots.push({ x, z, w, d: dd, h: r < R + 12 ? 0.5 + rnd() ** 2 * 1.6 : Math.min(7, 0.6 + rnd() ** 2.2 * (2 + near * 6) + near) });
      }
    }
    // white glowing towers (and a few pale-green ones) stand out of the blue
    const tall = lots.filter((l) => { const r = Math.hypot(l.x, l.z); return r > R + 14 && r < 100; }).sort(() => rnd() - 0.5).slice(0, weak ? 6 : 10);
    const tallSet = new Set(tall);
    const blue = lots.filter((l) => !tallSet.has(l));
    const box = new THREE.BoxGeometry(1, 1, 1); box.translate(0, 0.5, 0);
    const bm = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0.05 });
    const im = new THREE.InstancedMesh(box, bm, blue.length);
    const M4 = new THREE.Matrix4(), col = new THREE.Color();
    blue.forEach((l, i) => { M4.makeScale(l.w, l.h, l.d).setPosition(l.x, 0, l.z); im.setMatrixAt(i, M4); col.setHSL(0.6 + rnd() * 0.03, 0.22 + rnd() * 0.08, 0.13 + rnd() * 0.05); im.setColorAt(i, col); });
    im.castShadow = !weak; im.receiveShadow = true; scene.add(im);
    const whiteWin = (seed: number) => { const c = document.createElement('canvas'); c.width = 64; c.height = 128; const x = c.getContext('2d')!; x.fillStyle = '#1c1f27'; x.fillRect(0, 0, 64, 128); let r = seed * 7919 + 13; const rr = () => ((r = (r * 9301 + 49297) % 233280) / 233280); for (let y = 2; y < 128; y += 8) { const floor = rr() < 0.9; for (let i = 2; i < 64; i += 8) if (floor && rr() < 0.88) { x.fillStyle = rr() < 0.8 ? '#fff8ea' : '#ffdca0'; x.fillRect(i, y, 6, 5); } } const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; tx.wrapS = tx.wrapT = THREE.RepeatWrapping; tx.anisotropy = 8; return tx; };
    const pillars: { m: THREE.Mesh; k: number }[] = [];
    const beamTex = (() => { const c = document.createElement('canvas'); c.width = 4; c.height = 128; const x = c.getContext('2d')!; const g = x.createLinearGradient(0, 128, 0, 0); g.addColorStop(0, 'rgba(255,214,140,1)'); g.addColorStop(0.35, 'rgba(255,200,110,.45)'); g.addColorStop(1, 'rgba(255,190,90,0)'); x.fillStyle = g; x.fillRect(0, 0, 4, 128); const t2 = new THREE.CanvasTexture(c); return t2; })();
    const beamMat = new THREE.MeshBasicMaterial({ map: beamTex, color: 0xffc66a, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
    const addPillar = (x: number, y: number, z: number, r: number, h: number) => { const g = new THREE.CylinderGeometry(r * 0.7, r, h, 12, 1, true); g.translate(0, h / 2, 0); const m = new THREE.Mesh(g, beamMat.clone()); m.position.set(x, y, z); scene.add(m); pillars.push({ m, k: rnd() * 6 }); };
    tall.forEach((l, i) => {
      const green = i % 6 === 5, h = 9 + rnd() * (green ? 8 : 13), tex = whiteWin(i + 1); tex.repeat.set(Math.max(1, Math.round(Math.max(2.6, l.w) / 4)), Math.max(1, Math.round(h / 5)));
      const m = new THREE.Mesh(box, green ? new THREE.MeshStandardMaterial({ color: 0xc7dd8c, emissive: 0x9fbf5a, emissiveIntensity: 0.35, roughness: 0.4 }) : new THREE.MeshStandardMaterial({ color: 0x4a4e5a, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: dark ? 1.35 : 1.1, roughness: 0.3, metalness: 0.3 }));
      m.scale.set(Math.max(2.6, l.w), h, Math.max(2.6, l.d)); m.position.set(l.x, 0, l.z); m.castShadow = !weak; scene.add(m);
      // 07.12: no light pillars from the background: light rises only where the person's own work is
    });
    // pillars of light also rise from the working districts
    towerTops().filter((b) => b.c.results || buildings.some((x) => x.mesh.position.x === b.mesh.position.x && x.c.results)).slice(0, 12).forEach((b) => addPillar(b.mesh.position.x, hgt(b.mesh), b.mesh.position.z, 0.9, 70));
    // people on green pads along the streets and round the districts
    {
      const n = weak ? 70 : 160, padG = new THREE.CircleGeometry(0.75, 20); padG.rotateX(-Math.PI / 2);
      const pads = new THREE.InstancedMesh(padG, new THREE.MeshBasicMaterial({ color: 0x6ff0a0, transparent: true, opacity: 0.85 }), n);
      const ppl = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.16, 0.42, 4, 8), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 }), n * 2);
      let k = 0;
      for (let i = 0; i < n; i++) {
        let x = 0, z = 0;
        for (let tries = 0; tries < 30; tries++) { const pl = plates[Math.floor(rnd() * plates.length)]; const a = rnd() * Math.PI * 2, r = (pl ? (pl.mesh.geometry as THREE.BoxGeometry).parameters.width * 0.75 : 14) + 1.5 + rnd() * 9; x = (pl?.center.x || 0) + Math.cos(a) * r; z = (pl?.center.z || 0) + Math.sin(a) * r; if (!lots.some((l) => Math.abs(l.x - x) < l.w / 2 + 0.8 && Math.abs(l.z - z) < l.d / 2 + 0.8)) break; }
        M4.makeTranslation(x, 0.04, z); pads.setMatrixAt(i, M4);
        for (let j = 0; j < 2; j++) { M4.makeTranslation(x + (j ? 0.28 : -0.22), 0.4, z + (j ? -0.15 : 0.2)); ppl.setMatrixAt(k, M4); col.setHSL(rnd(), 0.35, j ? 0.3 : 0.6); ppl.setColorAt(k, col); k++; }
      }
      scene.add(pads, ppl);
    }
    // warm floating lights (the soft «bokeh» of the example)
    {
      const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d')!; const g = x.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,240,210,1)'); g.addColorStop(0.35, 'rgba(255,205,120,.55)'); g.addColorStop(1, 'rgba(255,190,90,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64);
      const n = weak ? 110 : 260, geo = new THREE.BufferGeometry(), a = new Float32Array(n * 3), base = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { const r = 8 + rnd() * 80, an = rnd() * Math.PI * 2; base[i * 3] = Math.cos(an) * r; base[i * 3 + 1] = 2 + rnd() * 34; base[i * 3 + 2] = Math.sin(an) * r; }
      a.set(base); geo.setAttribute('position', new THREE.BufferAttribute(a, 3));
      const pts = new THREE.Points(geo, new THREE.PointsMaterial({ map: new THREE.CanvasTexture(c), size: 0.95, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.75, fog: false }));
      scene.add(pts);
      life.push((tt) => { for (let i = 0; i < n; i++) { a[i * 3] = base[i * 3] + Math.sin(tt * 0.21 + i) * 1.4; a[i * 3 + 1] = base[i * 3 + 1] + Math.sin(tt * 0.33 + i * 1.7) * 1.1; } geo.attributes.position.needsUpdate = true; });
    }
    life.push((tt) => { for (const p of pillars) (p.m.material as THREE.MeshBasicMaterial).opacity = 0.26 + Math.sin(tt * 0.9 + p.k) * 0.08; });
    // the golden orb tower in the middle (the HQ): a bundle of white ribs holding a golden sphere
    {
      const ribs = new THREE.Group(), rm = new THREE.MeshStandardMaterial({ color: 0xf1ece2, metalness: 0.55, roughness: 0.28, emissive: 0x6a5a3a, emissiveIntensity: 0.25 });
      const H = hqH, RB = 16;
      for (let i = 0; i < RB; i++) {
        const a = (i / RB) * Math.PI * 2, tw = 0.5;
        const pts = [[2.6, 0], [1.4, H * 0.25], [0.7, H * 0.55], [1.2, H * 0.85], [2.1, H + 0.2]].map(([r, y], k) => new THREE.Vector3(Math.cos(a + k * tw * 0.25) * r, y, Math.sin(a + k * tw * 0.25) * r));
        ribs.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.09, 6), rm));
      }
      const orb = new THREE.Mesh(new THREE.SphereGeometry(2.3, 48, 32), new THREE.MeshStandardMaterial({ color: 0xffc24a, metalness: 1, roughness: 0.22, emissive: 0xd18a1a, emissiveIntensity: dark ? 1.1 : 0.8 }));
      orb.position.y = H + 2.1; orb.userData = { kind: 'hq' }; pickables.push(orb);
      const cup = new THREE.Mesh(new THREE.TorusGeometry(2.15, 0.12, 8, 48), rm); cup.rotation.x = Math.PI / 2; cup.position.y = H + 0.4;
      const gl = new THREE.PointLight(0xffc46a, dark ? 420 : 280, 60, 1.8); gl.position.y = H + 2.1;
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d')!; const g = x.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(255,220,150,.9)'); g.addColorStop(0.4, 'rgba(255,190,90,.3)'); g.addColorStop(1, 'rgba(255,180,80,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c); })(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      halo.scale.set(14, 14, 1); halo.position.y = H + 2.1;
      hq.add(ribs, orb, cup, gl, halo);
      for (const m of [tower, crown, ...rings]) { (m.material as THREE.Material).visible = false; }
      life.push((tt) => { orb.rotation.y = tt * 0.25; halo.material.opacity = 0.75 + Math.sin(tt * 1.3) * 0.15; });
    }
  }
  // drones: hovering over finished work, or flying between it and the HQ
  towerTops().slice(0, 14).forEach((b, j) => {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 10), new THREE.MeshStandardMaterial({ color: 0xdde3ea, metalness: 0.6, roughness: 0.3 })));
    const rot = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.035, 6, 20), new THREE.MeshBasicMaterial({ color: 0x57d3e6 })); rot.rotation.x = Math.PI / 2; g.add(rot);
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 6), new THREE.MeshBasicMaterial({ color: 0xff4d4d })); led.position.y = -0.2; g.add(led);
    scene.add(g);
    const top = b.mesh.position.clone(); top.y = hgt(b.mesh) + 1.8;
    const hqP = new THREE.Vector3(0, hqH + 1, 0), mid = top.clone().add(hqP).multiplyScalar(0.5); mid.y += 7;
    const cv = new THREE.QuadraticBezierCurve3(hqP, mid, top), off = Math.random(), sp = 0.035 + Math.random() * 0.03, hover = j % 2 === 0;
    life.push((tt) => {
      if (hover) g.position.set(top.x + Math.cos(tt * 0.8 + j) * 1.5, top.y + Math.sin(tt * 2 + j) * 0.3, top.z + Math.sin(tt * 0.8 + j) * 1.5);
      else { const u = (off + tt * sp) % 2; g.position.copy(cv.getPoint(u > 1 ? 2 - u : u)); }
      rot.rotation.z = tt * 12; (led.material as THREE.MeshBasicMaterial).color.setHex(Math.sin(tt * 6 + j) > 0 ? 0xff4d4d : 0x330000);
    });
  });
  // windows switch on and off
  { let acc = 0; life.push((_tt, dt) => {
    acc += dt;
    if (acc > 0.22 && buildings.length) { acc = 0; const b = buildings[Math.floor(Math.random() * buildings.length)]; if (b.mat.emissiveMap) b.mat.emissiveMap.offset.y = Math.floor(Math.random() * 8) / 8; b.target = b.base * (0.7 + Math.random() * 0.65); }
    for (const b of buildings) if (b !== hover && b.target != null) b.mat.emissiveIntensity += (b.target - b.mat.emissiveIntensity) * 0.05;
  }); }
  // cranes where work went on in the last hours
  buildings.filter((b) => b.c.last && Date.now() - new Date(b.c.last.replace(' ', 'T') + 'Z').getTime() < 3 * 3600e3).slice(0, 6).forEach((b, j) => {
    const h = hgt(b.mesh), p = b.mesh.position, cm = new THREE.MeshStandardMaterial({ color: 0xf2a93b, emissive: 0xf2a93b, emissiveIntensity: 0.35 });
    const mast = new THREE.Mesh(new THREE.BoxGeometry(0.16, h + 4, 0.16), cm); mast.position.set(p.x + 1.45, (h + 4) / 2, p.z + 1.45); scene.add(mast);
    const arm = new THREE.Group(); arm.position.set(p.x + 1.45, h + 4, p.z + 1.45);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(5, 0.14, 0.14), cm); bar.position.x = 1.3; arm.add(bar);
    const hook = new THREE.Mesh(new THREE.BoxGeometry(0.03, 1.6, 0.03), new THREE.MeshBasicMaterial({ color: 0x999999 })); hook.position.set(3, -0.8, 0); arm.add(hook);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 8), new THREE.MeshBasicMaterial({ color: 0xff3b3b })); lamp.position.set(3.7, 0.2, 0); arm.add(lamp);
    scene.add(arm);
    life.push((tt) => { arm.rotation.y = Math.sin(tt * 0.3 + j) * 1.3; hook.scale.y = 1 + Math.sin(tt * 0.7 + j) * 0.4; (lamp.material as THREE.MeshBasicMaterial).color.setHex(Math.sin(tt * 4 + j) > 0 ? 0xff3b3b : 0x400000); });
  });
  // sparks over finished work
  { const sparks: { m: THREE.Mesh; v: THREE.Vector3; l: number }[] = [], sg = new THREE.SphereGeometry(0.09, 6, 6), lit = towerTops(); let acc = 0;
    life.push((_tt, dt) => {
      acc += dt;
      if (acc > 2.4 && lit.length) { acc = 0; const b = lit[Math.floor(Math.random() * lit.length)], top = b.mesh.position.clone(); top.y = hgt(b.mesh) + 1; for (let k = 0; k < 14; k++) { const m = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ color: k % 2 ? 0xffd28a : 0x7fe6f5, transparent: true })); m.position.copy(top); scene.add(m); sparks.push({ m, v: new THREE.Vector3((Math.random() - 0.5) * 3, 2 + Math.random() * 2.5, (Math.random() - 0.5) * 3), l: 1.3 }); } }
      for (let k = sparks.length - 1; k >= 0; k--) { const sp = sparks[k]; sp.l -= dt; sp.v.y -= dt * 3; sp.m.position.addScaledVector(sp.v, dt); (sp.m.material as THREE.MeshBasicMaterial).opacity = Math.max(0, sp.l / 1.3); if (sp.l <= 0) { scene.remove(sp.m); (sp.m.material as THREE.Material).dispose(); sparks.splice(k, 1); } }
    });
  }
  // shooting stars at night
  if (dark) { const st = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 3), new THREE.MeshBasicMaterial({ color: 0xcfefff, transparent: true })); scene.add(st); let s0 = -10, from = new THREE.Vector3(), to = new THREE.Vector3();
    life.push((tt) => { if (tt - s0 > 7) { s0 = tt; from.set((Math.random() - 0.5) * 200, 70 + Math.random() * 40, -80 - Math.random() * 60); to.copy(from).add(new THREE.Vector3(40, -18, 20)); st.lookAt(to); } const k = (tt - s0) / 1.1; st.visible = k < 1; if (k < 1) { st.position.lerpVectors(from, to, k); (st.material as THREE.MeshBasicMaterial).opacity = 1 - k; st.rotation.y = Math.atan2(-(to.z - from.z), to.x - from.x); } }); }

  // ---------- 07.12 (Dmitry: «no WOW, no wish to grow the city»): city experience. Every real result, chat, project and
  // business achievement gives experience; experience unlocks the city's visual wonders one by one — street lights, a park
  // with water, a monorail, the aurora, fireworks, flying islands, the golden crown. The next wonder stands in the city as a
  // locked hologram with «N more», so there is always something to grow toward. Honest: only real work counts.
  const XT: Record<string, Record<string, string>> = {
    ru: { xp: 'Опыт города', lv: 'Город · ур.', next: 'дальше', more: 'ещё', all: 'Все чудеса открыты', open: '🎉 Открыто', how: 'Как растёт город', got: 'Открыто', lock: 'Закрыто', s1: '✦ Готовый результат — +25', s2: '🏙 Разговор или задача — +10', s3: '📁 Проект-квартал — +40', s4: '🏗 Сайт заработал — +80 · 🪧 первая заявка — +100', s5: '👑 Первая оплата — +200 · 📡 задача сделана — +50', s6: '★ Уровень штаба — +30 за уровень', s7: 'Считается только настоящая работа — накрутить нельзя.', t0: 'Посёлок', t1: '💡 Огни улиц', t2: '⛲ Парк и вода', t3: '🚝 Монорельс', t4: '🌌 Северное сияние', t5: '🎆 Фейерверки', t6: '🏝 Летающие острова', t7: '👑 Золотая корона', d1: 'Фонари вдоль всех дорог', d2: 'Деревья и светящийся канал вокруг штаба', d3: 'Поезд на эстакаде вокруг всего города', d4: 'Живое сияние в ночном небе', d5: 'Салют над городом', d6: 'Острова парят над кварталами', d7: 'Штаб в золоте и корона в небе' },
    ua: { xp: 'Досвід міста', lv: 'Місто · рів.', next: 'далі', more: 'ще', all: 'Усі дива відкрито', open: '🎉 Відкрито', how: 'Як росте місто', got: 'Відкрито', lock: 'Закрито', s1: '✦ Готовий результат — +25', s2: '🏙 Розмова або задача — +10', s3: '📁 Проєкт-квартал — +40', s4: '🏗 Сайт запрацював — +80 · 🪧 перша заявка — +100', s5: '👑 Перша оплата — +200 · 📡 задачу виконано — +50', s6: '★ Рівень штабу — +30 за рівень', s7: 'Рахується лише справжня робота — накрутити не можна.', t0: 'Селище', t1: '💡 Вогні вулиць', t2: '⛲ Парк і вода', t3: '🚝 Монорейка', t4: '🌌 Північне сяйво', t5: '🎆 Феєрверки', t6: '🏝 Летючі острови', t7: '👑 Золота корона', d1: 'Ліхтарі вздовж усіх доріг', d2: 'Дерева й сяючий канал навколо штабу', d3: 'Потяг на естакаді навколо всього міста', d4: 'Живе сяйво в нічному небі', d5: 'Салют над містом', d6: 'Острови ширяють над кварталами', d7: 'Штаб у золоті й корона в небі' },
    en: { xp: 'City experience', lv: 'City · lv', next: 'next', more: 'more', all: 'All wonders unlocked', open: '🎉 Unlocked', how: 'How the city grows', got: 'Unlocked', lock: 'Locked', s1: '✦ A finished result — +25', s2: '🏙 A chat or a task — +10', s3: '📁 A project district — +40', s4: '🏗 Site goes live — +80 · 🪧 first request — +100', s5: '👑 First payment — +200 · 📡 a task done — +50', s6: '★ HQ level — +30 per level', s7: 'Only real work counts — it cannot be faked.', t0: 'Village', t1: '💡 Street lights', t2: '⛲ Park and water', t3: '🚝 Monorail', t4: '🌌 Aurora', t5: '🎆 Fireworks', t6: '🏝 Flying islands', t7: '👑 Golden crown', d1: 'Lamps along every road', d2: 'Trees and a glowing canal round the HQ', d3: 'A train on a viaduct round the whole city', d4: 'A living glow in the night sky', d5: 'Fireworks over the city', d6: 'Islands floating over the districts', d7: 'A golden HQ and a crown in the sky' },
  };
  const xt = XT[o.lang] || XT.en;
  const TIERS = [0, 120, 300, 600, 1000, 1600, 2500, 4000];
  const cityXp = (() => {
    let x = 0;
    for (const c of chats) x += 10 + c.results * 25 + Math.min(40, Math.floor(c.msgs / 2));
    x += projects.length * 40;
    for (const b of o.data.biz || []) { const a = b.ach; if (a) x += (a.site ? 80 : 0) + (a.lead ? 100 : 0) + (a.paid ? 200 : 0) + (a.auto ? 50 : 0); }
    x += Math.max(0, (o.level?.n || 1) - 1) * 30;
    try { const dbg = Number(localStorage.getItem('vx_city_xp_test')); if (dbg > 0) x = dbg; } catch { /* */ }
    return Math.round(x);
  })();
  const tier = TIERS.filter((v) => cityXp >= v).length - 1; // 0..7
  const outer = Math.max(R + 12, ...plates.map((p) => p.center.length() + (p.mesh.geometry as THREE.BoxGeometry).parameters.width * 0.75 + 5));
  // fireworks: a shared burst (also the celebration of a new unlock)
  const fw: { p: THREE.Points; v: Float32Array; l: number }[] = [];
  const burst = (at: THREE.Vector3, color: number) => {
    const n = 90, pos = new Float32Array(n * 3), vel = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, s = 7 + Math.random() * 3, r = Math.sqrt(1 - u * u); vel.set([r * Math.cos(th) * s, u * s, r * Math.sin(th) * s], i * 3); pos.set([at.x, at.y, at.z], i * 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const p = new THREE.Points(g, new THREE.PointsMaterial({ color, size: 0.55, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    scene.add(p); fw.push({ p, v: vel, l: 1.8 });
  };
  life.push((_tt, dt) => {
    for (let k = fw.length - 1; k >= 0; k--) {
      const f = fw[k], a = f.p.geometry.getAttribute('position') as THREE.BufferAttribute, arr = a.array as Float32Array; f.l -= dt;
      for (let i = 0; i < arr.length; i += 3) { f.v[i + 1] -= dt * 4; f.v[i] *= 0.985; f.v[i + 1] *= 0.985; f.v[i + 2] *= 0.985; arr[i] += f.v[i] * dt; arr[i + 1] += f.v[i + 1] * dt; arr[i + 2] += f.v[i + 2] * dt; }
      a.needsUpdate = true; (f.p.material as THREE.PointsMaterial).opacity = Math.max(0, f.l / 1.8);
      if (f.l <= 0) { scene.remove(f.p); f.p.geometry.dispose(); (f.p.material as THREE.Material).dispose(); fw.splice(k, 1); }
    }
  });
  const FWC = [0xffd28a, 0x7fe6f5, 0xff6fae, 0x9dff8a, 0xf2a93b];
  // each wonder: where its locked hologram stands, and how it is built when unlocked
  const W: { at: THREE.Vector3; build: () => void }[] = [
    { at: new THREE.Vector3(0, 0, 0), build: () => {} },
    { at: roads[0] ? roads[0][0].clone().lerp(roads[0][1], 0.5) : new THREE.Vector3(12, 0, 0), build: () => { // street lights
      const pole = new THREE.CylinderGeometry(0.06, 0.08, 2.2, 6), bulb = new THREE.SphereGeometry(0.22, 10, 10);
      const pm = new THREE.MeshStandardMaterial({ color: 0x2a3140, metalness: 0.7, roughness: 0.4 }), bm = new THREE.MeshBasicMaterial({ color: 0xffd9a0 });
      const lamp = (x: number, z: number) => { const a = new THREE.Mesh(pole, pm); a.position.set(x, 1.1, z); scene.add(a); const b = new THREE.Mesh(bulb, bm); b.position.set(x, 2.3, z); scene.add(b); };
      for (const [a, b] of roads) { const dir = b.clone().sub(a), len = dir.length(), side = new THREE.Vector3(-dir.z, 0, dir.x).normalize(); for (let s = 10, k = 0; s < len - 8; s += 7, k++) { const p = a.clone().lerp(b, s / len), sd = k % 2 ? 1.3 : -1.3; lamp(p.x + side.x * sd, p.z + side.z * sd); } }
      for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; lamp(Math.cos(a) * 9, Math.sin(a) * 9); }
    } },
    { at: new THREE.Vector3(11.5, 0, 0), build: () => { // park and water
      const water = new THREE.Mesh(new THREE.RingGeometry(10.2, 11.2, 96), new THREE.MeshBasicMaterial({ color: 0x3fd0ff, transparent: true, opacity: 0.55, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }));
      water.rotation.x = -Math.PI / 2; water.position.y = 0.06; scene.add(water); life.push((tt) => { (water.material as THREE.MeshBasicMaterial).opacity = 0.42 + 0.18 * Math.sin(tt * 1.7); });
      const trunk = new THREE.CylinderGeometry(0.1, 0.14, 0.8, 6), crownG = new THREE.ConeGeometry(0.7, 1.7, 8);
      const tm = new THREE.MeshStandardMaterial({ color: 0x5a3b22 }), cm = new THREE.MeshStandardMaterial({ color: 0x2f9e5b, emissive: 0x1f7a44, emissiveIntensity: 0.35, roughness: 0.7 });
      const angs = roads.map(([, b]) => Math.atan2(b.z, b.x));
      for (let i = 0; i < 40; i++) { const a = (i / 40) * Math.PI * 2; if (angs.some((r) => Math.abs(Math.atan2(Math.sin(a - r), Math.cos(a - r))) < 0.14)) continue; const r = 12.6 + (i % 2) * 0.9, x = Math.cos(a) * r, z = Math.sin(a) * r, s = 0.8 + ((i * 7) % 5) / 10;
        const tr = new THREE.Mesh(trunk, tm); tr.position.set(x, 0.4, z); scene.add(tr); const cr = new THREE.Mesh(crownG, cm); cr.position.set(x, 1.5 * s, z); cr.scale.setScalar(s); cr.castShadow = true; scene.add(cr); }
    } },
    { at: new THREE.Vector3(outer, 4, 0), build: () => { // monorail round the whole city
      const track = new THREE.Mesh(new THREE.TorusGeometry(outer, 0.22, 8, 160), new THREE.MeshStandardMaterial({ color: 0xcfd8e3, emissive: CYAN, emissiveIntensity: 0.5, metalness: 0.8, roughness: 0.3 }));
      track.rotation.x = Math.PI / 2; track.position.y = 4; scene.add(track);
      const pyl = new THREE.CylinderGeometry(0.18, 0.25, 4, 6), pm = new THREE.MeshStandardMaterial({ color: 0x3a4252, metalness: 0.6 });
      for (let i = 0; i < 28; i++) { const a = (i / 28) * Math.PI * 2, m = new THREE.Mesh(pyl, pm); m.position.set(Math.cos(a) * outer, 2, Math.sin(a) * outer); scene.add(m); }
      const car = new THREE.BoxGeometry(2.6, 0.8, 0.9), cmat = new THREE.MeshStandardMaterial({ color: 0xf4f6fa, emissive: AMBER, emissiveIntensity: 0.55, metalness: 0.6, roughness: 0.25 });
      const cars: THREE.Mesh[] = []; for (let i = 0; i < 5; i++) { const m = new THREE.Mesh(car, cmat); scene.add(m); cars.push(m); }
      life.push((tt) => { cars.forEach((m, i) => { const a = tt * 0.09 - i * (3 / outer); m.position.set(Math.cos(a) * outer, 4.65, Math.sin(a) * outer); m.rotation.y = -a; }); });
    } },
    { at: new THREE.Vector3(0, 55, -outer - 40), build: () => { // the aurora
      const mk = (z: number, x: number, ry: number, c1: number, c2: number) => {
        const mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
          uniforms: { t: { value: 0 }, a: { value: new THREE.Color(c1) }, b: { value: new THREE.Color(c2) } },
          vertexShader: 'uniform float t;varying vec2 vu;void main(){vu=uv;vec3 p=position;p.z+=sin(p.x*.04+t*.6)*9.+sin(p.x*.11-t*.9)*3.;p.y+=sin(p.x*.05+t*.4)*4.;gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}',
          fragmentShader: 'uniform float t;uniform vec3 a;uniform vec3 b;varying vec2 vu;void main(){float f=smoothstep(0.,.35,vu.y)*(1.-smoothstep(.45,1.,vu.y));float s=.55+.45*sin(vu.x*40.+t*1.3)*sin(vu.x*13.-t*.7);gl_FragColor=vec4(mix(a,b,vu.y),f*s*.55);}' });
        const m = new THREE.Mesh(new THREE.PlaneGeometry(360, 50, 120, 1), mat); m.position.set(x, 62, z); m.rotation.y = ry; scene.add(m); life.push((tt) => { mat.uniforms.t.value = tt; });
      };
      mk(-outer - 60, 0, 0, 0x2bffb0, 0x7a5cff); mk(-outer - 20, outer + 40, -1.0, 0x38e0ff, 0xff5cc8);
    } },
    { at: new THREE.Vector3(0, hqH + 22, 0), build: () => { // fireworks over the city
      let acc = 0; life.push((_tt, dt) => { acc += dt; if (acc > 3.2) { acc = Math.random() * 1.2; const p = plates[Math.floor(Math.random() * plates.length)]?.center || new THREE.Vector3(); burst(new THREE.Vector3(p.x * 0.7, 22 + Math.random() * 12, p.z * 0.7), FWC[Math.floor(Math.random() * FWC.length)]); } });
    } },
    { at: new THREE.Vector3(0, 34, outer * 0.6), build: () => { // flying islands
      const rock = new THREE.MeshStandardMaterial({ color: 0x4a3a30, roughness: 0.9 }), grass = new THREE.MeshStandardMaterial({ color: 0x3fae6a, emissive: 0x1f7a44, emissiveIntensity: 0.3 }), glow = new THREE.MeshBasicMaterial({ color: 0x7fe6f5 });
      for (let i = 0; i < 3; i++) {
        const g = new THREE.Group(), r = 3 + i;
        const base = new THREE.Mesh(new THREE.ConeGeometry(r, r * 1.6, 7), rock); base.rotation.x = Math.PI; base.position.y = -r * 0.8; g.add(base);
        const top = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.4, 7), grass); g.add(top);
        const tw = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.5, 3, 6), glow); tw.position.y = 1.6; g.add(tw);
        scene.add(g); const a0 = (i / 3) * Math.PI * 2, rr = outer * (0.45 + i * 0.12), y0 = 26 + i * 6;
        life.push((tt) => { const a = a0 + tt * 0.02; g.position.set(Math.cos(a) * rr, y0 + Math.sin(tt * 0.6 + i) * 1.2, Math.sin(a) * rr); g.rotation.y = tt * 0.05; });
      }
    } },
    { at: new THREE.Vector3(0, hqH + 40, 0), build: () => { // the golden crown
      (tower.material as THREE.MeshStandardMaterial).color.set(0xd4a017); (tower.material as THREE.MeshStandardMaterial).metalness = 0.95; (tower.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.6;
      crown.scale.setScalar(1.6); (beam.material as THREE.MeshBasicMaterial).opacity = 0.22;
      const halo = new THREE.Mesh(new THREE.TorusGeometry(14, 0.35, 10, 128), new THREE.MeshBasicMaterial({ color: 0xffd28a }));
      halo.rotation.x = Math.PI / 2; halo.position.y = hqH + 40; scene.add(halo);
      const spikes = new THREE.Group(); for (let i = 0; i < 12; i++) { const s = new THREE.Mesh(new THREE.ConeGeometry(0.7, 3.2, 6), new THREE.MeshBasicMaterial({ color: 0xffc93c })); const a = (i / 12) * Math.PI * 2; s.position.set(Math.cos(a) * 14, 1.6, Math.sin(a) * 14); spikes.add(s); }
      spikes.position.y = hqH + 40; scene.add(spikes);
      life.push((tt) => { spikes.rotation.y = tt * 0.08; halo.position.y = spikes.position.y = hqH + 40 + Math.sin(tt * 0.7) * 1.2; });
    } },
  ];
  for (let i = 1; i <= tier; i++) W[i].build();
  if (tier >= 5) for (let i = 0; i < 2; i++) burst(new THREE.Vector3(0, hqH + 20, 0), FWC[i]);
  // the next wonder: a locked hologram — a pulsing circle and a sign with how much is left
  if (tier < 7) {
    const left = TIERS[tier + 1] - cityXp, nx = { at: new THREE.Vector3(6.2, 0, 6.2) }; // in front of the HQ, facing the overview camera, so it is always seen
    const ring = new THREE.Mesh(new THREE.RingGeometry(2.6, 3, 48), new THREE.MeshBasicMaterial({ color: 0xffd28a, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
    ring.position.copy(nx.at).setY(nx.at.y + 0.1); if (nx.at.y < 1) ring.rotation.x = -Math.PI / 2; else ring.lookAt(0, nx.at.y, 0); scene.add(ring);
    life.push((tt) => { const s = 1 + 0.18 * Math.sin(tt * 2.4); ring.scale.setScalar(s); (ring.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.3 * Math.sin(tt * 2.4); });
    mkLabel(`🔒 ${esc(xt['t' + (tier + 1)])}<small>${xt.more} ${left} ✦</small>`, nx.at.clone().setY(nx.at.y + 3.4), 'lock', () => xpPanel());
  }
  // the bar: level, progress to the next wonder; a tap shows every wonder and how the city grows
  const xpBar = el('button', 'c-xp c-glass'); xpBar.type = 'button';
  { const lo = TIERS[tier], hi = TIERS[Math.min(7, tier + 1)], pct = tier >= 7 ? 100 : Math.round(((cityXp - lo) / (hi - lo)) * 100);
    xpBar.innerHTML = `<b>★ ${xt.lv} ${tier + 1}</b><span class="c-xpt"><i style="width:${pct}%"></i></span><small>${cityXp}${tier < 7 ? ' / ' + hi : ''} ✦ · ${tier < 7 ? xt.next + ': ' + esc(xt['t' + (tier + 1)]) : xt.all}</small>`; }
  xpBar.onclick = () => xpPanel(); d.append(xpBar);
  function xpPanel() {
    const list = el('div', 'c-xpl');
    for (let i = 1; i <= 7; i++) { const r = el('div', 'c-xpr' + (i <= tier ? ' on' : '')); r.append(el('b', '', xt['t' + i]), el('small', '', xt['d' + i]), el('span', '', i <= tier ? '✓ ' + xt.got : `🔒 ${TIERS[i]} ✦`)); list.append(r); }
    const how = el('div', 'c-msg'); how.style.cssText = 'display:grid;gap:4px'; for (const k of ['s1', 's2', 's3', 's4', 's5', 's6']) how.append(el('div', '', xt[k])); how.append(el('small', '', xt.s7));
    showPanel(xt.xp + ` · ${cityXp} ✦`, `${xt.lv} ${tier + 1} · ${tier ? xt['t' + tier] : xt.t0}`, [list, el('div', 'c-sec', xt.how), how]);
  }
  // a new wonder since the last visit: a celebration after the fly-in
  let seen = -1; try { seen = Number(localStorage.getItem('vx_city_tier') ?? -1); } catch { /* */ }
  const celebrate = tier > seen && tier > 0;
  try { localStorage.setItem('vx_city_tier', String(tier)); } catch { /* */ }
  let partied = false; setTimeout(() => celebrateNow(), 4200); // also when a click cut the fly-in short
  const celebrateNow = () => {
    if (!celebrate || !alive || partied) return; partied = true;
    const toast = el('div', 'c-unl c-glass'); toast.innerHTML = `<small>${xt.open}</small><b>${esc(xt['t' + tier])}</b><span>${esc(xt['d' + tier])}</span>`; d.append(toast);
    for (let i = 0; i < 5; i++) setTimeout(() => burst(new THREE.Vector3((Math.random() - 0.5) * 30, hqH + 14 + Math.random() * 10, (Math.random() - 0.5) * 30), FWC[i % FWC.length]), i * 380);
    setTimeout(() => toast.classList.add('out'), 4200); setTimeout(() => toast.remove(), 5000);
  };
  // ---------- post: a soft glow (bloom) at night
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, cam));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), dusk ? 0.55 : 0.75, 0.5, dusk ? 0.92 : 0.82); composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const size = () => { const w = d.clientWidth, h = d.clientHeight; renderer.setSize(w, h, false); composer.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); };
  size(); const ro = new ResizeObserver(size); ro.observe(d);
  // start: a high view that sweeps down
  const span = R + 18;
  // 07.12: a cinematic fly-in — from high above, sweeping half a turn round the city down to the overview
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  { const a = Math.PI / 4 - (calm ? 0 : 2.4), r = span * (calm ? 1.55 : 2.4); cam.position.set(Math.cos(a) * r, span * (calm ? 1.25 : 2.6), Math.sin(a) * r); } ctl.target.set(0, 0, 0);
  const home = { pos: new THREE.Vector3(span * 0.8, span * 0.95, span * 0.8), tgt: new THREE.Vector3(0, 2, 0) };
  let fly: { p0: THREE.Vector3; p1: THREE.Vector3; t0: THREE.Vector3; t1: THREE.Vector3; s: number; d?: number } | null = { p0: cam.position.clone(), p1: home.pos.clone(), t0: ctl.target.clone(), t1: home.tgt.clone(), s: performance.now(), d: calm ? 1100 : 3600 };
  function bizPanel(pid: number, ob: { st: string; label: string; tab: string }) {
    const b = el('button', 'c-pri', t.bOpen); b.type = 'button'; b.onclick = () => { close(); o.openProject(pid, ob.tab); };
    const p = projects.find((x) => x.id === pid);
    showPanel(p ? '📁 ' + p.name : '', ob.label, [el('div', 'c-sec', t['b_' + ob.st] || ''), taskForm(t.taskP, (q) => o.task(q, null, pid)), b]);
  }
  function flyTo(target: THREE.Vector3, dist: number) {
    ctl.autoRotate = false;
    const dir = cam.position.clone().sub(ctl.target).setY(0).normalize();
    const p1 = target.clone().add(dir.multiplyScalar(dist)).setY(target.y + dist * 0.75);
    fly = { p0: cam.position.clone(), p1, t0: ctl.target.clone(), t1: target.clone().setY(Math.max(1, target.y)), s: performance.now() };
  }
  $('.c-reset').onclick = () => { leaveOffice(); pan.hidden = true; fly = { p0: cam.position.clone(), p1: home.pos.clone(), t0: ctl.target.clone(), t1: home.tgt.clone(), s: performance.now() }; ctl.autoRotate = true; };
  // search: fly to the first match
  // Filters by state: what does not match fades, so problems stand out.
  d.querySelectorAll<HTMLButtonElement>('.c-flt [data-f]').forEach((fb) => fb.onclick = () => {
    const f = fb.dataset.f!;
    d.querySelectorAll<HTMLButtonElement>('.c-flt [data-f]').forEach((x) => x.setAttribute('aria-pressed', String(x === fb)));
    const hit = (st: string | null | undefined) => f === 'all' || st === f || (f === 'att' && (st === 'warn' || st === 'err'));
    for (const b of buildings) { const on = hit(b.c.st); b.mat.transparent = !on; b.mat.opacity = on ? 1 : 0.18; }
    for (const k of bizKiosks) { const on = hit(k.st); const mm = k.mesh.material as THREE.MeshStandardMaterial; mm.transparent = !on; mm.opacity = on ? 1 : 0.18; k.light.visible = on; }
  });
  const find = $<HTMLInputElement>('.c-find input');
  // Quick commands (Eye spec #3): /fix flies to the first real problem, /site opens the site, /new gives a task.
  const cmd = (q: string, key: string) => t[key].split(',').map((c) => c.toLowerCase()).find((c) => q === c || q.startsWith(c + ' '));
  const say = (text: string) => { tip.hidden = false; tip.textContent = text; const r = find.getBoundingClientRect(); tip.style.left = r.left + 'px'; tip.style.top = r.bottom + 30 + 'px'; setTimeout(() => { tip.hidden = true; }, 3200); };
  find.onkeydown = (e) => {
    if (e.key !== 'Enter') return; const raw = find.value.trim(), q = raw.toLowerCase(); if (!q) return;
    const cNew = cmd(q, 'cmdNew'); if (cNew) { const text = raw.slice(cNew.length).trim(); if (text) { close(); o.task(text, null, null); } else { find.value = ''; find.placeholder = t.taskN; } return; }
    if (cmd(q, 'cmdSite')) { const k = bizKiosks.find((x) => x.mesh.userData.ob?.kind === 'site'); if (k) { close(); o.openProject(k.mesh.userData.pid, 'site'); } else say(t.noSite); return; }
    if (cmd(q, 'cmdFix')) {
      for (const want of ['err', 'warn']) {
        const k = bizKiosks.find((x) => x.st === want); if (k) { flyTo(k.mesh.position, 12); bizPanel(k.mesh.userData.pid, k.mesh.userData.ob); return; }
        const b = buildings.find((x) => x.c.st === want); if (b) { flyTo(b.mesh.position, 14); chatPanel(b.c); return; }
      }
      say(t.allOk); return;
    }
    const b = buildings.find((x) => x.c.title.toLowerCase().includes(q)); if (b) { flyTo(b.mesh.position, 14); chatPanel(b.c); return; }
    const p = groups.find((g) => g.name.toLowerCase().includes(q)); if (p) { const pl = plates.find((x) => x.pid === p.pid)!; flyTo(pl.center, 26); projPanel(p.pid); }
  };
  // picking
  const ray = new THREE.Raycaster(), ptr = new THREE.Vector2(), tip = $('.c-tip');
  let hover: B | null = null, downAt = 0, downXY = [0, 0];
  const pick = (ev: PointerEvent) => { const r = renderer.domElement.getBoundingClientRect(); ptr.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ptr, cam); return ray.intersectObjects(inOffice ? officePick : pickables, false)[0]?.object; };
  renderer.domElement.addEventListener('pointermove', (ev) => {
    const ob = pick(ev); const b = !inOffice && ob?.userData.kind === 'chat' ? buildings.find((x) => x.mesh === ob) || null : null;
    if (ob?.userData.kind === 'res') { tip.hidden = false; tip.textContent = `${ob.userData.title} · ${t.openR} →`; tip.style.left = ev.clientX + 'px'; tip.style.top = ev.clientY + 'px'; renderer.domElement.style.cursor = 'pointer'; return; }
    if (hover && hover !== b) hover.mat.emissiveIntensity = hover.base;
    hover = b; if (b) b.mat.emissiveIntensity = b.base * 1.9;
    renderer.domElement.style.cursor = ob ? 'pointer' : '';
    if (b) { tip.hidden = false; tip.textContent = `${b.c.title.slice(0, 70)} · ${b.c.msgs} ${t.msgs}${b.c.results ? ` · ✦ ${b.c.results}` : ''}`; tip.style.left = ev.clientX + 'px'; tip.style.top = ev.clientY + 'px'; }
    else if (ob?.userData.kind === 'hq') { tip.hidden = false; tip.textContent = t.hq; tip.style.left = ev.clientX + 'px'; tip.style.top = ev.clientY + 'px'; }
    else tip.hidden = true;
  });
  let siteClick = (_i: number) => {}; // set by the construction sites below
  renderer.domElement.addEventListener('pointerdown', (ev) => { downAt = performance.now(); downXY = [ev.clientX, ev.clientY]; });
  renderer.domElement.addEventListener('pointerup', (ev) => {
    if (performance.now() - downAt > 400 || Math.hypot(ev.clientX - downXY[0], ev.clientY - downXY[1]) > 6) return; // that was a drag
    const ob = pick(ev); if (!ob) return;
    const u = ob.userData; mus.blip();
    if (u.kind === 'res') { close(); o.openResult(u.chat, u.id); return; }
    if (u.kind === 'agent') { pb.querySelector<HTMLInputElement>('.c-task input')?.focus(); return; }
    if (inOffice) return;
    if (u.kind === 'chat') { const b = buildings.find((x) => x.mesh === ob)!; enterOffice(b.c); }
    else if (u.kind === 'proj') { const pl = plates.find((x) => x.mesh === ob)!; flyTo(pl.center, 26); projPanel(pl.pid); }
    else if (u.kind === 'biz') {
      bizPanel(u.pid, u.ob);
    }
    else if (u.kind === 'site') siteClick(u.i);
    else if (u.kind === 'hq') { flyTo(new THREE.Vector3(0, hqH / 2, 0), 22); hqPanel(); }
  });
  ctl.addEventListener('start', () => { ctl.autoRotate = false; fly = null; });

  if (!chats.length) { const e = el('div', 'c-empty c-glass'); e.append(el('p', '', t.empty), taskForm(t.taskN, (q) => o.task(q, null, null))); d.append(e); }

  // ---------- the office inside a building (21.11): desks with Vax's agents, one monitor per finished result, a wall screen
  // with what is being done; a task given here is worked on right here — an agent types, the result lands on a new monitor.
  let inOffice = false, office: THREE.Group | null = null, officeChat: (typeof chats)[number] | null = null;
  const officePick: THREE.Object3D[] = [];
  let crew: { g: THREE.Group; head: THREE.Mesh; base: THREE.Vector3; phase: number; work: boolean; screen?: THREE.Mesh; walk?: boolean; arms?: THREE.Mesh[]; tail?: THREE.Mesh; title?: string }[] = [];
  let officeT0 = 0, bubbles: { sp: THREE.Sprite; a: number; until: number }[] = [], bubbleAcc = 0, steam: THREE.Mesh[] = [], route: THREE.Vector3[] = [], codes: THREE.Texture[] = [];
  const OFF = new THREE.Vector3(0, 0, 700);
  const KI: Record<string, string> = { site: '🌐', doc: '📄', tool: '🧮', image: '🖼' };
  const screenTex = (rows: { t: string; f: string; c: string }[], w = 512, h = 320, bg = '#0b1724', border = '#57d3e6') => {
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const x = cv.getContext('2d')!;
    x.fillStyle = bg; x.fillRect(0, 0, w, h); x.strokeStyle = border; x.lineWidth = 6; x.strokeRect(3, 3, w - 6, h - 6);
    let y = 30;
    for (const r of rows) {
      x.font = r.f; x.fillStyle = r.c; const words = r.t.split(/\s+/); let line = '';
      const lh = parseInt(r.f.match(/(\d+)px/)?.[1] || '24', 10) * 1.25;
      for (const wd of words) { const tst = line ? line + ' ' + wd : wd; if (x.measureText(tst).width > w - 48 && line) { x.fillText(line, 24, y + lh * 0.8); y += lh; line = wd; if (y > h - lh) break; } else line = tst; }
      if (line && y <= h - lh) { x.fillText(line, 24, y + lh * 0.8); y += lh; }
      y += 8;
    }
    const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 4; return tx;
  };
  const agentMesh = (work: boolean) => {
    // a little Vax: a round grey head with the dark raccoon mask, white eyes, ears, an apron-coloured body
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 0.6, 6, 12), new THREE.MeshStandardMaterial({ color: work ? 0x3f7d4f : 0x4a8a5c, roughness: 0.7 }));
    body.position.y = 1.15; g.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.46, 20, 16), new THREE.MeshStandardMaterial({ color: 0x8d8f96, roughness: 0.8 }));
    head.position.y = 2.05; g.add(head);
    const mask = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.2, 0.3), new THREE.MeshStandardMaterial({ color: 0x23252b })); mask.position.set(0, 0.06, -0.3); head.add(mask);
    for (const sx of [-0.17, 0.17]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 10), new THREE.MeshBasicMaterial({ color: 0xffffff })); e.position.set(sx, 0.07, -0.44); head.add(e); const ear = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.28, 10), new THREE.MeshStandardMaterial({ color: 0x6f7178 })); ear.position.set(sx * 1.9, 0.42, 0); head.add(ear); }
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 8), new THREE.MeshBasicMaterial({ color: 0x111111 })); nose.position.set(0, -0.08, -0.46); head.add(nose);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.7, 0.92, 32), new THREE.MeshBasicMaterial({ color: work ? 0xf2a93b : 0x57d3e6, side: THREE.DoubleSide, transparent: true, opacity: 0.85 }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.04; g.add(ring);
    const arms: THREE.Mesh[] = [];
    for (const sx of [-0.5, 0.5]) { const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.42, 4, 8), new THREE.MeshStandardMaterial({ color: 0x8d8f96 })); arm.position.set(sx, 1.35, -0.18); arm.rotation.x = -1.1; g.add(arm); arms.push(arm); }
    const tail = new THREE.Mesh(new THREE.CapsuleGeometry(0.12, 0.6, 4, 8), new THREE.MeshStandardMaterial({ color: 0x6f7178 })); tail.position.set(0, 0.6, 0.45); tail.rotation.x = 0.9; g.add(tail);
    return { g, head, arms, tail };
  };
  type It = { id: number; kind: string; title: string };
  function buildOffice(c: (typeof chats)[number], items: It[], wall: { q: string; a: string }, working?: string) {
    if (office) { scene.remove(office); office.traverse((ob) => { const m = ob as THREE.Mesh; m.geometry?.dispose?.(); const mt = m.material as THREE.MeshBasicMaterial | undefined; mt?.map?.dispose(); mt?.dispose?.(); }); }
    const room = new THREE.Group(); office = room; room.position.copy(OFF); scene.add(room); officePick.length = 0; crew = []; route = []; codes = []; steam = [];
    const desks: (It | null)[] = [...items.slice(-7), null]; // the last desk waits for a new task
    const cols = Math.min(4, desks.length), rows = Math.ceil(desks.length / cols), W = cols * 6 + 6, D = rows * 6 + 10;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ color: dark ? 0x0c141e : 0xeef1f5, roughness: 0.9 })); floor.rotation.x = -Math.PI / 2; room.add(floor);
    const fg = new THREE.GridHelper(Math.max(W, D), Math.max(W, D) / 2, dark ? 0x173246 : 0xd3dbe5, dark ? 0x10202d : 0xe0e6ee); fg.position.y = 0.02; room.add(fg);
    const wallM = new THREE.MeshStandardMaterial({ color: dark ? 0x101a26 : 0xf7f8fa, roughness: 0.9 });
    const back = new THREE.Mesh(new THREE.PlaneGeometry(W, 9), wallM); back.position.set(0, 4.5, -D / 2); room.add(back);
    const left = new THREE.Mesh(new THREE.PlaneGeometry(D, 9), wallM); left.position.set(-W / 2, 4.5, 0); left.rotation.y = Math.PI / 2; room.add(left);
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(W, 0.12), new THREE.MeshBasicMaterial({ color: 0xf2a93b })); strip.position.set(0, 8.6, -D / 2 + 0.02); room.add(strip);
    // the wall screen: what this office works on
    const ws = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(14, W - 4), 5.2), new THREE.MeshBasicMaterial({ map: screenTex([
      { t: c.title.slice(0, 90), f: '700 34px Inter, sans-serif', c: '#ffffff' },
      { t: (working ? t.now + ': ' + working : wall.q ? '› ' + wall.q : '').slice(0, 140), f: '500 24px Inter, sans-serif', c: '#ffd28a' },
      { t: (working ? t.working : wall.a).slice(0, 240), f: '400 22px Inter, sans-serif', c: '#bfe9f2' },
    ], 1024, 380) }));
    ws.position.set(0, 4.6, -D / 2 + 0.05); room.add(ws);
    desks.forEach((it, i) => {
      const r = Math.floor(i / cols), k = i % cols;
      const x = (k - (cols - 1) / 2) * 6, z = -D / 2 + 6 + r * 6;
      const desk = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.16, 1.7), new THREE.MeshStandardMaterial({ color: dark ? 0x1d2a38 : 0xffffff, roughness: 0.6 })); desk.position.set(x, 1.25, z); room.add(desk);
      for (const lx of [-1.5, 1.5]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.2, 1.5), new THREE.MeshStandardMaterial({ color: dark ? 0x2a3846 : 0xd8dee6 })); leg.position.set(x + lx, 0.62, z); room.add(leg); }
      const isWork = !it && !!working;
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 1.45), new THREE.MeshBasicMaterial({ map: screenTex(it ? [
        { t: (KI[it.kind] || '✦') + ' ' + (t['kd_' + it.kind] || ''), f: '600 26px Inter, sans-serif', c: '#ffd28a' },
        { t: it.title || '—', f: '700 32px Inter, sans-serif', c: '#ffffff' },
        { t: t.openR + ' →', f: '600 24px Inter, sans-serif', c: '#7fe6f5' },
      ] : [{ t: isWork ? '⚙ ' + t.working : '＋ ' + t.idle, f: '700 34px Inter, sans-serif', c: isWork ? '#ffd28a' : '#7fe6f5' }, { t: isWork ? working!.slice(0, 80) : t.taskO, f: '500 24px Inter, sans-serif', c: '#cfe9f0' }], 512, 320, '#0b1724', it ? '#57d3e6' : '#f2a93b') }));
      scr.position.set(x, 2.35, z - 0.55); room.add(scr);
      const bezel = new THREE.Mesh(new THREE.BoxGeometry(2.45, 1.6, 0.08), new THREE.MeshStandardMaterial({ color: 0x15181e })); bezel.position.set(x, 2.35, z - 0.6); room.add(bezel);
      if (it) { scr.userData = { kind: 'res', id: it.id, chat: c.id, title: it.title }; officePick.push(scr); }
      const a = agentMesh(isWork || !!it); a.g.position.set(x, 0, z + 1.35); room.add(a.g); // faces its monitor, like people at desks
      a.g.traverse((m) => { m.userData = { kind: it ? 'res' : 'agent', id: it?.id, chat: c.id, title: it?.title || '' }; }); officePick.push(...(a.g.children as THREE.Object3D[]));
      crew.push({ g: a.g, head: a.head, base: a.g.position.clone(), phase: Math.random() * 6, work: isWork || !!it, screen: isWork ? scr : undefined, arms: a.arms, tail: a.tail, title: it?.title });
      // a live «working» strip on the monitor (scrolling lines) and a status LED
      const code = codeTex(); codes.push(code);
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 0.32), new THREE.MeshBasicMaterial({ map: code, transparent: true, opacity: 0.85 })); strip.position.set(x, 1.8, z - 0.54); room.add(strip);
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 8), new THREE.MeshBasicMaterial({ color: it ? 0x4ad295 : isWork ? 0xf2a93b : 0x57d3e6 })); led.position.set(x + 1.1, 1.66, z - 0.54); room.add(led);
      route.push(new THREE.Vector3(x - 2.2, 0, z + 1.6));
    });
    // the corner: a coffee machine with steam, plants, a sofa — and one agent walking coffee → desks → the wall screen
    const cm = new THREE.Group(); cm.position.set(W / 2 - 1.6, 0, -D / 2 + 1.6); room.add(cm);
    const box = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.9, 0.9), new THREE.MeshStandardMaterial({ color: 0x2a2f38, metalness: 0.5, roughness: 0.3 })); box.position.y = 0.95; cm.add(box);
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.1, 0.22, 12), new THREE.MeshStandardMaterial({ color: 0xffffff })); cup.position.set(0, 0.95, 0.5); cm.add(cup);
    const cl = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 8), new THREE.MeshBasicMaterial({ color: 0xf2a93b })); cl.position.set(0.4, 1.6, 0.46); cm.add(cl);
    steam = [0, 1, 2].map((k) => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.4 })); m.position.set(0, 1.15 + k * 0.3, 0.5); m.userData.k = k; cm.add(m); return m; });
    for (const [px, pz] of [[-W / 2 + 1.2, -D / 2 + 1.2], [W / 2 - 1.2, D / 2 - 1.2], [-W / 2 + 1.2, D / 2 - 1.2]]) {
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.35, 0.7, 14), new THREE.MeshStandardMaterial({ color: 0xc9a27a })); pot.position.set(px, 0.35, pz); room.add(pot);
      for (let k = 0; k < 3; k++) { const lf = new THREE.Mesh(new THREE.SphereGeometry(0.55 - k * 0.1, 12, 10), new THREE.MeshStandardMaterial({ color: [0x3f8f4f, 0x4fa35e, 0x5cb86a][k] })); lf.position.set(px + (k - 1) * 0.2, 1.0 + k * 0.45, pz); room.add(lf); }
    }
    const sofa = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.7, 1.1), new THREE.MeshStandardMaterial({ color: 0x3b4a6b, roughness: 0.9 })); sofa.position.set(-W / 2 + 2.4, 0.35, D / 2 - 1.4); room.add(sofa);
    route = [cm.position.clone().add(new THREE.Vector3(-0.9, 0, 1.4)), ...route, new THREE.Vector3(0, 0, -D / 2 + 3)];
    const w = agentMesh(false); w.g.position.copy(route[0]); room.add(w.g); crew.push({ g: w.g, head: w.head, base: new THREE.Vector3(0, 0, 0), phase: 0, work: false, walk: true, arms: w.arms, tail: w.tail });
    officeT0 = performance.now(); bubbles = []; bubbleAcc = 1.5;
    // light for the room (the city's night light is too dim indoors)
    const lamp = new THREE.PointLight(0xfff1dc, dark ? 260 : 160, 60, 1.6); lamp.position.set(0, 9, 0); room.add(lamp);
    const fill = new THREE.PointLight(0x9fe8f5, dark ? 120 : 60, 50, 1.6); fill.position.set(-W / 3, 6, D / 3); room.add(fill);
    for (let k = 0; k < cols; k++) { const sh = new THREE.Mesh(new THREE.ConeGeometry(0.6, 0.5, 20, 1, true), new THREE.MeshBasicMaterial({ color: 0xffd28a, side: THREE.DoubleSide })); sh.position.set((k - (cols - 1) / 2) * 6, 7.2, 0); room.add(sh); }
    officeSize = { W, D };
  }
  let officeSize = { W: 20, D: 16 };
  const codeTex = () => {
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128; const x = cv.getContext('2d')!;
    for (let y = 4; y < 128; y += 9) { let px = 6; while (px < 240) { const w = 8 + Math.random() * 40; x.fillStyle = ['#57d3e6', '#f2a93b', '#8bd17c', '#cfd8e3'][Math.floor(Math.random() * 4)]; x.globalAlpha = 0.5 + Math.random() * 0.5; x.fillRect(px, y, w, 4); px += w + 6; } }
    const tx = new THREE.CanvasTexture(cv); tx.wrapT = THREE.RepeatWrapping; tx.repeat.set(1, 0.35); return tx;
  };
  const PH: Record<string, string[]> = {
    ru: ['Проверяю «{t}»', 'Улучшаю текст…', 'Считаю цифры', 'Готово ✓', '☕ Минутку', 'Ищу идеи…', 'Сверяю с памятью проекта', 'Отправил на холст', 'Ещё чуть-чуть…', 'Нашёл ошибку — правлю'],
    ua: ['Перевіряю «{t}»', 'Покращую текст…', 'Рахую цифри', 'Готово ✓', '☕ Хвилинку', 'Шукаю ідеї…', 'Звіряю з памʼяттю проєкту', 'Відправив на полотно', 'Ще трішки…', 'Знайшов помилку — виправляю'],
    en: ['Checking “{t}”', 'Polishing the text…', 'Crunching numbers', 'Done ✓', '☕ One sec', 'Looking for ideas…', 'Checking project memory', 'Sent to the canvas', 'Almost there…', 'Found a bug — fixing'],
  };
  const bubbleSprite = (text: string) => {
    const cv = document.createElement('canvas'); const x = cv.getContext('2d')!; x.font = '600 30px Inter, sans-serif';
    const w = Math.min(560, x.measureText(text).width + 44); cv.width = w; cv.height = 64; const y = cv.getContext('2d')!;
    y.fillStyle = 'rgba(255,255,255,.95)'; y.beginPath(); (y as any).roundRect ? (y as any).roundRect(2, 2, w - 4, 52, 22) : y.rect(2, 2, w - 4, 52); y.fill();
    y.fillStyle = '#10141c'; y.font = '600 30px Inter, sans-serif'; y.textBaseline = 'middle'; y.fillText(text, 22, 29);
    const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tx, transparent: true, depthTest: false })); sp.scale.set(w / 64, 1, 1); sp.renderOrder = 5; return sp;
  };
  function animOffice(tt: number, dt: number) {
    const since = (performance.now() - officeT0) / 1000, greet = since < 2.2 ? Math.sin(Math.min(1, since / 2.2) * Math.PI) : 0;
    for (const a of crew) {
      if (a.walk) {
        // walk the route: coffee → each desk → the wall screen → back
        const n = route.length, seg = (tt * 0.22) % n, i0 = Math.floor(seg), f = seg - i0, A = route[i0], Bp = route[(i0 + 1) % n];
        const pause = f < 0.25; const k = pause ? 0 : (f - 0.25) / 0.75;
        a.g.position.lerpVectors(A, Bp, k); a.g.position.y = pause ? 0 : Math.abs(Math.sin(tt * 9)) * 0.1;
        if (!pause) a.g.rotation.y = Math.atan2(-(Bp.x - A.x), -(Bp.z - A.z));
        if (a.arms) { a.arms[0].rotation.x = -0.3 + Math.sin(tt * 9) * (pause ? 0 : 0.5); a.arms[1].rotation.x = -0.3 - Math.sin(tt * 9) * (pause ? 0 : 0.5); }
        if (a.tail) a.tail.rotation.z = Math.sin(tt * 4) * 0.4;
        continue;
      }
      const sp = a.work ? 7 : 2;
      a.head.position.y = 2.05 + Math.sin(tt * sp + a.phase) * (a.work ? 0.05 : 0.025);
      a.head.rotation.z = Math.sin(tt * 1.3 + a.phase) * 0.08;
      a.head.rotation.y = greet * Math.PI * 0.85; // they turn to greet you when you come in
      if (a.arms) { const typ = a.work ? Math.sin(tt * 18 + a.phase) * 0.18 : Math.sin(tt * 1.5 + a.phase) * 0.05; a.arms[0].rotation.x = -1.1 + typ; a.arms[1].rotation.x = -1.1 - typ; }
      if (a.tail) a.tail.rotation.z = Math.sin(tt * 2 + a.phase) * 0.35;
      if (a.screen) (a.screen.material as THREE.MeshBasicMaterial).color.setScalar(0.75 + 0.25 * Math.sin(tt * 5));
    }
    for (const c of codes) c.offset.y = (c.offset.y + dt * 0.12) % 1;
    for (const m of steam) { const k = ((tt * 0.6 + m.userData.k / 3) % 1); m.position.y = 1.15 + k * 0.9; (m.material as THREE.MeshBasicMaterial).opacity = 0.45 * (1 - k); m.scale.setScalar(0.8 + k * 1.2); }
    // speech bubbles: what the agents are doing
    bubbleAcc -= dt;
    if (bubbleAcc <= 0 && office) {
      bubbleAcc = 2 + Math.random() * 2;
      const pool = crew.map((c, i) => i).filter((i) => !crew[i].walk && !bubbles.some((b) => b.a === i));
      if (pool.length) {
        const ai = pool[Math.floor(Math.random() * pool.length)], c = crew[ai], ph = PH[o.lang] || PH.en;
        const txt = ph[Math.floor(Math.random() * ph.length)].replace('{t}', (c.title || '').slice(0, 26) || '…');
        const sp = bubbleSprite(txt); sp.position.copy(c.g.position).add(new THREE.Vector3(0, 3.1, 0)); office.add(sp); bubbles.push({ sp, a: ai, until: tt + 3.2 });
      }
    }
    for (let i = bubbles.length - 1; i >= 0; i--) { const b = bubbles[i]; const left = b.until - tt; b.sp.position.y = 3.1 + Math.sin(tt * 2 + i) * 0.05; (b.sp.material as THREE.SpriteMaterial).opacity = Math.min(1, left * 2); if (left <= 0) { office?.remove(b.sp); b.sp.material.map?.dispose(); b.sp.material.dispose(); bubbles.splice(i, 1); } }
  }
  async function enterOffice(c: (typeof chats)[number], note?: { q: string; a: string }) {
    officeChat = c; ctl.autoRotate = false;
    const j = await (o.chatData ? o.chatData(c.id) : fetch('/api/ws/chat/' + c.id).then((r) => r.json())).catch(() => null);
    const msgs: any[] = j?.msgs || [];
    const items: It[] = msgs.filter((m) => m.role === 'assistant' && (m.site || m.doc || m.tool || m.image) && m.id).map((m) => ({ id: m.id, kind: m.site ? 'site' : m.tool ? 'tool' : m.doc ? 'doc' : 'image', title: (m.site?.title || m.tool?.title || m.doc?.title || '').slice(0, 70) }));
    const lu = [...msgs].reverse().find((m) => m.role === 'user'), la = [...msgs].reverse().find((m) => m.role === 'assistant');
    const clean = (x: string) => String(x || '').replace(/\[\[[^\]]*\]\]/g, '').replace(/📎 \S+ \S+/g, '').replace(/\s+/g, ' ').trim();
    buildOffice(c, items, { q: clean(lu?.content).slice(0, 140), a: clean(la?.content).slice(0, 240) });
    inOffice = true; tip.hidden = true;
    $('.c-hint').textContent = t.officeHint;
    const D = officeSize.D;
    fly = { p0: cam.position.clone(), p1: OFF.clone().add(new THREE.Vector3(officeSize.W * 0.18, 8 + D * 0.2, D / 2 + 6)), t0: ctl.target.clone(), t1: OFF.clone().add(new THREE.Vector3(0, 2, -1)), s: performance.now() };
    officePanel(c, items, msgs, note);
  }
  function officePanel(c: (typeof chats)[number], items: It[], msgs: any[], note?: { q: string; a: string }) {
    const back = el('button', 'c-sec2', t.back); back.type = 'button'; back.onclick = () => { leaveOffice(); chatPanel(c); flyTo(buildings.find((x) => x.c.id === c.id)!.mesh.position, 14); };
    const out = el('div'); out.style.cssText = 'display:grid;gap:6px';
    if (note) out.append(el('div', 'c-msg u', note.q), el('div', 'c-msg', note.a));
    const f = el('form', 'c-task'); const i = el('input'); i.placeholder = t.taskO; i.maxLength = 2000; const b = el('button', '', t.go); b.type = 'submit'; f.append(i, b);
    f.onsubmit = async (e) => {
      e.preventDefault(); const q = i.value.trim(); if (!q) { i.focus(); return; }
      i.value = ''; b.disabled = true;
      buildOffice(c, items, { q, a: '' }, q);
      out.replaceChildren(el('div', 'c-msg u', q), el('div', 'c-msg', '⚙ ' + t.working));
      const r = await o.askHere(q, c.id).catch(() => null);
      b.disabled = false;
      if (!alive || !inOffice) return;
      if (!r) { out.lastElementChild!.textContent = t.busy; buildOffice(c, items, { q, a: t.busy }); return; }
      out.lastElementChild!.textContent = r.text.slice(0, 600) || (r.title ? (KI[r.kind] || '') + ' ' + r.title : '');
      c.msgs += 2; if (r.kind) { c.results += 1; (c as any)[r.kind === 'image' ? 'img' : r.kind] = ((c as any)[r.kind === 'image' ? 'img' : r.kind] || 0) + 1; }
      enterOffice(c, { q, a: out.lastElementChild!.textContent || '' });
    };
    const lst = el('div', 'c-list');
    for (const it of [...items].reverse().slice(0, 12)) { const bt = el('button'); bt.type = 'button'; bt.append(el('span', '', (KI[it.kind] || '✦') + ' ' + (it.title || '—')), el('small', '', t.openR + ' →')); bt.onclick = () => { close(); o.openResult(c.id, it.id); }; lst.append(bt); }
    const chips = el('div', 'c-chips'); chips.append(el('span', '', nw(o.lang, 'agents', crew.length)), el('span', '', nw(o.lang, 'res', items.length)), el('span', '', nw(o.lang, 'msgs', c.msgs)));
    const ob = el('button', 'c-sec2', t.open + ' →'); ob.type = 'button'; ob.onclick = () => { close(); o.openChat(c.id); };
    const row = el('div', 'c-row'); row.append(back, ob);
    showPanel(t.office, c.title, [chips, f, out, el('div', 'c-sec', t.results), items.length ? lst : el('p', '', t.none), row]);
  }
  function leaveOffice() {
    if (!inOffice) return; inOffice = false; officeChat = null; $('.c-hint').textContent = t.hint;
    if (office) { scene.remove(office); office.traverse((ob) => { const m = ob as THREE.Mesh; m.geometry?.dispose?.(); const mt = m.material as THREE.MeshBasicMaterial | undefined; mt?.map?.dispose(); mt?.dispose?.(); }); office = null; }
    crew = []; officePick.length = 0;
  }

  // ---------- «How to read the city» + what needs the person now (04.12: the city must be useful at first glance)
  {
    const g = $('.c-guide'), gh = $<HTMLButtonElement>('.c-gh'), now = $('.c-now');
    const setMin = (m: boolean) => { g.classList.toggle('min', m); gh.setAttribute('aria-expanded', String(!m)); try { localStorage.setItem('vx_city_guide', m ? '0' : '1'); } catch { /* */ } };
    let stored: string | null = null; try { stored = localStorage.getItem('vx_city_guide'); } catch { /* */ }
    setMin(stored ? stored === '0' : innerWidth < 760);
    gh.onclick = () => setMin(!g.classList.contains('min'));
    const ICON: Record<string, string> = { err: '🔴', warn: '🟠', run: '🔵' }, ORDER = ['err', 'warn', 'run'];
    const hot = buildings.filter((b) => b.c.st && ORDER.includes(b.c.st)).sort((a, b) => ORDER.indexOf(a.c.st!) - ORDER.indexOf(b.c.st!)).slice(0, 4);
    if (hot.length) for (const b of hot) { const bt = el('button'); bt.type = 'button'; bt.append(el('span', '', ICON[b.c.st!]), el('span', '', b.c.title.slice(0, 46)), ...(b.c.tk && b.c.tk.title.slice(0, 20) !== b.c.title.slice(0, 20) ? [el('small', '', '· ' + b.c.tk.title.slice(0, 30))] : [])); bt.onclick = () => { flyTo(b.mesh.position, 14); chatPanel(b.c); }; now.append(bt); }
    else { now.append(el('p', '', t.calm)); const nb = el('button', '', t.newT); nb.type = 'button'; nb.onclick = () => { flyTo(new THREE.Vector3(0, hqH / 2, 0), 22); hqPanel(); setTimeout(() => pb.querySelector<HTMLInputElement>('.c-task input')?.focus(), 400); }; now.append(nb); }
  }

  // ---------- 08.12 (Dmitry: «хотелось бы чтоб этот город разрастался, было взаимодействие с ним, при этом полезно»).
  // 1) Growth you can see: floors that appeared or got new results since the last visit rise out of the ground with
  //    sparks after the fly-in, and a note says how much the city grew. 2) Construction sites: Vax's next useful steps
  //    for the person's real projects (a site for a business that has none, its first requests, online payment, auto
  //    replies, a project with talks but no finished result yet) stand in their districts as blueprint holograms with a
  //    crane. A tap says what it gives and «Build»: Vax starts that work in a chat. Done work is a new floor next visit.
  {
    const GT: Record<string, Record<string, string>> = {
      ru: { grew: 'С прошлого визита город вырос', fl: 'этаж|этажа|этажей', rs: 'результат|результата|результатов', plan: '🏗 Что построить дальше', build: 'Построить', later: 'Позже', site: 'Сайт для «{n}»', siteW: 'У бизнеса ещё нет своей страницы — клиенты не находят его в поиске и на карте. Vax соберёт сайт с записью и заявками.', lead: 'Первые заявки для «{n}»', leadW: 'Сайт есть, а заявок пока нет. Vax подберёт, где вас ищут, и подготовит тексты и шаги на эту неделю.', leadQ: 'Помоги получить первые заявки для «{n}»: где нас ищут клиенты, что разместить и тексты — план на эту неделю', pay: 'Оплата онлайн для «{n}»', payW: 'Заявки уже идут — пусть клиенты платят сразу на сайте. Откроется настройка оплаты.', auto: 'Автоответы для «{n}»', autoW: 'Деньги уже приходят. Vax настроит ответы клиентам за вас, чтобы ни одна заявка не ждала.', autoQ: 'Настрой для «{n}» автоответы клиентам: первое сообщение, ответы на частые вопросы и напоминания', fin: 'Довести «{n}» до результата', finW: 'Разговоры есть, а готового результата ещё нет. Vax посмотрит, что осталось, и сделает первый шаг.', finQ: 'Посмотри проект «{n}»: что уже обсудили, что осталось до готового результата — и сделай первый шаг', first: 'Заложить первый район', firstW: 'Опишите своё дело или задачу — появится первый район города.', gives: 'Что это даст', starts: 'Vax начинает стройку — откроется разговор.' },
      ua: { grew: 'З минулого візиту місто виросло', fl: 'поверх|поверхи|поверхів', rs: 'результат|результати|результатів', plan: '🏗 Що збудувати далі', build: 'Збудувати', later: 'Пізніше', site: 'Сайт для «{n}»', siteW: 'У бізнесу ще немає своєї сторінки — клієнти не знаходять його в пошуку й на мапі. Vax збере сайт із записом і заявками.', lead: 'Перші заявки для «{n}»', leadW: 'Сайт є, а заявок поки немає. Vax підбере, де вас шукають, і підготує тексти й кроки на цей тиждень.', leadQ: 'Допоможи отримати перші заявки для «{n}»: де нас шукають клієнти, що розмістити й тексти — план на цей тиждень', pay: 'Оплата онлайн для «{n}»', payW: 'Заявки вже йдуть — нехай клієнти платять одразу на сайті. Відкриється налаштування оплати.', auto: 'Автовідповіді для «{n}»', autoW: 'Гроші вже приходять. Vax налаштує відповіді клієнтам за вас, щоб жодна заявка не чекала.', autoQ: 'Налаштуй для «{n}» автовідповіді клієнтам: перше повідомлення, відповіді на часті питання й нагадування', fin: 'Довести «{n}» до результату', finW: 'Розмови є, а готового результату ще немає. Vax подивиться, що лишилось, і зробить перший крок.', finQ: 'Подивись проєкт «{n}»: що вже обговорили, що лишилось до готового результату — і зроби перший крок', first: 'Закласти перший район', firstW: 'Опишіть свою справу чи задачу — з’явиться перший район міста.', gives: 'Що це дасть', starts: 'Vax починає будівництво — відкриється розмова.' },
      en: { grew: 'Since your last visit the city grew', fl: 'floor|floors', rs: 'result|results', plan: '🏗 What to build next', build: 'Build', later: 'Later', site: 'A site for «{n}»', siteW: 'The business has no page yet — clients cannot find it in search or on the map. Vax builds a site with booking and requests.', lead: 'First requests for «{n}»', leadW: 'The site is live but no requests yet. Vax finds where people look for you and prepares texts and steps for this week.', leadQ: 'Help me get the first requests for «{n}»: where clients look for us, what to post and the texts — a plan for this week', pay: 'Online payment for «{n}»', payW: 'Requests are coming — let clients pay right on the site. Payment setup opens.', auto: 'Auto replies for «{n}»', autoW: 'Money is coming in. Vax sets up replies to clients for you, so no request waits.', autoQ: 'Set up auto replies to clients for «{n}»: the first message, answers to common questions and reminders', fin: 'Bring «{n}» to a result', finW: 'There are talks but no finished result yet. Vax looks at what is left and takes the first step.', finQ: 'Look at the project «{n}»: what we discussed, what is left to a finished result — and take the first step', first: 'Lay the first district', firstW: 'Describe your business or task — the first district of the city appears.', gives: 'What it gives', starts: 'Vax starts building — a chat opens.' },
    };
    const gt = GT[o.lang] || GT.en;
    const plw = (n: number, f: string) => { const a = f.split('|'); if (a.length === 2) return `${n} ${n === 1 ? a[0] : a[1]}`; const m = n % 100, k = m % 10; return `${n} ${m > 10 && m < 20 ? a[2] : k === 1 ? a[0] : k >= 2 && k <= 4 ? a[1] : a[2]}`; };

    // 1) growth since the last visit (per account: the chat ids and their results, kept in this browser)
    type Seen = Record<string, number>;
    let seen: Seen | null = null; try { seen = JSON.parse(localStorage.getItem('vx_city_seen') || 'null'); } catch { /* */ }
    const now: Seen = {}; for (const c of chats) now[c.id] = c.results;
    try { localStorage.setItem('vx_city_seen', JSON.stringify(now)); } catch { /* */ }
    if (seen && !calm) {
      const fresh = buildings.filter((b) => !(String(b.c.id) in seen!));
      const lit = buildings.filter((b) => String(b.c.id) in seen! && b.c.results > (seen![b.c.id] || 0));
      const newRes = fresh.reduce((a, b) => a + b.c.results, 0) + lit.reduce((a, b) => a + b.c.results - (seen![b.c.id] || 0), 0);
      if (fresh.length || newRes) {
        // the new floors wait flat on their tower, then rise one after another
        const rise = fresh.slice(-24).map((b) => { const h = (b.mesh.geometry as THREE.BoxGeometry).parameters.height, y = b.mesh.position.y; b.mesh.scale.y = 0.001; b.mesh.position.y = y - h / 2; return { b, h, y }; });
        const t0 = performance.now() + (calm ? 300 : 3900);
        life.push(() => {
          const tn = performance.now();
          rise.forEach((r, i) => { const k = Math.min(1, Math.max(0, (tn - t0 - i * 260) / 900)); if (k <= 0 || r.b.mesh.scale.y >= 1) return; const e = 1 - Math.pow(1 - k, 3); r.b.mesh.scale.y = Math.max(0.001, e); r.b.mesh.position.y = r.y - r.h / 2 + (r.h * e) / 2; if (k >= 1 && !r.b.mesh.userData.risen) { r.b.mesh.userData.risen = 1; burst(r.b.mesh.position.clone().setY(r.y + r.h / 2 + 0.6), 0xffd28a); } });
        });
        lit.forEach((b, i) => setTimeout(() => alive && burst(b.mesh.position.clone().setY(b.mesh.position.y + 1), 0x7fe6f5), 4200 + i * 300));
        setTimeout(() => {
          if (!alive) return;
          const toast = el('div', 'c-unl c-glass'); const parts = [fresh.length ? '+' + plw(fresh.length, gt.fl) : '', newRes ? '+' + plw(newRes, gt.rs) : ''].filter(Boolean).join(' · ');
          toast.innerHTML = `<small>${esc(gt.grew)}</small><b>${esc(parts)}</b>`; d.append(toast);
          setTimeout(() => toast.classList.add('out'), 4200); setTimeout(() => toast.remove(), 5000);
        }, 3900 + Math.min(24, fresh.length) * 260 + 400);
      }
    }

    // 2) construction sites: the next useful steps, at most three, each in its own district
    type Site = { key: string; title: string; why: string; pid: number | null; act: () => void };
    const sites: Site[] = [];
    const f = (s: string, n: string) => s.replace('{n}', n.slice(0, 40));
    let later: string[] = []; try { later = JSON.parse(localStorage.getItem('vx_city_later') || '[]'); } catch { /* */ }
    const go = (fn: () => void) => () => { close(); fn(); };
    for (const b of o.data.biz || []) {
      const a = b.ach; if (!a) continue;
      const n = b.name || projects.find((p) => p.id === b.project)?.name || '';
      if (!a.site) sites.push({ key: 'site' + b.project, title: f(gt.site, n), why: gt.siteW, pid: b.project, act: go(() => o.openProject(b.project, 'site')) });
      else if (!a.lead) sites.push({ key: 'lead' + b.project, title: f(gt.lead, n), why: gt.leadW, pid: b.project, act: go(() => o.task(f(gt.leadQ, n), null, b.project)) });
      else if (!a.paid) sites.push({ key: 'pay' + b.project, title: f(gt.pay, n), why: gt.payW, pid: b.project, act: go(() => o.openProject(b.project, 'pay')) });
      else if (!a.auto) sites.push({ key: 'auto' + b.project, title: f(gt.auto, n), why: gt.autoW, pid: b.project, act: go(() => o.task(f(gt.autoQ, n), null, b.project)) });
    }
    for (const p of projects) {
      const list = chats.filter((c) => c.project === p.id);
      if (list.length && !list.some((c) => c.results) && !sites.some((s) => s.pid === p.id)) sites.push({ key: 'fin' + p.id, title: f(gt.fin, p.name), why: gt.finW, pid: p.id, act: go(() => o.task(f(gt.finQ, p.name), null, p.id)) });
    }
    if (!projects.length) sites.push({ key: 'first', title: gt.first, why: gt.firstW, pid: null, act: () => { flyTo(new THREE.Vector3(0, hqH / 2, 0), 22); hqPanel(); setTimeout(() => pb.querySelector<HTMLInputElement>('.c-task input')?.focus(), 400); } });
    const show = sites.filter((s, i) => !later.includes(s.key) && sites.findIndex((x) => x.title === s.title) === i).slice(0, 3);
    const sitePanel = (s: Site, holo: { fill: number }) => {
      const bb = el('button', 'c-pri', '🏗 ' + gt.build); bb.type = 'button';
      bb.onclick = () => { holo.fill = 1; mus.blip(); const n = el('div', 'c-msg', gt.starts); pb.append(n); setTimeout(s.act, 900); };
      const lb = el('button', 'c-sec2', gt.later); lb.type = 'button';
      lb.onclick = () => { later.push(s.key); try { localStorage.setItem('vx_city_later', JSON.stringify(later.slice(-30))); } catch { /* */ } pan.hidden = true; };
      const row = el('div', 'c-row'); row.append(bb, lb);
      showPanel(gt.plan, s.title, [el('div', 'c-sec', gt.gives), el('div', 'c-msg', s.why), row]);
    };
    const holoMat = () => new THREE.MeshBasicMaterial({ color: 0x57d3e6, transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending });
    show.forEach((s, i) => {
      const pl = plates.find((p) => p.pid === s.pid);
      // beside the district, on the side facing the HQ; without a district — in front of the HQ
      const base = pl ? pl.center.clone().multiplyScalar(1 - 7 / Math.max(8, pl.center.length())) : new THREE.Vector3(-7, 0, 7 + i * 5);
      const side = new THREE.Vector3(-base.z, 0, base.x).normalize().multiplyScalar(pl ? 5.5 : 0);
      const at = base.add(side); at.y = 0;
      const g = new THREE.Group(); g.position.copy(at); scene.add(g);
      const h = 7, w = 3.4, holo = { fill: 0.12 };
      const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), holoMat()); box.position.y = h / 2; g.add(box);
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(w, h, w)), new THREE.LineBasicMaterial({ color: 0x7fe6f5, transparent: true, opacity: 0.85 })); edges.position.y = h / 2; g.add(edges);
      // floor lines of the blueprint
      for (let y = 1; y < h; y += 1) { const fl = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(w, w)), new THREE.LineBasicMaterial({ color: 0x7fe6f5, transparent: true, opacity: 0.25 })); fl.rotation.x = -Math.PI / 2; fl.position.y = y; g.add(fl); }
      // the part already «built»: a solid block that grows as the work goes
      const solid = new THREE.Mesh(new THREE.BoxGeometry(w * 0.96, 1, w * 0.96), new THREE.MeshStandardMaterial({ color: 0x2a3350, emissive: 0x57d3e6, emissiveIntensity: 0.35, metalness: 0.6, roughness: 0.3 })); g.add(solid);
      // a scanning ring that climbs the blueprint
      const scan = new THREE.Mesh(new THREE.RingGeometry(w * 0.72, w * 0.78, 4, 1, Math.PI / 4), new THREE.MeshBasicMaterial({ color: 0xbff6ff, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending })); scan.rotation.x = -Math.PI / 2; g.add(scan);
      // a tower crane: mast, jib and a hook that swings
      const cm = new THREE.MeshStandardMaterial({ color: 0xf2a93b, emissive: 0xf2a93b, emissiveIntensity: 0.35, metalness: 0.5, roughness: 0.4 });
      const mast = new THREE.Mesh(new THREE.BoxGeometry(0.35, h + 3, 0.35), cm); mast.position.set(w * 0.9, (h + 3) / 2, 0); g.add(mast);
      const jib = new THREE.Group(); jib.position.set(w * 0.9, h + 3, 0); g.add(jib);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(7, 0.28, 0.28), cm); arm.position.x = -2.2; jib.add(arm);
      const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 3, 4), new THREE.MeshBasicMaterial({ color: 0xcfd8e3 })); cable.position.set(-4.4, -1.5, 0); jib.add(cable);
      const hook = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.5, 0.6), new THREE.MeshBasicMaterial({ color: 0xffd28a })); hook.position.set(-4.4, -3.1, 0); jib.add(hook);
      const ph = i * 1.7;
      let shown = 0.12;
      life.push((tt, dt) => {
        jib.rotation.y = Math.sin(tt * 0.35 + ph) * 0.9;
        shown += (holo.fill - shown) * Math.min(1, dt * 1.6);
        const sh = Math.max(0.3, h * shown); solid.scale.y = sh; solid.position.y = sh / 2;
        scan.position.y = sh + ((tt * 1.6 + ph) % (h - sh + 0.01));
        (box.material as THREE.MeshBasicMaterial).opacity = 0.12 + 0.06 * Math.sin(tt * 2 + ph);
      });
      for (const m of [box, solid, mast]) { m.userData = { kind: 'site', i }; pickables.push(m); }
      mkLabel(`🏗 ${esc(s.title)}<small>${esc(gt.build)} →</small>`, new THREE.Vector3(at.x, h + 4.6, at.z), 'site', () => { flyTo(new THREE.Vector3(at.x, h / 2, at.z), 18); sitePanel(s, holo); });
      (s as Site & { holo?: { fill: number }; at?: THREE.Vector3 }).holo = holo; (s as Site & { at?: THREE.Vector3 }).at = at;
    });
    siteClick = (i: number) => { const s = show[i] as Site & { holo: { fill: number }; at: THREE.Vector3 }; if (!s) return; flyTo(new THREE.Vector3(s.at.x, 3.5, s.at.z), 18); sitePanel(s, s.holo); };
    // the same plan in the guide, under «what needs you now»
    if (show.length) {
      const nowBox = $('.c-now'); nowBox.append(el('div', 'c-sec', gt.plan));
      show.forEach((s, i) => { const bt = el('button'); bt.type = 'button'; bt.append(el('span', '', '🏗'), el('span', '', s.title.slice(0, 46))); bt.onclick = () => siteClick(i); nowBox.append(bt); });
    }
  }

  // ---------- Viewing mode (04.12): everything but the city disappears, the camera glides on its own — for bloggers,
  // ads, or just to enjoy. Any tap, any key or Esc brings everything back.
  let clean = false, cleanT0 = 0, hintTm = 0;
  const camGoal = new THREE.Vector3(), lookAt = new THREE.Vector3(), lookGoal = new THREE.Vector3();
  const stops = [new THREE.Vector3(0, hqH * 0.45, 0), ...plates.map((p) => p.center.clone().setY(2))];
  const enterClean = () => {
    if (clean) return; leaveOffice(); clean = true; fly = null; pan.hidden = true; tip.hidden = true;
    ctl.enabled = false; lookAt.copy(ctl.target); cleanT0 = performance.now() - 4000;
    d.classList.add('clean', 'vxhint'); clearTimeout(hintTm); hintTm = window.setTimeout(() => d.classList.remove('vxhint'), 2600);
    if (musOn) mus.setOn(true);
  };
  const exitClean = () => {
    if (!clean) return; clean = false; d.classList.remove('clean', 'vxhint'); clearTimeout(hintTm);
    ctl.target.copy(lookAt); ctl.enabled = true; ctl.update();
    fly = { p0: cam.position.clone(), p1: home.pos.clone(), t0: lookAt.clone(), t1: home.tgt.clone(), s: performance.now() }; ctl.autoRotate = true;
  };
  $<HTMLButtonElement>('.c-view').onclick = (e) => { e.stopPropagation(); enterClean(); };
  // 08.12 (Dmitry: «Vax в Оке ничего не видит»): the call gets what the Eye shows — every district and building with its
  // state — and can fly the camera itself (show_in_city), so «что горит?» and «покажи кофейню» really work.
  const citySummary = () => {
    const stName: Record<string, string> = { err: 'ERROR', warn: 'needs attention', run: 'in progress', ok: 'ok' };
    const lines: string[] = [];
    const bad = chats.filter((c) => c.st === 'err' || c.st === 'warn');
    lines.push(`City: ${projects.length} projects, ${chats.length} chats, ${total} results. Needs attention: ${bad.length ? bad.map((c) => `«${c.title.slice(0, 50)}» (${stName[c.st!]})`).join(', ') : 'nothing'}.`);
    for (const b of (o.data.biz || [])) { const probs = b.objs.filter((x) => x.st === 'err' || x.st === 'warn'); lines.push(`Business «${b.name}»: ${b.objs.map((x) => `${x.label} (${stName[x.st] || x.st})`).join(', ')}${probs.length ? '' : ' — all fine'}.`); }
    for (const p of projects.slice(0, 20)) { const cs = chats.filter((c) => c.project === p.id); lines.push(`Project «${p.name}»: ${cs.map((c) => `${c.title.slice(0, 40)}${c.results ? ` [${c.results} results]` : ''}${c.st && c.st !== 'ok' ? ` [${stName[c.st]}]` : ''}`).slice(0, 8).join('; ') || 'empty'}`); }
    const loose = chats.filter((c) => !c.project).slice(0, 12); if (loose.length) lines.push(`Chats without a project: ${loose.map((c) => c.title.slice(0, 40)).join('; ')}`);
    return lines.join('\n').slice(0, 3500);
  };
  const showIn = (raw: string) => {
    const q = raw.trim().toLowerCase(); if (!q) return 'nothing asked';
    if (/^(fix|problem|attention|err|ошиб|проблем|горит|внимани)/.test(q)) {
      for (const want of ['err', 'warn']) {
        const k = bizKiosks.find((x) => x.st === want); if (k) { flyTo(k.mesh.position, 12); bizPanel(k.mesh.userData.pid, k.mesh.userData.ob); return 'shown the first problem'; }
        const b = buildings.find((x) => x.c.st === want); if (b) { flyTo(b.mesh.position, 14); chatPanel(b.c); return `shown «${b.c.title}»`; }
      }
      return 'no problems in the city';
    }
    const b = buildings.find((x) => x.c.title.toLowerCase().includes(q)) || buildings.find((x) => q.split(/\s+/).filter((w) => w.length > 3).some((w) => x.c.title.toLowerCase().includes(w)));
    if (b) { flyTo(b.mesh.position, 14); chatPanel(b.c); return `shown the building «${b.c.title}»`; }
    const p = groups.find((g) => g.name.toLowerCase().includes(q)) || groups.find((g) => q.split(/\s+/).filter((w) => w.length > 3).some((w) => g.name.toLowerCase().includes(w)));
    if (p) { const pl = plates.find((x) => x.pid === p.pid)!; flyTo(pl.center, 26); projPanel(p.pid); return `shown the district «${p.name}»`; }
    return 'not found in the city';
  };
  d.querySelector<HTMLButtonElement>('.c-live')?.addEventListener('click', () => o.live?.({ summary: citySummary(), show: showIn }));
  d.addEventListener('pointerdown', (e) => { if (clean) { e.preventDefault(); e.stopPropagation(); exitClean(); } }, true);
  d.addEventListener('keydown', (e) => { if (clean) { e.preventDefault(); e.stopPropagation(); exitClean(); } }, true);
  let frame = 0;
  const glide = (now: number) => {
    const ct = (now - cleanT0) / 1000, a = ct * 0.055 + 0.8;
    const r = span * (0.55 + 0.25 * (0.5 + 0.5 * Math.sin(ct * 0.043)));
    const y = span * (0.12 + 0.22 * (0.5 + 0.5 * Math.sin(ct * 0.029 + 1.3)));
    camGoal.set(Math.cos(a) * r, y, Math.sin(a) * r);
    cam.position.lerp(camGoal, 0.012);
    lookGoal.copy(stops[Math.floor(ct / 11) % stops.length]);
    lookAt.lerp(lookGoal, 0.008); cam.lookAt(lookAt);
  };

  // ---------- loop
  const v = new THREE.Vector3(), t0 = performance.now(); let lastT = t0;
  const loop = (now: number) => {
    if (!alive) return;
    const tt = (now - t0) / 1000, dt = Math.min(0.05, (now - lastT) / 1000); lastT = now;
    if (!inOffice) for (const f of life) f(tt, dt);
    if (fly) {
      const k = Math.min(1, (now - fly.s) / (fly.d || 1100)), e = fly.d ? (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2) : 1 - Math.pow(1 - k, 3);
      if (fly.d) { // the intro orbits: angle, radius and height glide separately, so the camera sweeps round instead of a straight line
        const a0 = Math.atan2(fly.p0.z, fly.p0.x), a1 = Math.atan2(fly.p1.z, fly.p1.x), r0 = Math.hypot(fly.p0.x, fly.p0.z), r1 = Math.hypot(fly.p1.x, fly.p1.z), a = a0 + Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0)) * e, rr = r0 + (r1 - r0) * e;
        cam.position.set(Math.cos(a) * rr, fly.p0.y + (fly.p1.y - fly.p0.y) * e, Math.sin(a) * rr);
      } else cam.position.lerpVectors(fly.p0, fly.p1, e);
      ctl.target.lerpVectors(fly.t0, fly.t1, e); if (k >= 1) { const intro = !!fly.d; fly = null; if (intro) celebrateNow(); }
    }
    if (clean) glide(now); else ctl.update();
    skyMesh.position.copy(cam.position); // the sky is always around the eye: the horizon glow stays on the horizon
    rings.forEach((r, i) => { r.rotation.z = tt * (0.3 + i * 0.25) * (i % 2 ? -1 : 1); r.position.y = hqH * (0.45 + i * 0.2) + Math.sin(tt * 1.2 + i) * 0.3; });
    crown.rotation.y = tt * 0.8; crown.position.y = hqH + 1.8 + Math.sin(tt * 1.5) * 0.25;
    for (const b of beacons) (b.material as THREE.MeshBasicMaterial).opacity = 0.55 + 0.45 * Math.sin(tt * 3 + b.userData.blink), (b.material as THREE.MeshBasicMaterial).transparent = true;
    for (const a of agents) { const u = (a.o + tt * a.s) % 2, p = a.path(u > 1 ? 2 - u : u); a.m.position.copy(p); }
    if (inOffice) animOffice(tt, dt);
    bloom.strength = inOffice ? 0.28 : (dusk ? 0.7 : 0.95);
    composer.render();
    // labels follow their places on screen
    const w = d.clientWidth, h = d.clientHeight;
    // 04.12: labels no longer pile on each other — the headquarters first, then the nearest; one that would cover an
    // already placed label fades out until the camera turns (hover the quarter to see it again).
    const placed: number[][] = [], vis: { L: (typeof labels)[number]; x: number; y: number; z: number }[] = [];
    for (const L of labels) { v.copy(L.pos).project(cam); const on = !inOffice && v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1; L.el.style.display = on ? '' : 'none'; if (on) vis.push({ L, x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h, z: v.z }); }
    vis.sort((a, b) => (b.L.el.classList.contains('hq') ? 1 : 0) - (a.L.el.classList.contains('hq') ? 1 : 0) || a.z - b.z);
    for (const o of vis) {
      const e = o.L.el as HTMLElement & { _w?: number; _h?: number };
      if (!e._w || frame % 60 === 0) { e._w = e.offsetWidth; e._h = e.offsetHeight; }
      const r = [o.x - e._w! / 2, o.y - e._h!, o.x + e._w! / 2, o.y];
      const hit = placed.some((q) => r[0] < q[2] + 4 && r[2] > q[0] - 4 && r[1] < q[3] + 2 && r[3] > q[1] - 2);
      if (!hit) placed.push(r);
      e.style.opacity = hit ? '0' : ''; e.style.pointerEvents = hit ? 'none' : '';
      e.style.transform = `translate(${o.x}px, ${o.y}px) translate(-50%,-100%)`;
    }
    frame++;
    requestAnimationFrame(loop);
  };
  // 05.12: shaders of districts out of view were compiled on the first turn of the camera (a 1 s jerk). Compile them all
  // once now, while «Loading» is on screen; the city then turns smoothly. Debug: window.__vxCity = the renderer.
  const start = () => { if (!alive) return; d.querySelector('.c-load')?.remove(); requestAnimationFrame(loop); };
  (window as any).__vxCity = renderer;
  requestAnimationFrame(() => { try { renderer.setRenderTarget(composer.renderTarget1); renderer.compile(scene, cam); } catch { /* the first frame compiles instead */ } finally { renderer.setRenderTarget(null); } start(); }); // compiled for the composer's target (linear, no tone mapping) — the one the scene is really drawn into

  function close() {
    if (!alive) return; alive = false; mus.stop(); ro.disconnect(); ctl.dispose();
    scene.traverse((ob) => { const m = ob as THREE.Mesh; m.geometry?.dispose?.(); const mt = m.material as THREE.Material | THREE.Material[] | undefined; (Array.isArray(mt) ? mt : mt ? [mt] : []).forEach((x) => { (x as THREE.MeshStandardMaterial).emissiveMap?.dispose(); x.dispose(); }); });
    composer.dispose(); renderer.dispose();
    if (d.open) d.close(); d.remove();
  }
  $('.c-x').onclick = close; d.addEventListener('cancel', (e) => { e.preventDefault(); if (clean) { exitClean(); return; } close(); });
}
