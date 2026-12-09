// «Привет, VAXO» (Decision 69, 20.11): a hands-free conversation that looks and sounds like a personal Jarvis.
// Full screen, a living core (or Vax the raccoon) that breathes while listening, gathers while thinking and pulses with
// the voice; live captions; a side column with what VAXO is doing right now; camera optional (each question then
// carries a photo). Speech → text: /api/stt (Whisper). Text → speech: /api/tts (live Google voices), else the browser.
import { speak, stopSpeak, canSpeak, speakable } from './voice';
import { createVaxVideo } from './vaxvideo';
import { createVaxParticles, EMOTIONS, type Emotion } from './vaxparticles';
import { createSpeaker, makeCtx, takePhrases, loadPcm, FILLERS, OPENER_MAX, type Speaker } from './voiceplay';

type Reply = { text: string; made?: string } | null;
// What the voice screen shows about the chat it was opened from (20.11, Dmitry: the same information as the normal screen,
// only drawn like a futuristic control panel; each chat and project has its own).
export type Hud = {
  title?: () => string; crumb?: () => string;
  canvas?: () => Node | null; // a copy of this chat's canvas
  stats?: () => [string, string][];
  feed?: () => { role: string; text: string }[];
  /** VAX Core-1: the real server task of this chat (running, or the last one) with its steps already in words. */
  taskNow?: (running: boolean) => Promise<{ title: string; status: string; steps: { label: string; s: string }[] } | null>;
  nav?: () => { head: string; items: { label: string; on?: boolean; go: () => Promise<void> | void }[] } | null;
  mount?: (holder: HTMLElement) => (() => void) | null; // the REAL canvas moves into the panel (works: open, edit, click)
  go?: (name: string) => Promise<boolean>; // «открой чат …» / «перейди в проект …»
  fresh?: () => void; // «новый разговор»
  vocab?: () => string;
  city?: () => void; // «покажи город» — the all-seeing eye // names of chats and projects: helps speech recognition hear «открой чат …» right
};
type Ask = (q: string) => Promise<Reply>;
const T: Record<string, Record<string, string>> = {
  ru: { lmA: '🎙 Слушаю всегда', lmT: '👆 Слушаю по нажатию', lmTip: 'Нажмите на ядро или енота и говорите', far: 'Слышу разговор вдалеке — жду вас у микрофона', typeP: 'Напишите или скажите задачу…', again: '↻ Повтори', shorter: 'Короче', more: 'Подробнее', nextQ: 'Что дальше?', shorterQ: 'Скажи то же самое короче, в 2 предложениях', moreQ: 'Расскажи подробнее и сделай результат на холсте', nextQ2: 'Что мне сделать дальше? Предложи следующий шаг и сделай его, если я соглашусь', rest: 'Остальное — на холсте.', cmdH: 'Голосовые команды', cmds: '«Покажи город»|«Открой чат …»|«Перейди в проект …»|«Новый разговор»|«Повтори»|«Короче» / «Подробнее»|«Включи енота» / «Включи ядро»|«Говори деловым голосом»|«Включи камеру»|«Пауза» · «Закрой голосовой режим»', ok: 'Готово.', noFind: 'Не нашёл такой чат или проект.', opened: 'Открыл.', bye: 'До связи.', coreH: 'Ядро VAXO', board: 'Холст', talkH: 'Разговор', emptyB: 'Холст этого разговора', emptyP: 'Скажите задачу — результат появится здесь, как в обычном режиме.', clockL: 'ru-RU', wake: '«VAXO» — я рядом', listen: 'Слушаю', hear: 'Слышу', think: 'Думаю', talk: 'Говорю', paused: 'Пауза', hint: 'Скажите задачу — например: «VAXO, подготовь поездку по Европе на неделю»', tap: 'Нажмите на ядро, чтобы перебить или поставить на паузу', side: 'VAXO делает сейчас', idle: 'Здесь появится, что я делаю', cam: 'Камера', camOff: 'Камера выкл.', face: 'Лицо', core: 'Ядро', vax: 'Енот Vax', live: 'Живой Vax', voice: 'Голос', end: 'Завершить', mic: 'Разрешите микрофон: значок у адреса сайта → Микрофон → Разрешить.', camErr: 'Камера недоступна — разрешите её у адреса сайта.', none: 'Не расслышал — повторите, пожалуйста.', s1: 'Понимаю задачу', s2: 'Работаю', s3: 'Готово', canvas: 'Результат — на холсте', v_vax: 'Vax', v_friendly: 'Дружелюбный', v_lively: 'Живой', v_calm: 'Деловой', v_warm: 'Тёплый ♀', v_soft: 'Мягкий ♀', fb: '🤖 Запасной голос браузера: живой голос сейчас недоступен', ackW: 'Принял, делаю.' },
  ua: { lmA: '🎙 Слухаю завжди', lmT: '👆 Слухаю за натисканням', lmTip: 'Натисніть на ядро чи єнота й говоріть', far: 'Чую розмову вдалині — чекаю вас біля мікрофона', typeP: 'Напишіть або скажіть завдання…', again: '↻ Повтори', shorter: 'Коротше', more: 'Детальніше', nextQ: 'Що далі?', shorterQ: 'Скажи те саме коротше, у 2 реченнях', moreQ: 'Розкажи детальніше й зроби результат на полотні', nextQ2: 'Що мені зробити далі? Запропонуй наступний крок і зроби його, якщо я погоджуся', rest: 'Решта — на полотні.', cmdH: 'Голосові команди', cmds: '«Покажи місто»|«Відкрий чат …»|«Перейди в проєкт …»|«Нова розмова»|«Повтори»|«Коротше» / «Детальніше»|«Увімкни єнота» / «Увімкни ядро»|«Говори діловим голосом»|«Увімкни камеру»|«Пауза» · «Закрий голосовий режим»', ok: 'Готово.', noFind: 'Не знайшов такий чат чи проєкт.', opened: 'Відкрив.', bye: 'На звʼязку.', coreH: 'Ядро VAXO', board: 'Полотно', talkH: 'Розмова', emptyB: 'Полотно цієї розмови', emptyP: 'Скажіть завдання — результат зʼявиться тут, як у звичайному режимі.', clockL: 'uk-UA', wake: '«VAXO» — я поруч', listen: 'Слухаю', hear: 'Чую', think: 'Думаю', talk: 'Говорю', paused: 'Пауза', hint: 'Скажіть завдання — наприклад: «VAXO, підготуй поїздку Європою на тиждень»', tap: 'Натисніть на ядро, щоб перебити або поставити на паузу', side: 'VAXO робить зараз', idle: 'Тут з’явиться, що я роблю', cam: 'Камера', camOff: 'Камера вимк.', face: 'Обличчя', core: 'Ядро', vax: 'Єнот Vax', live: 'Живий Vax', voice: 'Голос', end: 'Завершити', mic: 'Дозвольте мікрофон: значок біля адреси сайту → Мікрофон → Дозволити.', camErr: 'Камера недоступна — дозвольте її біля адреси сайту.', none: 'Не розчув — повторіть, будь ласка.', s1: 'Розумію завдання', s2: 'Працюю', s3: 'Готово', canvas: 'Результат — на полотні', v_vax: 'Vax', v_friendly: 'Дружній', v_lively: 'Жвавий', v_calm: 'Діловий', v_warm: 'Теплий ♀', v_soft: 'М’який ♀', fb: '🤖 Запасний голос браузера: живий голос зараз недоступний', ackW: 'Прийняв, роблю.' },
  en: { lmA: '🎙 Always listening', lmT: '👆 Listen on tap', lmTip: 'Tap the core or the raccoon and speak', far: 'I hear talk far away — waiting for you at the mic', typeP: 'Type or say a task…', again: '↻ Repeat', shorter: 'Shorter', more: 'More detail', nextQ: 'What next?', shorterQ: 'Say the same shorter, in 2 sentences', moreQ: 'Tell me more and make the result on the canvas', nextQ2: 'What should I do next? Suggest the next step and do it if I agree', rest: 'The rest is on the canvas.', cmdH: 'Voice commands', cmds: '“Show the city”|“Open chat …”|“Go to project …”|“New chat”|“Repeat”|“Shorter” / “More detail”|“Show the raccoon” / “Show the core”|“Use the business voice”|“Turn on the camera”|“Pause” · “Close voice mode”', ok: 'Done.', noFind: 'I did not find that chat or project.', opened: 'Opened.', bye: 'Talk soon.', coreH: 'VAXO core', board: 'Canvas', talkH: 'Conversation', emptyB: 'This chat’s canvas', emptyP: 'Say a task — the result appears here, just like in the normal view.', clockL: 'en-GB', wake: '«VAXO» — I am here', listen: 'Listening', hear: 'Hearing', think: 'Thinking', talk: 'Speaking', paused: 'Paused', hint: 'Say a task — e.g. “VAXO, plan me a week in Europe”', tap: 'Tap the core to interrupt or pause', side: 'VAXO is doing now', idle: 'What I am doing shows here', cam: 'Camera', camOff: 'Camera off', face: 'Face', core: 'Core', vax: 'Vax the raccoon', live: 'Live Vax', voice: 'Voice', end: 'End', mic: 'Allow the microphone: the icon next to the address → Microphone → Allow.', camErr: 'Camera unavailable — allow it next to the address.', none: 'I did not catch that — please repeat.', s1: 'Understanding the task', s2: 'Working', s3: 'Done', canvas: 'The result is on the Canvas', v_vax: 'Vax', v_friendly: 'Friendly', v_lively: 'Lively', v_calm: 'Business', v_warm: 'Warm ♀', v_soft: 'Soft ♀', fb: '🤖 Backup browser voice: the live voice is unavailable right now', ackW: 'On it.' },
};
const WORK: [RegExp, Record<string, string>][] = [
  [/сайт|лендинг|site|сторінк/i, { ru: 'Собираю сайт', ua: 'Збираю сайт', en: 'Building the site' }],
  [/поездк|путешеств|подорож|trip|travel|маршрут|отпуск/i, { ru: 'Строю маршрут и бюджет', ua: 'Будую маршрут і бюджет', en: 'Planning the route and budget' }],
  [/посчита|рассчита|порахуй|бюджет|calculat|budget|сколько|скільки/i, { ru: 'Считаю', ua: 'Рахую', en: 'Calculating' }],
  [/игр|гру|game|приложен|застосун|app/i, { ru: 'Пишу игру', ua: 'Пишу гру', en: 'Writing the game' }],
  [/найди|поищ|знайди|search|find|новост|курс|цен/i, { ru: 'Ищу в интернете', ua: 'Шукаю в інтернеті', en: 'Searching the web' }],
  [/.*/, { ru: 'Готовлю ответ', ua: 'Готую відповідь', en: 'Preparing the answer' }],
];
const CSS = `
.vxm{--bg:#05070b;--pan:rgba(14,17,24,.72);--ln:rgba(87,211,230,.16);--ln2:rgba(255,255,255,.07);--tx:#eef0f4;--mt:#8b93a3;--am:#f2a93b;--am2:#ffd28a;--cy:#57d3e6;--ok:#4ad295;
  position:fixed;inset:0;width:100vw;height:100vh;max-width:none;max-height:none;margin:0;border:0;padding:0;background:var(--bg);color:var(--tx);font:14.5px/1.5 Inter,system-ui,sans-serif;overflow:hidden}
.vxm[data-theme="light"]{--bg:#eef1f6;--pan:rgba(255,255,255,.78);--ln:rgba(20,120,140,.18);--ln2:rgba(10,20,40,.08);--tx:#10141c;--mt:#5d6576;--am:#d98a14;--am2:#b86e00;--cy:#0f9db3;--ok:#119a62}
.vxm::backdrop{background:#000}
.vxm .v-bg{position:absolute;inset:0;pointer-events:none;background:radial-gradient(1000px 700px at 18% 30%,color-mix(in srgb,var(--am) 13%,transparent),transparent 60%),radial-gradient(900px 600px at 80% 0%,color-mix(in srgb,var(--cy) 11%,transparent),transparent 60%)}
.vxm .v-bg::after{content:"";position:absolute;inset:0;background-image:linear-gradient(var(--ln2) 1px,transparent 1px),linear-gradient(90deg,var(--ln2) 1px,transparent 1px);background-size:44px 44px;mask-image:radial-gradient(ellipse at 50% 40%,#000 30%,transparent 80%)}
.vxm .v-in{position:relative;height:100%;display:grid;grid-template-columns:minmax(300px,1fr) minmax(0,1.45fr) minmax(250px,300px);grid-template-rows:auto minmax(0,1fr);gap:12px;padding:0 14px 14px}
.vxm .v-top{grid-column:1/-1;display:flex;align-items:center;gap:14px;padding:12px 4px 0}
.vxm .v-logo{font:800 19px Sora,Inter,sans-serif;letter-spacing:-.02em}.vxm .v-logo i{color:var(--am);font-style:normal}
.vxm .v-crumb{display:flex;gap:8px;align-items:baseline;min-width:0;flex:1}.vxm .v-crumb small{color:var(--mt);font-size:12px;white-space:nowrap}.vxm .v-crumb b{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.vxm .v-wake{font:600 11px ui-monospace,monospace;letter-spacing:.14em;text-transform:uppercase;color:var(--cy);display:flex;gap:8px;align-items:center;white-space:nowrap}
.vxm .v-wake i{width:7px;height:7px;border-radius:50%;background:var(--cy);box-shadow:0 0 10px var(--cy);animation:vxb 1.6s infinite}
@keyframes vxb{50%{opacity:.25}}
.vxm .v-clock{font:600 12px ui-monospace,monospace;color:var(--mt);white-space:nowrap}
.vxm .v-st{font:700 11px ui-monospace,monospace;letter-spacing:.12em;text-transform:uppercase;color:var(--am2);padding:5px 11px;border:1px solid color-mix(in srgb,var(--am) 45%,transparent);border-radius:999px;background:color-mix(in srgb,var(--am) 10%,transparent);white-space:nowrap}
.vxm .v-x{background:none;border:0;color:var(--mt);font-size:28px;cursor:pointer;line-height:1;padding:0 4px}
.vxm .v-pan{position:relative;min-height:0;border-radius:20px;background:var(--pan);border:1px solid var(--ln);backdrop-filter:blur(14px);box-shadow:0 20px 60px rgba(0,0,0,.25),inset 0 1px 0 rgba(255,255,255,.05);display:flex;flex-direction:column;overflow:hidden;animation:vxpan .6s cubic-bezier(.2,.8,.2,1) both}
.vxm .v-pan:nth-of-type(2){animation-delay:.08s}.vxm .v-pan:nth-of-type(3){animation-delay:.16s}
@keyframes vxpan{from{opacity:0;transform:translateY(16px) scale(.98)}}
.vxm .v-pan::before,.vxm .v-pan::after{content:"";position:absolute;width:16px;height:16px;border:2px solid var(--cy);opacity:.55;pointer-events:none}
.vxm .v-pan::before{left:8px;top:8px;border-right:0;border-bottom:0;border-radius:6px 0 0 0}.vxm .v-pan::after{right:8px;bottom:8px;border-left:0;border-top:0;border-radius:0 0 6px 0}
.vxm .v-pan h3{margin:0;padding:14px 18px 8px;font:600 11px ui-monospace,monospace;letter-spacing:.14em;text-transform:uppercase;color:var(--mt);display:flex;justify-content:space-between;gap:8px;align-items:center}
.vxm .v-pan h3 em{font-style:normal;color:var(--am2);letter-spacing:.06em;text-transform:none;font:600 12.5px Inter,sans-serif;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.vxm .v-core{grid-row:2;grid-column:1}.vxm .v-board{grid-row:2;grid-column:2}
.vxm .v-stage{position:relative;flex:1;display:grid;place-items:center;min-height:200px}
.vxm canvas{width:min(100%,62vh);aspect-ratio:1;cursor:pointer;position:relative;z-index:1}
.vxm .v-face{position:absolute;inset:0;display:grid;place-items:center;pointer-events:none;opacity:0;transition:.4s;z-index:2}
.vxm .v-face .v-pose{width:min(56%,30vh);transition:opacity .22s;will-change:transform;filter:drop-shadow(0 0 24px color-mix(in srgb,var(--cy) 60%,transparent)) drop-shadow(0 14px 34px color-mix(in srgb,var(--am) 40%,transparent)) saturate(1.1)}
.vxm .v-face .v-halo{position:absolute;width:min(78%,44vh);aspect-ratio:1;border-radius:50%;background:radial-gradient(circle,color-mix(in srgb,var(--am) 30%,transparent),color-mix(in srgb,var(--cy) 10%,transparent) 55%,transparent 70%);transform:scale(var(--h,1));transition:transform .08s}
.vxm .v-face::after{content:"";position:absolute;width:min(56%,30vh);aspect-ratio:1;border-radius:50%;background:repeating-linear-gradient(0deg,color-mix(in srgb,var(--cy) 16%,transparent) 0 2px,transparent 2px 5px);mix-blend-mode:screen;animation:vxscan 3s linear infinite;pointer-events:none}
.vxm .v-face .v-pose.v-gl{animation:vxglitch .25s steps(2) 1}
@keyframes vxglitch{50%{transform:translateX(3px) skewX(-4deg);filter:hue-rotate(40deg) drop-shadow(-4px 0 0 rgba(87,211,230,.7))}}
@keyframes vxscan{to{background-position:0 60px}}
.vxm .v-face .v-spark{position:absolute;inset:0;pointer-events:none}
.vxm .v-face .v-spark i{position:absolute;left:50%;top:50%;width:9px;height:9px;border-radius:50%;background:var(--am2);box-shadow:0 0 12px var(--am);animation:vxsp .9s ease-out forwards}
@keyframes vxsp{to{transform:translate(var(--x),var(--y)) scale(.2);opacity:0}}
.vxm[data-face="vax"] .v-face,.vxm[data-face="live"] .v-face{opacity:1}.vxm[data-face="live"] canvas:not(.v-hv):not(.v-head){opacity:.25}.vxm[data-face="live"] .v-hv,.vxm[data-face="live"] .v-halo,.vxm:not([data-face="live"]) .v-lf{display:none}.vxm .v-lf{position:relative;width:min(80%,50vh);aspect-ratio:1}.vxm .v-lf canvas{position:absolute;inset:0;width:100%;height:100%}.vxm[data-face="vax"] canvas:not(.v-hv){opacity:.25}.vxm[data-face="vax"] .v-halo{display:none}
.vxm .v-hud{position:absolute;width:min(92%,66vh);aspect-ratio:1;border-radius:50%;pointer-events:none;border:1px dashed color-mix(in srgb,var(--cy) 30%,transparent);animation:vxspin 40s linear infinite}
.vxm .v-hud::before{content:"";position:absolute;inset:6%;border-radius:50%;border:2px solid transparent;border-top-color:color-mix(in srgb,var(--am) 60%,transparent);border-right-color:color-mix(in srgb,var(--cy) 40%,transparent);animation:vxspin 9s linear infinite reverse}
.vxm .v-hud::after{content:"";position:absolute;inset:-3%;border-radius:50%;background:conic-gradient(from 0deg,transparent 0 85%,color-mix(in srgb,var(--cy) 28%,transparent) 92%,transparent 100%);animation:vxspin 6s linear infinite}
@keyframes vxspin{to{transform:rotate(360deg)}}
.vxm .v-cam{position:absolute;right:12px;top:4px;width:min(30%,150px);aspect-ratio:3/4;object-fit:cover;border-radius:14px;border:1px solid var(--ln);background:#000;z-index:3}
.vxm .v-tip{position:absolute;top:0;left:50%;transform:translateX(-50%);color:var(--mt);font-size:12.5px;text-align:center;width:90%;margin:0;z-index:3}
.vxm .v-cap{padding:4px 18px 10px;text-align:center;display:grid;gap:6px}
.vxm .v-me{color:var(--mt);min-height:20px;font-size:13.5px}
.vxm .v-wait{display:flex;align-items:center;gap:8px;justify-content:center;font-size:12.5px;color:var(--mt);margin:0 auto 4px;max-width:340px}
.vxm .v-wait[hidden]{display:none}
.vxm .v-wait i{flex:1;height:4px;border-radius:2px;background:rgba(126,200,230,.25);overflow:hidden;position:relative}
.vxm .v-wait i::after{content:'';position:absolute;inset:0;transform-origin:left;transform:scaleX(var(--w,1));background:#57d3e6;transition:transform .1s linear}
.vxm .v-wait button{border:1px solid currentColor;background:none;color:inherit;border-radius:99px;padding:2px 10px;font:inherit;cursor:pointer}
.vxm .v-vx{font:600 clamp(16px,1.6vw,20px)/1.4 Sora,Inter,system-ui,sans-serif;min-height:28px;text-wrap:balance;max-height:4.4em;overflow:hidden}
.vxm .v-ctl{display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:center;padding:10px 14px 14px;border-top:1px solid var(--ln2)}
.vxm .v-ctl .v-lab{font:500 10.5px ui-monospace,monospace;letter-spacing:.08em;text-transform:uppercase;color:var(--mt);margin-left:4px}
.vxm .v-ctl button{font:600 12.5px Inter,sans-serif;color:var(--tx);background:color-mix(in srgb,var(--tx) 5%,transparent);border:1px solid var(--ln2);border-radius:999px;padding:7px 12px;cursor:pointer}
.vxm .v-ctl button[aria-pressed="true"]{border-color:var(--am);color:var(--am2);background:color-mix(in srgb,var(--am) 12%,transparent)}
.vxm .v-ctl .v-end{background:#c2410c;border-color:#c2410c;color:#fff}
.vxm .v-board .v-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px;padding:0 14px 10px}
.vxm .v-kpi{border:1px solid var(--ln2);border-radius:14px;padding:9px 12px;background:color-mix(in srgb,var(--tx) 3%,transparent);display:grid;gap:2px;position:relative;overflow:hidden}
.vxm .v-kpi small{color:var(--mt);font-size:11.5px}.vxm .v-kpi b{font:700 20px Sora,Inter,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.vxm .v-kpi i{position:absolute;right:8px;bottom:8px;display:flex;gap:2px;align-items:flex-end;height:18px;opacity:.7}
.vxm .v-kpi i s{width:3px;background:linear-gradient(var(--cy),var(--am));border-radius:2px;animation:vxkb 1.8s ease-in-out infinite}
@keyframes vxkb{50%{transform:scaleY(.4)}}
.vxm .v-holo{position:relative;flex:1;min-height:0;margin:0 14px 14px;border-radius:16px;border:1px solid var(--ln);overflow:auto;background:color-mix(in srgb,var(--bg) 55%,transparent);box-shadow:inset 0 0 40px color-mix(in srgb,var(--cy) 8%,transparent)}
.vxm .v-holo::after{content:"";position:sticky;display:block;left:0;bottom:0;height:0;box-shadow:0 0 60px 30px color-mix(in srgb,var(--cy) 6%,transparent);pointer-events:none}
.vxm .v-holo>.v-clone{padding:12px;animation:vxholo .7s ease-out both;transform-origin:50% 0}
@keyframes vxholo{from{opacity:0;filter:blur(6px) brightness(1.6);transform:scaleY(.96)}}
.vxm .v-holo .v-empty{height:100%;display:grid;place-items:center;text-align:center;color:var(--mt);padding:24px}
.vxm .v-holo .v-empty b{display:block;color:var(--tx);font:600 17px Sora,Inter,sans-serif;margin-bottom:6px}
.vxm .v-holo .v-scan{position:sticky;top:0;height:0;z-index:5;pointer-events:none}
.vxm .v-holo .v-scan::before{content:"";position:absolute;left:0;right:0;top:0;height:120px;background:linear-gradient(transparent,color-mix(in srgb,var(--cy) 10%,transparent),transparent);animation:vxsweep 5s linear infinite}
@keyframes vxsweep{from{transform:translateY(-120px)}to{transform:translateY(80vh)}}
.vxm .v-side{grid-row:2;grid-column:3;overflow:auto}
.vxm .v-type{display:flex;gap:6px;margin:0 14px 10px;padding:4px 4px 4px 12px;border:1px solid var(--ln);border-radius:999px;background:color-mix(in srgb,var(--tx) 4%,transparent)}
.vxm .v-type input{flex:1;min-width:0;border:0;background:none;color:var(--tx);font:500 14px Inter,sans-serif;outline:none}
.vxm .v-type button{border:0;border-radius:50%;width:34px;height:34px;background:var(--am);color:#1a1205;font-size:15px;cursor:pointer}
.vxm .v-chips{display:flex;flex-wrap:wrap;gap:6px;justify-content:center;padding:0 14px 8px;min-height:0}
.vxm .v-chips button{font:600 12.5px Inter,sans-serif;color:var(--tx);background:color-mix(in srgb,var(--cy) 10%,transparent);border:1px solid color-mix(in srgb,var(--cy) 35%,transparent);border-radius:999px;padding:6px 12px;cursor:pointer;animation:vxin .4s both}
.vxm .v-chips button:hover{border-color:var(--am)}
.vxm .v-cmds{padding:0 14px 14px;display:flex;flex-wrap:wrap;gap:6px}.vxm .v-cmds span{font-size:12px;color:var(--mt);border:1px dashed var(--ln2);border-radius:10px;padding:5px 8px}
.vxm .v-live{min-height:100%}.vxm .v-live>*{max-width:100%}
.vxm .v-hv{position:absolute;height:min(100%,62vh);aspect-ratio:640/760;max-width:100%}
.vxm .v-face .v-pose{position:absolute;opacity:0!important;width:2px;height:2px;pointer-events:none}
.vxm .v-face::after{display:none}
.vxm .v-tk.v-err b{color:#e5484d}.vxm .v-tasks,.vxm .v-feed,.vxm .v-nav{padding:0 14px 8px;display:grid;gap:8px}
.vxm .v-tk{border:1px solid var(--ln2);border-radius:14px;padding:10px 12px;background:color-mix(in srgb,var(--tx) 3%,transparent);display:grid;gap:6px;animation:vxin .45s cubic-bezier(.2,.8,.2,1) both}
@keyframes vxin{from{opacity:0;transform:translateX(14px)}}
.vxm .v-tk b{font-size:13.5px}.vxm .v-tk.v-ok b::after{content:" ✓";color:var(--ok)}
.vxm .v-tk .v-bar{height:4px;border-radius:9px;background:var(--ln2);overflow:hidden}.vxm .v-tk .v-bar i{display:block;height:100%;width:30%;background:linear-gradient(90deg,var(--am),var(--cy));animation:vxload 1.4s ease-in-out infinite}
.vxm .v-tk.v-ok .v-bar i{width:100%;animation:none}
@keyframes vxload{50%{width:85%}}
.vxm .v-tk button{justify-self:start;background:var(--am);color:#1a1205;border:0;border-radius:999px;padding:6px 12px;font:600 12.5px Inter,sans-serif;cursor:pointer}
.vxm .v-idle{color:var(--mt);font-size:13px;margin:0}
.vxm .v-fm{font-size:13px;line-height:1.45;padding:8px 10px;border-radius:12px;border-left:3px solid var(--cy);background:color-mix(in srgb,var(--tx) 3%,transparent);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.vxm .v-fm.v-u{border-left-color:var(--am);color:var(--mt)}
.vxm .v-nav button{display:flex;gap:8px;align-items:center;text-align:left;font:500 13px Inter,sans-serif;color:var(--tx);background:none;border:1px solid var(--ln2);border-radius:12px;padding:8px 10px;cursor:pointer}
.vxm .v-nav button::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--mt);flex:none}
.vxm .v-nav button.v-on{border-color:var(--am)}.vxm .v-nav button.v-on::before{background:var(--am);box-shadow:0 0 8px var(--am)}
.vxm .v-nav button:hover{border-color:var(--cy)}
@media (max-width:980px){.vxm .v-crumb small,.vxm .v-hud{display:none}.vxm .v-top{gap:8px}.vxm .v-pan{overflow:visible;max-width:100%;flex:none}.vxm .v-pan::after{display:none}.vxm .v-core .v-stage{flex:none;height:40vh;min-height:0}.vxm .v-holo{min-height:50vh;flex:none}.vxm .v-board .v-kpis{grid-template-columns:1fr 1fr}.vxm .v-in{padding:0 10px 10px;grid-template-columns:minmax(0,1fr);grid-template-rows:none;grid-auto-rows:max-content;overflow:auto;height:100%}.vxm .v-core,.vxm .v-board,.vxm .v-side{grid-row:auto;grid-column:1}.vxm .v-pan{min-height:auto}.vxm .v-clock,.vxm .v-wake{display:none}.vxm .v-stage{min-height:36vh}.vxm canvas{width:min(80vw,44vh)}}
@media (prefers-reduced-motion:reduce){.vxm *{animation:none!important}}
/* 03.12: «Енот Vax» = the glowing-particle raccoon (vaxparticles.ts); «Живой Vax» = the rigged cartoon head */
.vxm[data-face="vax"] .v-lf{display:block}.vxm[data-face="vax"] .v-hv,.vxm[data-face="vax"] .v-halo,.vxm[data-face="vax"] .v-spark,.vxm[data-face="vax"] .v-head,.vxm[data-face="live"] .v-pc{display:none}
.vxm[data-face="vax"] .v-stage>canvas{opacity:0}.vxm[data-face="vax"] .v-lf canvas{opacity:1}.vxm .v-lf{width:min(84%,52vh)}@media (max-width:980px){.vxm .v-lf{width:min(80%,36vh)}}
.vxm .v-tip.v-fb{color:#f5a524}
/* 03.12 (Dmitry: the circle came out of its card over the hint and the answer): the stage is a size container; every face
   is sized by BOTH its width and height, below the hint, so the answer text under it is never covered, at any window size */
.vxm .v-stage{container-type:size;overflow:hidden;padding:42px 0 6px;box-sizing:border-box}
.vxm .v-stage>canvas{width:min(94cqw,100cqh)!important;height:auto}
.vxm .v-face{top:42px;bottom:6px;height:auto}
.vxm .v-lf,.vxm[data-face] .v-lf{width:min(94cqw,100cqh)!important;max-width:none}
.vxm .v-tip{top:8px;line-height:1.35;max-height:34px;overflow:hidden}
.vxm .v-vx{min-height:1.4em}
/* 04.12: the voices are one compact list (six buttons ate half of the card at 1024–1280 px); the core's rings stay with the core */
.vxm .v-vsel{display:inline-flex;align-items:center;gap:6px}.vxm .v-voice{font:600 12.5px Inter,sans-serif;color:var(--tx);background:color-mix(in srgb,var(--tx) 5%,transparent);border:1px solid var(--ln2);border-radius:999px;padding:6px 10px;cursor:pointer}
.vxm[data-face="vax"] .v-hud,.vxm[data-face="live"] .v-hud{display:none}.vxm .v-head{display:none!important}.vxm:not([data-face="live"]) .v-vid{display:none}.vxm[data-face="live"] .v-stage>canvas{opacity:0}
@media (max-width:1300px){.vxm .v-ctl{gap:5px;padding:8px 10px 10px}.vxm .v-ctl button{padding:6px 10px;font-size:12px}}@media (max-width:980px){.vxm .v-core .v-stage{height:46vh}}
`;

export function openVoiceMode(lang: string, ask: Ask, vaxImg = '/mascot/vax-happy.webp', opts: { first?: string; onClose?: () => void; hud?: Hud; mount?: HTMLElement; openResult?: () => void; chat?: () => number; spoken?: (chat: number, q: string, a: string) => void } = {}): void {
  const t = T[lang] || T.en;
  if (!document.getElementById('vxm-css')) { const st = document.createElement('style'); st.id = 'vxm-css'; st.textContent = CSS; document.head.append(st); }
  const store = { get: (k: string) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private */ } } };
  const d = document.createElement('dialog'); d.className = 'vxm'; d.dataset.face = store.get('vx_face') || 'vax';
  const voices = ['vax', 'friendly', 'lively', 'calm', 'warm', 'soft'];
  d.dataset.theme = (document.documentElement.getAttribute('data-theme') || 'light') === 'dark' ? 'dark' : 'light';
  d.innerHTML = `<div class="v-bg"></div><div class="v-in">
    <header class="v-top"><b class="v-logo">VAXO<i>.</i></b><div class="v-crumb"><small class="v-cr"></small><b class="v-ttl"></b></div><div class="v-wake"><i></i>${t.wake}</div><span class="v-clock"></span><span class="v-st"></span><button type="button" class="v-x" aria-label="${t.end}">×</button></header>
    <section class="v-pan v-core"><h3>${t.coreH}<em class="v-fname"></em></h3>
      <div class="v-stage"><p class="v-tip">${t.hint}</p><video class="v-cam" playsinline muted hidden></video><div class="v-hud"></div><canvas width="900" height="900" aria-label="VAXO"></canvas><div class="v-face"><canvas class="v-hv" width="640" height="760" aria-label="Vax"></canvas><img class="v-pose" src="${vaxImg}" alt=""><div class="v-lf"><canvas class="v-head" aria-label="Vax"></canvas><div class="v-vid" role="img" aria-label="Vax"></div><canvas class="v-pc" aria-label="Vax"></canvas></div><div class="v-halo"></div><div class="v-spark"></div></div></div>
      <div class="v-cap"><div class="v-wait" hidden><i></i><span></span><button type="button"></button></div><div class="v-me"></div><div class="v-vx" aria-live="polite"></div></div><div class="v-chips"></div><form class="v-type"><input type="text" maxlength="2000" placeholder="${t.typeP}" aria-label="${t.typeP}"><button type="submit" aria-label="OK">➤</button></form>
      <div class="v-ctl"><span class="v-lab">${t.face}</span><button type="button" data-f="core">${t.core}</button><button type="button" data-f="vax">${t.vax}</button><button type="button" data-f="live">${t.live}</button>
        <label class="v-vsel"><span class="v-lab">${t.voice}</span><select class="v-voice" aria-label="${t.voice}">${voices.map((v) => `<option value="${v}">${t['v_' + v]}</option>`).join('')}</select></label>
        <button type="button" class="v-lm"></button><button type="button" class="v-camb">📷 ${t.cam}</button><button type="button" class="v-end">${t.end}</button></div></section>
    <section class="v-pan v-board"><h3>${t.board}<em class="v-bname"></em></h3><div class="v-kpis"></div><div class="v-holo"></div></section>
    <aside class="v-pan v-side"><h3>${t.side}</h3><div class="v-tasks"><p class="v-idle">${t.idle}</p></div><h3>${t.talkH}</h3><div class="v-feed"></div><h3 class="v-navh" hidden></h3><div class="v-nav"></div><h3>${t.cmdH}</h3><div class="v-cmds">${t.cmds.split("|").map((c) => `<span>${c}</span>`).join("")}</div></aside></div>`;
  (opts.mount || document.body).append(d); d.showModal();
  const $ = <E extends HTMLElement>(s: string) => d.querySelector<E>(s)!;
  const stEl = $('.v-st'), cv = $<HTMLCanvasElement>('canvas'), cx = cv.getContext('2d')!, me = $('.v-me'), vx = $('.v-vx'), tasks = $('.v-tasks'), video = $<HTMLVideoElement>('.v-cam'), tip = $('.v-tip');
  // 03.12: one constant voice of Vax (male, lively) unless the person picks another; the choice is remembered
  let voice = voices.includes(store.get('vx_voice')) ? store.get('vx_voice') : 'vax';
  const paintCtl = () => { d.querySelectorAll<HTMLButtonElement>('[data-f]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.f === d.dataset.face))); const vs = d.querySelector<HTMLSelectElement>('.v-voice'); if (vs) vs.value = voice; };
  paintCtl();
  d.querySelectorAll<HTMLButtonElement>('[data-f]').forEach((b) => (b.onclick = () => { d.dataset.face = b.dataset.f!; store.set('vx_face', b.dataset.f!); paintCtl(); paintFace(); setLive(mode); }));
  const paintFace = () => { const n = d.querySelector('.v-fname'); if (n) n.textContent = d.dataset.face === 'vax' ? t.vax : d.dataset.face === 'live' ? t.live : t.core; };
  paintFace();
  d.querySelector<HTMLSelectElement>('.v-voice')!.onchange = (e) => { voice = (e.target as HTMLSelectElement).value; store.set('vx_voice', voice); paintCtl(); };
  // ---- the panel: this chat's canvas, numbers, conversation and the project's other chats
  const H = opts.hud || {};
  const clock = $('.v-clock'); const tickClock = () => { clock.textContent = new Date().toLocaleString(t.clockL, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }; tickClock(); const clk = setInterval(tickClock, 15000);
  let live: HTMLElement | null = null, unmount: (() => void) | null = null;
  const refresh = () => {
    const title = H.title?.() || '', crumb = H.crumb?.() || '';
    $('.v-ttl').textContent = title; $('.v-cr').textContent = crumb; $('.v-bname').textContent = title;
    const k = $('.v-kpis'); k.replaceChildren(...(H.stats?.() || []).map(([a, b]) => { const e = document.createElement('div'); e.className = 'v-kpi'; e.innerHTML = '<small></small><b></b><i>' + Array.from({ length: 5 }, (_, i) => `<s style="height:${30 + ((i * 37) % 70)}%;animation-delay:${i * 0.15}s"></s>`).join('') + '</i>'; e.querySelector('small')!.textContent = a; e.querySelector('b')!.textContent = b; return e; }));
    k.hidden = !k.childElementCount;
    const holo = $('.v-holo');
    const empty = () => { const e = document.createElement('div'); e.className = 'v-empty'; e.innerHTML = '<div><b></b><span></span></div>'; e.querySelector('b')!.textContent = t.emptyB; e.querySelector('span')!.textContent = t.emptyP; return e; };
    if (H.mount) {
      // the workspace's own canvas lives here while the panel is open: everything on it works as usual
      if (!live) { live = document.createElement('div'); live.className = 'v-live'; holo.replaceChildren(Object.assign(document.createElement('div'), { className: 'v-scan' }), live); unmount = H.mount(live); }
      const has = !!(live.textContent?.trim() || live.querySelector('iframe,img,canvas,svg,input'));
      holo.querySelector('.v-empty')?.remove(); live.hidden = !has; if (!has) holo.append(empty());
    } else {
      const node = H.canvas?.() || null;
      holo.replaceChildren(Object.assign(document.createElement('div'), { className: 'v-scan' }));
      if (node) { const w = document.createElement('div'); w.className = 'v-clone'; w.append(node); holo.append(w); } else holo.append(empty());
    }
    const feed = $('.v-feed'); const msgs = (H.feed?.() || []).slice(-6);
    feed.replaceChildren(...msgs.map((m) => { const e = document.createElement('div'); e.className = 'v-fm' + (m.role === 'user' ? ' v-u' : ''); e.textContent = m.text.replace(/\s+/g, ' ').slice(0, 220); return e; }));
    if (!msgs.length) { const e = document.createElement('p'); e.className = 'v-idle'; e.textContent = '—'; feed.append(e); }
    const nv = H.nav?.() || null, nh = $('.v-navh'), nb = $('.v-nav');
    nh.hidden = !nv; nh.textContent = nv?.head || ''; nb.replaceChildren(...(nv?.items || []).map((x) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = x.label; if (x.on) b.className = 'v-on'; b.onclick = async () => { await x.go(); setTimeout(refresh, 350); }; return b; }));
  };
  refresh();

  // ---- the core
  type Mode = 'listen' | 'hear' | 'think' | 'talk' | 'paused';
  let mode: Mode = 'paused', amp = 0, level = 0, alive = true; const t0 = performance.now();
  const N = 240, pts = Array.from({ length: N }, (_, i) => ({ a: (i / N) * Math.PI * 2, r: 0.6 + Math.random() * 0.24, s: 0.3 + Math.random() * 0.7, k: Math.random() }));
  const LAY = [[242, 169, 59], [87, 211, 230], [255, 206, 130], [235, 130, 40], [120, 232, 244]];
  // Vax as a hologram (20.11, Dmitry: «like Jarvis — as if a hologram talks to you»): a projector disc with a light cone,
  // the raccoon tinted into light, see-through scan lines, a soft glow, glitches that follow the voice and rising sparks.
  const hv = d.querySelector<HTMLCanvasElement>('.v-hv')!, hx = hv.getContext('2d')!;
  const off = document.createElement('canvas'), ox = off.getContext('2d')!;
  const dust = Array.from({ length: 46 }, () => ({ x: Math.random() * 2 - 1, y: Math.random(), s: 0.4 + Math.random() * 1.2, v: 0.15 + Math.random() * 0.5 }));
  const holo3 = (tt: number, bob: number, tilt: number, sq: number) => {
    const W = hv.width, Hh = hv.height, light = d.dataset.theme === 'light';
    const C1 = '87,211,230', C2 = '242,169,59';
    hx.clearRect(0, 0, W, Hh);
    const bx = W / 2;
    // a dark round «screen» behind the hologram: light needs darkness to glow (in the light theme too)
    const sr = W * 0.49, sy = Hh * 0.47;
    const bg = hx.createRadialGradient(bx, sy, sr * 0.2, bx, sy, sr);
    bg.addColorStop(0, light ? 'rgba(10,26,38,.92)' : 'rgba(6,16,24,.75)'); bg.addColorStop(0.85, light ? 'rgba(8,18,28,.9)' : 'rgba(5,10,16,.55)'); bg.addColorStop(1, 'rgba(5,10,16,0)');
    hx.fillStyle = bg; hx.beginPath(); hx.arc(bx, sy, sr, 0, Math.PI * 2); hx.fill();
    hx.strokeStyle = `rgba(${C1},${0.35 + amp * 0.3})`; hx.lineWidth = 1.5; hx.beginPath(); hx.arc(bx, sy, sr * 0.97, 0, Math.PI * 2); hx.stroke();
    hx.save(); hx.beginPath(); hx.arc(bx, sy, sr * 0.96, 0, Math.PI * 2); hx.clip();
    hx.strokeStyle = `rgba(${C1},.07)`; hx.lineWidth = 1; for (let g = -sr; g <= sr; g += 28) { hx.beginPath(); hx.moveTo(bx + g, sy - sr); hx.lineTo(bx + g, sy + sr); hx.stroke(); hx.beginPath(); hx.moveTo(bx - sr, sy + g); hx.lineTo(bx + sr, sy + g); hx.stroke(); }
    hx.restore();
    const by = sy + sr * 0.8;
    // the light cone from the projector
    const cone = hx.createLinearGradient(0, by, 0, 120);
    cone.addColorStop(0, `rgba(${C1},${0.28 + amp * 0.2})`); cone.addColorStop(1, `rgba(${C1},0)`);
    hx.fillStyle = cone; hx.beginPath(); hx.moveTo(bx - 70, by); hx.lineTo(bx + 70, by); hx.lineTo(bx + 200, sy - sr * 0.7); hx.lineTo(bx - 200, sy - sr * 0.7); hx.closePath(); hx.fill();
    // rising sparks inside the cone
    for (const p of dust) { p.y += p.v * 0.006 * (1 + amp * 2); if (p.y > 1) { p.y = 0; p.x = Math.random() * 2 - 1; } const yy = by - p.y * (by - (sy - sr * 0.7)), half = 70 + (130 * p.y); hx.fillStyle = `rgba(${p.x > 0.4 ? C2 : C1},${(1 - p.y) * 0.8})`; hx.beginPath(); hx.arc(bx + p.x * half, yy, p.s * 1.6, 0, Math.PI * 2); hx.fill(); }
    // the raccoon in light
    if (pose.complete && pose.naturalWidth) {
      const ar = pose.naturalWidth / pose.naturalHeight, dh = Math.min(sr * 1.42, (sr * 1.5) / ar), dw = dh * ar;
      if (off.width !== Math.round(dw)) { off.width = Math.round(dw); off.height = Math.round(dh); }
      ox.globalCompositeOperation = 'source-over'; ox.clearRect(0, 0, off.width, off.height); ox.globalAlpha = 1;
      ox.drawImage(pose, 0, 0, off.width, off.height);
      ox.globalCompositeOperation = 'source-atop';
      const tint = ox.createLinearGradient(0, 0, 0, off.height); tint.addColorStop(0, `rgba(${C1},.34)`); tint.addColorStop(0.7, `rgba(${C1},.26)`); tint.addColorStop(1, `rgba(${C2},.3)`);
      ox.fillStyle = tint; ox.fillRect(0, 0, off.width, off.height);
      ox.globalCompositeOperation = 'destination-out'; ox.fillStyle = 'rgba(0,0,0,.16)';
      const sh = (tt * 40) % 5; for (let y = sh; y < off.height; y += 5) ox.fillRect(0, y, off.width, 2);
      const x0 = bx - dw / 2, y0 = by - 14 - dh - bob;
      hx.save(); hx.translate(bx, y0 + dh); hx.rotate((tilt * Math.PI) / 180 * 0.6); hx.scale(sq, 2 - sq); hx.translate(-bx, -(y0 + dh));
      const flick = 0.95 + Math.sin(tt * 23) * 0.03 + (Math.random() < 0.01 ? -0.15 : 0);
      hx.globalAlpha = flick; hx.shadowColor = `rgba(${C1},.75)`; hx.shadowBlur = 22 + amp * 26;
      hx.drawImage(off, x0, y0);
      hx.shadowBlur = 0; hx.globalCompositeOperation = 'lighter'; hx.globalAlpha = 0.08 + amp * 0.14; hx.drawImage(off, x0, y0);
      // glitches: more while it talks loudly
      if (Math.random() < (mode === 'talk' ? 0.02 + level * 0.06 : 0.004)) {
        hx.globalCompositeOperation = 'source-over'; hx.globalAlpha = 0.8;
        for (let k = 0; k < 2 + Math.floor(Math.random() * 3); k++) { const sy = Math.random() * off.height, shh = 4 + Math.random() * 18, dx = (Math.random() - 0.5) * 12; hx.drawImage(off, 0, sy, off.width, shh, x0 + dx, y0 + sy, off.width, shh); }
      }
      hx.restore();
    }
    // the projector disc
    hx.globalCompositeOperation = 'source-over'; hx.globalAlpha = 1;
    for (let i = 0; i < 3; i++) { hx.strokeStyle = `rgba(${i === 1 ? C2 : C1},${0.75 - i * 0.2})`; hx.lineWidth = 2.2 - i * 0.5; hx.setLineDash(i === 2 ? [6, 8] : []); hx.lineDashOffset = -tt * 30; hx.beginPath(); hx.ellipse(bx, by + i * 6, 80 + i * 26, 16 + i * 6, 0, 0, Math.PI * 2); hx.stroke(); }
    hx.setLineDash([]);
    const disc = hx.createRadialGradient(bx, by, 4, bx, by, 90); disc.addColorStop(0, `rgba(${C1},${0.55 + amp * 0.3})`); disc.addColorStop(1, `rgba(${C1},0)`);
    hx.fillStyle = disc; hx.beginPath(); hx.ellipse(bx, by, 90, 18, 0, 0, Math.PI * 2); hx.fill();
  };
  // 04.12: the core shows the emotion of the answer too — its own colour and its own way of moving (a bouncy warm gold
  // for joy, pink for love, a quick swell for surprise, a slow small blue for sadness, a violet gathering for thought).
  const CEMO: Record<string, [string, number, number]> = { happy: ['255,200,90', 0.18, 1.6], excited: ['255,170,60', 0.32, 2.3], love: ['255,120,190', 0.12, 1.2], surprised: ['120,230,255', 0.4, 2.6], thinking: ['170,140,255', -0.05, 1.8], calm: ['120,210,200', -0.06, 0.6], sad: ['90,130,255', -0.12, 0.45], wink: ['255,190,120', 0.1, 1.4] };
  let cEmo = 'neutral', cEk = 0;
  const draw = (now: number) => {
    if (!alive) return;
    const ce = CEMO[cEmo]; cEk += ((ce ? 1 : 0) - cEk) * 0.05;
    const tt = (now - t0) / 1000, W = cv.width, C = W / 2, light = d.dataset.theme === 'light';
    const target = mode === 'talk' ? 0.35 + level * 0.9 : mode === 'hear' ? 0.25 + level * 0.8 : mode === 'think' ? 0.3 : mode === 'paused' ? 0.04 : 0.12 + 0.07 * Math.sin(tt * 1.6);
    amp += (target + (ce ? ce[1] * cEk * (cEmo === 'surprised' ? Math.max(0, 1 - cEk) * 3 : 1) : 0) - amp) * 0.18;
    cx.clearRect(0, 0, W, W);
    cx.globalCompositeOperation = light ? 'source-over' : 'lighter';
    const g = cx.createRadialGradient(C, C, 0, C, C, C * 0.8);
    g.addColorStop(0, `rgba(242,169,59,${(light ? 0.18 : 0.28) * (0.7 + amp)})`); g.addColorStop(0.5, `rgba(87,211,230,${light ? 0.06 : 0.08})`); g.addColorStop(1, 'rgba(0,0,0,0)');
    cx.fillStyle = g; cx.fillRect(0, 0, W, W);
    // the living blob: five soft layers that breathe, gather while thinking and swell with the voice
    const sp = (mode === 'think' ? 2.4 : 1) * (ce ? 1 + (ce[2] - 1) * cEk : 1);
    if (ce && cEk > 0.02) { const tg = cx.createRadialGradient(C, C, 0, C, C, C * 0.62); tg.addColorStop(0, `rgba(${ce[0]},${0.42 * cEk})`); tg.addColorStop(1, `rgba(${ce[0]},0)`); cx.fillStyle = tg; cx.fillRect(0, 0, W, W); }
    for (let L = 0; L < LAY.length; L++) {
      const [r, gg, bb] = LAY[L], base = C * (0.27 + L * 0.02) * (1 + amp * 0.42);
      cx.beginPath();
      for (let i = 0; i <= 120; i++) {
        const a = (i / 120) * Math.PI * 2;
        const wob = Math.sin(a * 3 + tt * (0.8 + L * 0.23) * sp + L) * 0.12 + Math.sin(a * 5 - tt * (1.2 + L * 0.19) * sp + L * 2.1) * 0.08 + Math.sin(a * 8 + tt * 2.3 * sp + L * 1.3) * 0.045 * (1 + amp * 2);
        const rr = base * (1 + wob * (0.55 + amp * 1.5));
        const x = C + Math.cos(a) * rr, y = C + Math.sin(a) * rr;
        if (i) cx.lineTo(x, y); else cx.moveTo(x, y);
      }
      cx.closePath();
      const lg = cx.createRadialGradient(C - base * 0.25, C - base * 0.3, base * 0.1, C, C, base * 1.25);
      lg.addColorStop(0, light ? 'rgba(255,190,90,.55)' : 'rgba(255,236,200,.35)'); lg.addColorStop(0.45, `rgba(${r},${gg},${bb},${light ? 0.32 : 0.26})`); lg.addColorStop(1, `rgba(${r},${gg},${bb},0)`);
      cx.fillStyle = lg; cx.fill();
      cx.strokeStyle = `rgba(${r},${gg},${bb},${(light ? 0.55 : 0.45) * (0.5 + amp)})`; cx.lineWidth = 1.6; cx.stroke();
    }
    cx.globalCompositeOperation = 'source-over';
    for (const p of pts) {
      const a = p.a + tt * (mode === 'think' ? 1.5 : 0.25) * p.s * 0.4;
      const rr = (mode === 'think' ? p.r * 0.72 : p.r) * C * (1 + amp * 0.35 * Math.sin(tt * 3 + p.k * 6));
      cx.fillStyle = p.k > 0.6 ? `rgba(87,211,230,${0.25 + amp * 0.55})` : `rgba(242,169,59,${0.25 + amp * 0.55})`;
      cx.beginPath(); cx.arc(C + Math.cos(a) * rr, C + Math.sin(a) * rr, 1.6 + p.s * 2 * (0.6 + amp), 0, Math.PI * 2); cx.fill();
    }
    cx.strokeStyle = `rgba(87,211,230,${0.18 + amp * 0.3})`; cx.lineWidth = 2;
    for (let i = 0; i < 3; i++) { cx.beginPath(); cx.arc(C, C, C * (0.8 + i * 0.06) * (1 + amp * 0.05), tt * (0.3 + i * 0.2), tt * (0.3 + i * 0.2) + Math.PI * (0.6 + i * 0.3)); cx.stroke(); }
    if (d.dataset.face === 'live') {
      head.setLevel(level); // the head moves itself (vaxhead.ts); it only needs the voice level
    } else if (d.dataset.face === 'vax') {
      pc.setLevel(level); // the particle raccoon moves itself (vaxparticles.ts)
    }
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
  // Vax the raccoon: a pose for every state, crossfaded, and motion that follows the voice (bob, tilt, squash).
  const POSE: Record<Mode, string> = { listen: '/mascot/vax-headset.webp', hear: '/mascot/vax-headset.webp', think: '/mascot/vax-detective.webp', talk: '/mascot/vax-happy.webp', paused: '/mascot/vax-avatar.webp' };
  Object.values(POSE).forEach((u) => { const i = new Image(); i.src = u; });
  const pose = $<HTMLImageElement>('.v-pose'), halo = $('.v-halo'), spark = $('.v-spark');
  const setPose = (u: string) => { if (pose.getAttribute('src') === u) return; pose.style.opacity = '0'; setTimeout(() => { pose.src = u; pose.style.opacity = '1'; pose.classList.remove('v-gl'); void pose.offsetWidth; pose.classList.add('v-gl'); }, 200); };
  const burst = () => { for (let i = 0; i < 14; i++) { const e = document.createElement('i'); const a = (i / 14) * Math.PI * 2, r = 120 + Math.random() * 90; e.style.setProperty('--x', `${Math.cos(a) * r}px`); e.style.setProperty('--y', `${Math.sin(a) * r}px`); spark.append(e); setTimeout(() => e.remove(), 950); } };
  // «Живой Vax» (03.12): a live rigged head of the approved Vax — blinks, looks, moves, speaks in sync with the voice
  // (vaxhead.ts). It only runs while it is on screen.
  const head = createVaxVideo($<HTMLElement>('.v-vid')); // 04.12: the real cartoon Vax in clips (vaxvideo.ts)
  // «Енот Vax» (03.12): the raccoon from glowing particles with emotions (vaxparticles.ts)
  const pc = createVaxParticles($<HTMLCanvasElement>('.v-pc'), lang);
  const setLive = (m: Mode) => {
    if (d.dataset.face === 'live' && alive) { head.setMode(m); head.start(); } else head.stop();
    if (d.dataset.face === 'vax' && alive) { pc.setMode(m); pc.start(); } else pc.stop();
  };
  // the emotion of an answer: on both faces (the cartoon head shows joy and surprise its own way)
  let cEmoT = 0;
  const emote = (e: Emotion, ms = 0) => { pc.emote(e, ms); head.emote?.(e, ms); cEmo = e; clearTimeout(cEmoT); if (e !== 'neutral') cEmoT = window.setTimeout(() => { cEmo = 'neutral'; }, ms || 4000); };
  const emoOf = (text: string): Emotion => /[!]/.test(text) ? (/(ура|отлично|класс|супер|чудово|great|awesome|wow)/i.test(text) ? 'excited' : 'happy') : /\?\s*$/.test(text.trim()) ? 'thinking' : 'happy';
  setLive(mode);
  (window as unknown as { __vxm?: unknown }).__vxm = { set: (m: Mode) => set(m), emote: (e: Emotion, ms?: number) => emote(e, ms), face: (f: string) => { d.dataset.face = f; paintCtl(); paintFace(); setLive(mode); } };
  const set = (m: Mode) => { if (mode === 'think' && m === 'talk') burst(); mode = m; stEl.textContent = t[m]; setPose(POSE[m]); setLive(m); };

  // ---- side column: what VAXO is doing
  const task = (title: string) => { tasks.querySelector('.v-idle')?.remove(); const e = document.createElement('div'); e.className = 'v-tk'; e.innerHTML = '<b></b><div class="v-bar"><i></i></div>'; e.querySelector('b')!.textContent = title; tasks.prepend(e); while (tasks.childElementCount > 8) tasks.lastElementChild?.remove(); return e; };

  // ---- speaking (03.12): the live Gemini voice streamed phrase by phrase through Web Audio (voiceplay.ts) — the first
  // sound comes while the rest is still being made; the browser's voice only as a clearly marked fallback.
  let actx: AudioContext | null = makeCtx(), stopTalk = () => {};
  const wake = () => { actx?.resume().catch(() => {}); };
  wake(); d.addEventListener('pointerdown', wake);
  let lastReply = '';
  const browserSay = (text: string) => new Promise<void>((ok) => {
    tip.textContent = t.fb; tip.classList.add('v-fb');
    const done = () => { tip.classList.remove('v-fb'); ok(); };
    if (!canSpeak() || !speak(text, lang, done)) done();
    const tick = () => { if (mode === 'talk') { level = 0.3 + 0.3 * Math.random(); setTimeout(tick, 120); } }; tick();
  });
  // ---- 04.12 speed: the instant reaction. The moment a person stops talking Vax says «Так…» / «Секунду…» (ready audio,
  // loaded when the mode opens), so the first sound comes in ~0.6 s while the words are recognised and the answer is made.
  let fills: { f: Float32Array; rate: number }[] = [], fillsFor = '', fillEnd = 0, lastFill = -1, fillSrc: AudioBufferSourceNode | null = null;
  const loadFills = async () => {
    if (!actx || fillsFor === voice + lang) return;
    fillsFor = voice + lang; const want = voice + lang, got: { f: Float32Array; rate: number }[] = [];
    for (const x of FILLERS[lang] || FILLERS.en) { const a = await loadPcm(actx, x, voice, lang); if (fillsFor !== want) return; if (a) got.push(a); }
    fills = got;
  };
  const stopFill = () => { try { fillSrc?.stop(); } catch { /* */ } fillSrc = null; fillEnd = 0; };
  function playFill(): boolean {
    if (!actx || !fills.length) return false;
    wake();
    let k = Math.floor(Math.random() * fills.length); if (k === lastFill && fills.length > 1) k = (k + 1) % fills.length; lastFill = k;
    const { f, rate } = fills[k], b = actx.createBuffer(1, f.length, rate); b.copyToChannel(f as unknown as Float32Array<ArrayBuffer>, 0);
    const an = actx.createAnalyser(); an.fftSize = 1024; an.connect(actx.destination);
    const s = actx.createBufferSource(); s.buffer = b; s.connect(an); const t0 = actx.currentTime + 0.02; s.start(t0); fillSrc = s;
    fillEnd = t0 + b.duration + 0.12; // a short breath before the answer
    mark('filler'); set('talk'); head.setAnalyser(an); pc.setAnalyser(an);
    const buf = new Uint8Array(an.fftSize);
    const loop = () => { if (fillSrc !== s) return; an.getByteTimeDomainData(buf); let q = 0; for (const v of buf) q += (v - 128) ** 2; level = Math.min(1, Math.sqrt(q / buf.length) / 25); requestAnimationFrame(loop); };
    loop();
    s.onended = () => { if (fillSrc !== s) return; fillSrc = null; head.setAnalyser(null); pc.setAnalyser(null); level = 0; if (mode === 'talk') set('think'); };
    return true;
  }
  /** A speaker wired to the faces: talking starts with the first sound; the core follows the loudness. */
  function startSpeaker(): { sp: Speaker; pushed: string[]; played: () => number; finish: () => Promise<void> } | null {
    if (!actx) return null;
    wake();
    const sp = createSpeaker(actx, voice, lang, fillEnd), pushed: string[] = []; let played = 0, live = true;
    const push = sp.push.bind(sp); sp.push = (x: string) => { pushed.push(x); push(x); };
    sp.onPhrase = (x) => { played++; vx.textContent = x; };
    sp.onStart = () => {
      if (!lat.sound) mark('sound');
      if (!live) return;
      set('talk'); head.setAnalyser(sp.analyser); pc.setAnalyser(sp.analyser);
      const buf = new Uint8Array(sp.analyser.fftSize);
      const loop = () => { if (!live) return; sp.analyser.getByteTimeDomainData(buf); let q = 0; for (const v of buf) q += (v - 128) ** 2; level = Math.min(1, Math.sqrt(q / buf.length) / 25); requestAnimationFrame(loop); };
      loop();
    };
    let cancelled = false;
    stopTalk = () => { cancelled = true; live = false; sp.cancel(); stopFill(); stopSpeak(); head.setAnalyser(null); pc.setAnalyser(null); };
    const finish = async () => {
      const ok = await sp.done();
      live = false; head.setAnalyser(null); pc.setAnalyser(null); level = 0;
      if (!ok && !cancelled && alive) {
        // the live voice refused a phrase: the rest is said by the browser's voice, marked as the fallback
        const rest = pushed.slice(played).join(' ');
        if (rest.trim()) { set('talk'); await browserSay(rest); }
      }
    };
    return { sp, pushed, played: () => played, finish };
  }
  async function say(text0: string): Promise<void> {
    // up to ~900 characters are spoken in full, longer ones end with «the rest is on the canvas»
    let text = speakable(text0).replace(/(^|\s)(\d{1,2})\.\s/g, '$1$2) '); // «1. …» is a list number, not the end of a sentence
    if (text.length > 900) { const at = text.lastIndexOf('.', 820); text = text.slice(0, at > 300 ? at + 1 : 820) + ' ' + t.rest; }
    if (!text.trim()) return;
    const S2 = startSpeaker();
    if (!S2) { vx.textContent = text.slice(0, 240); set('talk'); await browserSay(text); return; }
    for (const p of takePhrases(text.replace(/\s+/g, ' '), 0, true, true).phrases) S2.sp.push(p);
    await S2.finish();
  }
  /** The fast spoken turn: the answer streams from /api/voice, phrases go to the voice as soon as they are complete. */
  async function fastTurn(said: string, answered?: () => void): Promise<'done' | 'work' | 'fail'> {
    const t0 = performance.now();
    const r = await fetch('/api/voice', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q: said, lang, chat: opts.chat?.() || 0, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }) }).catch(() => null);
    if (!r?.ok || !r.body) return 'fail';
    const S2 = startSpeaker();
    const rd = r.body.getReader(), dec = new TextDecoder();
    type End = { work?: number; emo?: string; chat?: number; error?: number; ms?: number; first?: number };
    let raw = '', buf = '', next = 0, first = true, end = null as End | null, emoSet = false;
    const clean = (x: string) => speakable(x.replace(/\[\[E:[a-z]*(?:\]\]|\](?=\s|$))|\[\[WORK\]\]/gi, '').replace(/\[\[[^\]]*$/, '').replace(/[*#_`>]+/g, '')).replace(/^\s+/, '');
    const W = (window as unknown as { __vxT?: unknown[] }).__vxT ||= [];
    for (;;) {
      const { value, done } = await rd.read().catch(() => ({ value: undefined, done: true }));
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const line = buf.slice(0, i).replace(/^data:\s*/, ''); buf = buf.slice(i + 2);
        let ev: { d?: string; end?: number } & Record<string, unknown>; try { ev = JSON.parse(line); } catch { continue; }
        if (ev.end) { end = ev as unknown as End; continue; }
        if (!ev.d) continue;
        raw += ev.d;
        const em = raw.match(/\[\[E:([a-z]+)\]/i);
        if (em && !emoSet && (EMOTIONS as string[]).includes(em[1].toLowerCase())) { emoSet = true; emote(em[1].toLowerCase() as Emotion); }
        const text = clean(raw);
        vx.textContent = text.slice(-240);
        if (S2) { const tp = takePhrases(text, next, first, false); for (const p of tp.phrases) { S2.sp.push(p); if (p.length > OPENER_MAX) first = false; if (W.length < 40) W.push({ phrase: p, at: Math.round(performance.now() - t0) }); } next = tp.next; }
      }
    }
    const text = clean(raw), work = !!end?.work || /\[\[WORK\]\]/i.test(raw);
    if (!end || end.error || (!text.trim() && !work)) { S2?.sp.cancel(); return 'fail'; }
    if (end.emo && !emoSet && (EMOTIONS as string[]).includes(end.emo)) emote(end.emo as Emotion);
    // a reply cut by the length limit never ends on half a word: the unfinished tail is dropped (the text shows it all)
    let tail = text;
    if (!/[.!?…»")]\s*$/.test(text)) { const k = Math.max(text.lastIndexOf('. '), text.lastIndexOf('! '), text.lastIndexOf('? '), text.lastIndexOf('… ')); if (k > 0 && k + 1 >= next) tail = text.slice(0, k + 1); }
    if (S2) { for (const p of takePhrases(tail, next, first, true).phrases) S2.sp.push(p); }
    if (work && !text.trim()) { S2?.sp.push(t.ackW); }
    W.push({ end, at: Math.round(performance.now() - t0) });
    if (!work) { answered?.(); tasks.querySelectorAll('.v-tk').forEach((e) => e.classList.add('v-ok')); }
    if (S2) await S2.finish(); else { set('talk'); await browserSay(text || t.ackW); }
    if (!alive) return 'done';
    if (work) return 'work';
    lastReply = text; paintChips(true); setTimeout(() => emote('neutral'), 1500);
    opts.spoken?.(end.chat || 0, said, text); refresh();
    return 'done';
  }

  // ---- listening with automatic end of speech
  let stream: MediaStream | null = null, cam: MediaStream | null = null, rec: MediaRecorder | null = null, mic: AudioContext | null = null;
  async function frame(): Promise<string> {
    if (!cam || video.hidden || !video.videoWidth) return '';
    const c = document.createElement('canvas'), k = Math.min(1, 1024 / video.videoWidth);
    c.width = Math.round(video.videoWidth * k); c.height = Math.round(video.videoHeight * k); c.getContext('2d')!.drawImage(video, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.82)); if (!blob) return '';
    const r = await fetch(`/api/file?name=camera-${Date.now()}.jpg`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob }).catch(() => null);
    const f = r?.ok ? await r.json().catch(() => null) : null;
    return f?.url ? `\n📎 ${String(f.name).replace(/\s+/g, '_')} ${f.url}` : '';
  }
  // Listening: always (hands-free) or on tap (a noisy room, people around). Remembered.
  let tapMode = store.get('vx_listen') === 'tap', talkPeak = 0;
  const lmB = $<HTMLButtonElement>('.v-lm');
  const paintLm = () => { lmB.textContent = tapMode ? t.lmT : t.lmA; lmB.setAttribute('aria-pressed', String(tapMode)); };
  paintLm();
  lmB.onclick = () => { tapMode = !tapMode; store.set('vx_listen', tapMode ? 'tap' : 'always'); paintLm(); if (tapMode && (mode === 'listen' || mode === 'hear')) { interrupt(); set('paused'); tip.textContent = t.lmTip; } else if (!tapMode && mode === 'paused') listen(); };
  const resume = () => { if (!alive) return; if (tapMode) { set('paused'); tip.textContent = t.lmTip; } else listen(); };
  // Voice commands that steer the screen itself — done at once, no AI needed.
  const ack = async (x: string) => { vx.textContent = x; await say(x); level = 0; };
  async function command(said: string): Promise<boolean> {
    const x = said.toLowerCase().replace(/[.!?,;:]+/g, ' ').replace(/^(vaxo|ваксо|вакс|vax)\s+/, '').replace(/\s+/g, ' ').trim();
    if (/^(стоп|пауза|хватит|замолчи|тихо|stop|pause|be quiet)$/.test(x)) { stopTalk(); set('paused'); return true; }
    if (/^(повтори|ещё раз|еще раз|повтори ещё раз|repeat|say it again)$/.test(x)) { if (lastReply) { set('talk'); await say(lastReply); level = 0; } return true; }
    if (/(закрой|выключи|заверши|выйди из)\s+(голосов|режим)|^(пока|до свидания|close voice mode|bye)$/.test(x)) { await ack(t.bye); close(); return true; }
    if (/(покажи|включи|переключи на|show)\s+(енот|єнот|the raccoon|raccoon|vax)/.test(x)) { d.dataset.face = 'vax'; store.set('vx_face', 'vax'); paintCtl(); paintFace(); await ack(t.ok); return true; }
    if (/(покажи|включи|show)\s+(живого|живий|живого vax|live vax|the live vax)/.test(x)) { d.dataset.face = 'live'; store.set('vx_face', 'live'); paintCtl(); paintFace(); setLive(mode); await ack(t.ok); return true; }
    if (/(покажи|включи|переключи на|show)\s+(ядро|the core|core)/.test(x)) { d.dataset.face = 'core'; store.set('vx_face', 'core'); paintCtl(); paintFace(); await ack(t.ok); return true; }
    const vm = x.match(/(говори|голос|use the)\s+(?:\S+\s+)?(тёпл|тепл|делов|енерг|энерг|мягк|м.як|warm|business|energetic|soft)/);
    if (vm) { const k = /тёпл|тепл|warm/.test(vm[2]) ? 'warm' : /делов|business/.test(vm[2]) ? 'calm' : /жив|жвав|lively|нерг|energetic/.test(vm[2]) ? 'lively' : /друж|friendly/.test(vm[2]) ? 'friendly' : /мягк|м.як|soft/.test(vm[2]) ? 'soft' : 'vax'; voice = k; store.set('vx_voice', k); paintCtl(); await ack(t.ok); return true; }
    if (/(включи|увімкни|turn on)\s+камер|camera on/.test(x)) { if (!cam) { camb.click(); await new Promise((ok) => setTimeout(ok, 1200)); } await ack(t.ok); return true; }
    if (/(выключи|вимкни|turn off)\s+камер|camera off/.test(x)) { if (cam) camb.click(); await ack(t.ok); return true; }
    if (/(открой|покажи|відкрий|покажи|open|show)\s+(мой |мій |my )?(город|місто|око|всевидящее око|всевидюче око|city|the city|eye)/.test(x) && H.city) { await ack(t.ok); close(); H.city(); return true; }
    if (/^(новый|нова|new)\s+(чат|разговор|розмова|chat)/.test(x) && H.fresh) { H.fresh(); setTimeout(refresh, 300); await ack(t.ok); return true; }
    const go = x.match(/^(?:открой|відкрий|перейди(?: в| на| до)?|покажи|open|go to)\s+(?:чат|разговор|розмову|проект|проєкт|chat|project)?\s*[«"]?(.{2,60}?)[»"]?$/);
    if (go && H.go) { const okk = await H.go(go[1]); setTimeout(refresh, 400); await ack(okk ? t.opened : t.noFind); return true; }
    return false;
  }
  const chips = $('.v-chips');
  const paintChips = (show: boolean) => {
    chips.replaceChildren();
    if (!show) return;
    for (const [label, run] of [[t.again, () => command(lang === 'en' ? 'repeat' : 'повтори')], [t.shorter, () => turn(t.shorterQ)], [t.more, () => turn(t.moreQ)], [t.nextQ, () => turn(t.nextQ2)]] as [string, () => unknown][]) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.onclick = () => { interrupt(); run(); }; chips.append(b);
    }
  };
  // Stop listening/speaking right now (typed text or a chip takes over).
  let skipRec = false;
  const interrupt = () => { lgen++; stopTalk(); try { recog?.abort(); } catch { /* */ } if (rec?.state === 'recording') { skipRec = true; rec.stop(); } };
  const turn = async (q: string) => { if (!(await command(q))) { await handle(q); return; } if (alive && (mode as string) !== 'paused') resume(); };
  const typeF = $<HTMLFormElement>('.v-type'), typeI = typeF.querySelector('input')!;
  typeF.onsubmit = (e) => { e.preventDefault(); const q = typeI.value.trim(); if (!q) return; typeI.value = ''; interrupt(); turn(q); };
  // One turn: the words heard → VAXO works → speaks → listens again.
  async function handle(said: string) {
    paintChips(false);
    tip.textContent = t.tap; me.textContent = '«' + said + '»'; vx.textContent = ''; setTimeout(refresh, 300);
    const s1 = task(t.s1);
    const work = WORK.find(([re]) => re.test(said))![1][lang] || WORK[WORK.length - 1][1].en;
    const s2t = setTimeout(() => { s1.classList.add('v-ok'); task(work); }, 900);
    if (!fillSrc) { set('think'); level = 0; }
    // The guessed steps above show at once; as soon as the server opens the task, its real steps replace them.
    const real = (tk: { title: string; status: string; steps: { label: string; s: string }[] } | null) => {
      if (!tk) return;
      tasks.querySelector('.v-idle')?.remove(); tasks.querySelectorAll('.v-tk').forEach((e) => e.remove());
      for (const x of [...tk.steps].reverse()) { const e = task((x.s === 'done' ? '✓ ' : x.s === 'failed' ? '✕ ' : x.s === 'doing' ? '… ' : '○ ') + x.label); if (x.s === 'done') e.classList.add('v-ok'); if (x.s === 'failed') e.classList.add('v-err'); }
    };
    // 03.12: a spoken turn goes to the fast voice brain first (/api/voice): it answers in a second and Vax starts talking
    // at the first phrase. Only real work (or a photo from the camera) goes to the full workspace agent.
    const fast = cam ? 'fail' : await fastTurn(said, () => clearTimeout(s2t));
    if (fast === 'done') {
      clearTimeout(s2t); tasks.querySelectorAll('.v-tk').forEach((e) => e.classList.add('v-ok'));
      await new Promise((ok) => setTimeout(ok, 500)); // the room echo of VAXO's own voice dies down first
      if (alive && (mode === 'talk' || mode === 'think')) resume();
      return;
    }
    if (fast === 'work') set('think');
    const tp = H.taskNow ? setInterval(() => { H.taskNow!(true).then((tk) => { if (tk) { clearTimeout(s2t); real(tk); } }).catch(() => {}); }, 1500) : 0;
    const reply = await ask(said + (await frame()));
    clearTimeout(s2t); if (tp) clearInterval(tp);
    if (H.taskNow) await H.taskNow(false).then(real).catch(() => {});
    tasks.querySelectorAll('.v-tk').forEach((e) => e.classList.add('v-ok'));
    if (!alive) return;
    if (!reply?.text) { listen(); return; }
    const done = task(t.s3); done.classList.add('v-ok');
    if (reply.made) { const b = document.createElement('button'); b.type = 'button'; b.textContent = t.canvas + ' →'; b.onclick = () => { close(); opts.openResult?.(); }; done.append(b); }
    vx.textContent = ''; refresh(); lastReply = reply.text; paintChips(true);
    emote(reply.made ? 'excited' : emoOf(reply.text)); await say(reply.text); level = 0; setTimeout(() => emote('neutral'), 1500);
    await new Promise((ok) => setTimeout(ok, 500)); // the room echo of VAXO's own voice dies down first
    if (alive && mode === 'talk') resume();
  }

  // The core follows the microphone while listening (both ways of listening use it).
  let meter: (() => void) | null = null;
  async function startMeter(): Promise<boolean> {
    try { stream ??= await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
    catch { set('paused'); tip.textContent = t.mic; return false; }
    mic ??= new AudioContext(); if (mic.state === 'suspended') await mic.resume().catch(() => {});
    if (!meter) {
      const src = mic.createMediaStreamSource(stream), an = mic.createAnalyser(); an.fftSize = 1024; src.connect(an);
      const buf = new Uint8Array(an.fftSize);
      let on = true; meter = () => { on = false; src.disconnect(); };
      const loop = () => { if (!on || !alive) return; if (mode === 'listen' || mode === 'hear') { an.getByteTimeDomainData(buf); let x = 0; for (const v of buf) x += (v - 128) ** 2; level = Math.min(1, Math.sqrt(x / buf.length) / 18); } requestAnimationFrame(loop); };
      loop();
    }
    return true;
  }

  // 20.11 (tested on Dmitry's Mac): the browser's own recognition hears speech but Google's service never answers there,
  // so it cannot be the main path. Now: the recorder ALWAYS listens and catches the end of the phrase itself (threshold
  // adapts to the microphone), Whisper on our server makes the text. The browser's recognition runs alongside only for
  // live captions; if it gives a final text in time, we use it and skip Whisper.
  const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  let srOff = !SR, recog: any = null, deadMic = false, lgen = 0;
  const LOC: Record<string, string> = { ru: 'ru-RU', ua: 'uk-UA', en: 'en-US' };
  // Whisper invents these on silence or background noise — never treat them as the person's words.
  const FAKE = /ии-помощник|^(\s*(ваксо|vaxo|вакс|vax)[\s,.!?]*){2,}$|субтитр|продолжение следует|спасибо за просмотр|подписывайтесь на канал|редактор субтитров|корректор|amara\.org|thanks for watching|subscribe to|DimaTorzok/i;
  // 04.12: latency of every spoken turn (end of the phrase → text → first sound), read by tests: window.__vxLat
  const LAT: Record<string, number | string>[] = ((window as any).__vxLat ||= []);
  let lat: Record<string, number | string> = {};
  const mark = (k: string, v?: number | string) => { lat[k] = v ?? Math.round(performance.now()); };
  /** The words so far clearly break off: a joining word, a preposition, a «э-э», a comma or «…» at the end. */
  const unfinished = (x: string) => {
    const s0 = x.trim().toLowerCase(); if (!s0) return false;
    if (/[,;:\-–—…]$|\.\.\.$/.test(s0)) return true;
    const w = s0.replace(/[.!?]+$/, '').split(/\s+/).pop() || '';
    return /^(э+|э-э+|м+|хм+|эм+|ну+|и|а|но|или|что|чтобы|потому|если|когда|в|во|на|с|со|к|по|для|о|об|у|от|из|за|про|как|который|которая|которые|то|ещё|еще|э|ээ|эм|ну|мм|хм|і|й|та|але|або|що|щоб|якщо|коли|з|до|від|which|and|but|or|so|because|that|to|of|for|with|in|on|the|a|an|if|when|uh|um|er)$/.test(w);
  };
  /** 05.12 (live test, slow speech): a person often first sets the scene («I want to open a café… the room is small…») and
   *  only then asks. Until there is a question or a request in what was said, a pause is a pause, not the end. */
  const noAskYet = (x: string) => {
    const s0 = x.trim().toLowerCase(); if (!s0) return false;
    if (/\?\s*$/.test(s0) || s0.split(/\s+/).length <= 4) return false;
    return !/(\?|расскаж|подскаж|помоги|помож|сделай|создай|напиши|придумай|объясни|покажи|найди|посчитай|сравни|открой|как |сколько|что |какой|какая|какие|почему|зачем|где |когда |можно|нужно ли|стоит ли|хочу узнать|интересно|скажи|розкаж|підкаж|допоможи|зроби|створи|напиши|поясни|знайди|порахуй|скільки|чому|який|яка|які|how |what |which |why |where |when |can you|could you|please|tell me|help|make|write|show|find|explain)/.test(s0);
  };
  async function listen() {
    if (!alive) return;
    // 06.12 (slow device test): two listens at once heard one phrase twice and answered twice. Only the latest call goes
    // on; a recorder that is still running is not doubled; a pause or a typed question in between cancels it.
    const g = ++lgen;
    if (rec?.state === 'recording') return;
    set('listen'); me.textContent = '';
    if (!(await startMeter())) return;
    if (g !== lgen || !alive || (mode as string) !== 'listen' || (rec as MediaRecorder | null)?.state === 'recording') return;
    loadFills();
    let srFinal = '';
    if (!srOff) {
      try {
        const r = new SR(); recog = r;
        r.lang = LOC[lang] || 'en-US'; r.interimResults = true; r.continuous = true;
        r.onresult = (e: any) => { let fin = '', mid = ''; for (let i = 0; i < e.results.length; i++) { const x = e.results[i][0].transcript; if (e.results[i].isFinal) fin += x; else mid += x; } srFinal = fin.trim(); const live = (fin + mid).trim(); if (live) me.textContent = live; };
        r.onerror = (e: any) => { if (['network', 'service-not-allowed', 'not-allowed', 'audio-capture', 'language-not-supported'].includes(e.error)) srOff = true; };
        r.onend = () => { recog = null; };
        r.start();
      } catch { srOff = true; }
    }
    const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find((x) => { try { return MediaRecorder.isTypeSupported(x); } catch { return false; } }) || '';
    const r = new MediaRecorder(stream!, type ? { mimeType: type } : undefined); rec = r;
    const chunks: Blob[] = []; r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const an = mic!.createAnalyser(); an.fftSize = 1024; const src = mic!.createMediaStreamSource(stream!); src.connect(an);
    const buf = new Uint8Array(an.fftSize);
    // 04.12 speed: after ~0.28 s of quiet the words heard so far already go to recognition; if the person goes on, that
    // guess is thrown away. The phrase ends after 0.6 s of quiet (was 0.75 s).
    let spec: Promise<{ text?: string; raw?: unknown; segs?: unknown } | null> | null = null;
    const stt = (blob: Blob) => {
      const hint = (lang === 'en' ? 'open chat, go to project, new chat, repeat, shorter, more detail, raccoon, core, camera. ' : lang === 'ua' ? 'відкрий чат, перейди в проєкт, нова розмова, повтори, коротше, детальніше, єнот, ядро, камера. ' : 'открой чат, перейди в проект, новый разговор, повтори, короче, подробнее, енот, ядро, камера. ') + (H.vocab?.() || '');
      return fetch(`/api/stt?lang=${encodeURIComponent(lang)}&hint=${encodeURIComponent(hint.slice(0, 220))}`, { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob })
        .then((res) => (res.ok ? res.json() : null)).catch(() => null);
    };
    const guess = () => new Promise<{ text?: string } | null>((ok) => {
      const h = () => { r.removeEventListener('dataavailable', h); setTimeout(() => ok(stt(new Blob(chunks, { type: r.mimeType || type || 'audio/webm' }))), 0); };
      r.addEventListener('dataavailable', h);
      try { r.requestData(); } catch { r.removeEventListener('dataavailable', h); ok(null); }
    });
    let speechAt = 0;
    let specAt = 0, specText = '', specDone = false, doneNow = false;
    // 04.12 (Dmitry: «stops listening too early and interrupts — let the person finish calmly»): the turn ends only after
    // 2.0 s of quiet (05.12; was 1.6); if the words heard so far clearly break off («…и», «…потому что», «…для», «э-э», a comma) it waits
    // up to 3.5 s. While it waits a bar shows «listening — take your time» and a «Done» button answers at once.
    const WT = ({ ru: ['Слушаю — договаривайте спокойно', 'Готово'], ua: ['Слухаю — договорюйте спокійно', 'Готово'], en: ['Listening — take your time', 'Done'] } as Record<string, string[]>)[lang] || ['Listening — take your time', 'Done'];
    const wait = $('.v-wait'), waitBar = wait.querySelector('i') as HTMLElement;
    wait.querySelector('span')!.textContent = WT[0];
    const doneB = wait.querySelector('button')!; doneB.textContent = WT[1] + ' ✓'; doneB.onclick = () => { doneNow = true; };
    const hideWait = () => { wait.hidden = true; };
    let lastLoud = 0, spoke = false, quiet = 0, noise = 0, n = 0, voiced = 0, floor = 99, peak = 0, dead = 0; const start = Date.now();
    // setInterval, not requestAnimationFrame: it keeps listening even when the window is not in front.
    const iv = setInterval(() => {
      if (r.state !== 'recording') { clearInterval(iv); return; }
      an.getByteTimeDomainData(buf); let x = 0; for (const v of buf) x += (v - 128) ** 2; const rms = Math.sqrt(x / buf.length);
      const now = Date.now();
      // A microphone that went silent to the last bit (another app took it, headphones switched) never recovers by itself:
      // after ~2.5 s of pure zeros the stream is opened again.
      // 05.12 (live test): a quiet room with noise suppression also gives pure zeros, so while a phrase is being said zeros
      // are just a pause (it threw the phrase away and restarted when the end-of-phrase wait grew to 2–3.5 s). Only ~9 s
      // of zeros before anyone spoke means a dead microphone.
      dead = rms === 0 && !spoke ? dead + 1 : 0;
      if (dead > 150) { clearInterval(iv); deadMic = true; r.stop(); return; }
      // 20.11 (tested live): the room's noise floor drifts (a fan, a street), so it is tracked all the time — it falls at once
      // and rises slowly — and a phrase ends when the sound drops back near that floor or far below the phrase's own peak.
      floor = rms < floor ? rms : floor + (rms - floor) * 0.004;
      if (now - start < 450) { noise += rms; n++; return; }
      const thr = Math.max(3, Math.min((noise / Math.max(1, n)) * 2.6 + 1.6, floor * 2.4 + 1.6));
      const loud = rms > thr && (!spoke || rms > peak * 0.08);
      (window as any).__vxVM = { rms: Math.round(rms * 10) / 10, thr: Math.round(thr * 10) / 10, floor: Math.round(floor * 10) / 10, spoke, ac: mic?.state, q: spoke && quiet ? now - quiet : 0, voiced, spec: !!spec, sd: specDone, st: specText.slice(-40) };
      if (loud) { lastLoud = performance.now(); if (!spoke) { speechAt = now; set('hear'); if (!me.textContent) me.textContent = '…'; } spoke = true; quiet = 0; spec = null; specText = ''; specDone = false; hideWait(); voiced += 60; peak = Math.max(peak * 0.995, rms); }
      else if (spoke) {
        quiet ||= now;
        const q = now - quiet;
        if (!spec && voiced >= 650 && q > 700) { const my = guess(); spec = my; specAt = performance.now(); my.then((js) => { if (spec === my) { specText = String(js?.text || ''); specDone = true; } }); }
        // until the words are recognised it is not known whether the phrase broke off — keep listening (the answer needs
        // those words anyway, so this adds no delay)
        const open2 = (x: string) => unfinished(x) || noAskYet(x);
        const need = !spec || (specDone && !open2(specText)) ? 2000 : 3500;
        if (q > 350 && voiced >= 650) { wait.hidden = false; waitBar.style.setProperty('--w', String(Math.max(0, 1 - q / need))); }
        if (q > need || (q > 2000 && spec && specDone && !open2(specText)) || doneNow) { clearInterval(iv); hideWait(); r.stop(); }
      }
      // 06.12: the limit counts from the first word (it counted from the start of listening, so thinking 10 s and then
      // talking 25 s was cut mid-phrase): up to 60 s of talking; 30 s of nobody talking just restarts the recorder.
      if ((spoke && now - (speechAt || now) > 60000) || (!spoke && now - start > 30000)) { clearInterval(iv); r.stop(); }
    }, 60);
    r.onstop = async () => {
      src.disconnect(); hideWait();
      const live = recog; recog = null; try { live?.stop(); } catch { /* */ }
      if (deadMic) { deadMic = false; meter?.(); meter = null; stream?.getTracks().forEach((x) => x.stop()); stream = null; if (alive && mode !== 'paused') listen(); return; }
      if (skipRec) { skipRec = false; return; }
      if (!alive || mode === 'paused') return;
      if (!spoke || voiced < 650) { listen(); return; } // a cough or a click is not a phrase
      if (talkPeak && peak < talkPeak * 0.42) { me.textContent = ''; tip.textContent = t.far; listen(); return; } // people talking further away
      lat = { eos: Math.round(lastLoud), stop: Math.round(performance.now()), ...(spec ? { spec: Math.round(specAt) } : {}) }; LAT.push(lat); if (LAT.length > 20) LAT.shift();
      // a real phrase (not «стоп» / «да») gets the instant reaction; a short command is just done
      if (!(voiced >= 900 && playFill())) set('think');
      await new Promise((ok) => setTimeout(ok, srOff ? 0 : 150)); // a moment for the live recognition's final words
      let said = srFinal;
      if (!said) {
        if (!srOff) srOff = true; // heard speech but no text from the browser → Whisper from now on
        const js = (await (spec || stt(new Blob(chunks, { type: r.mimeType || type || 'audio/webm' })))) as { text?: string; raw?: unknown; segs?: unknown } | null;
        said = (js?.text || '').trim();
        const H2 = ((window as any).__vxHeard ||= []); H2.push({ said, raw: js?.raw, segs: js?.segs, ms: Date.now() - start, voiced }); if (H2.length > 8) H2.shift();
      }
      mark('text'); mark('said', said);
      if (!said || FAKE.test(said) || said.replace(/[^\p{L}]/gu, '').length < 2) { me.textContent = ''; listen(); return; }
      if (await command(said)) { if (alive && (mode as string) !== 'paused') resume(); return; }
      talkPeak = talkPeak ? talkPeak * 0.7 + peak * 0.3 : peak;
      handle(said);
    };
    // 10.12: a microphone that gives no usable sound (blocked device, busy by another app) — say so instead of an uncaught error
    try { r.start(250); } catch { rec = null; set('paused'); tip.textContent = t.mic; }
  }

  cv.onclick = () => {
    if (mode === 'talk') { stopTalk(); listen(); return; }
    if (mode === 'paused') { listen(); return; }
    if (mode === 'listen' || mode === 'hear') { set('paused'); try { recog?.abort(); } catch { /* */ } if (rec?.state === 'recording') rec.stop(); }
  };
  const camb = $<HTMLButtonElement>('.v-camb');
  camb.onclick = async () => {
    if (cam) { cam.getTracks().forEach((x) => x.stop()); cam = null; video.hidden = true; camb.textContent = '📷 ' + t.cam; camb.setAttribute('aria-pressed', 'false'); return; }
    try {
      cam = await navigator.mediaDevices.getUserMedia({ video: /Android|iPhone|iPad/i.test(navigator.userAgent) ? { facingMode: 'environment' } : true });
      video.srcObject = cam; video.muted = true; video.hidden = false; await video.play().catch(() => {}); camb.textContent = '📷 ' + t.camOff; camb.setAttribute('aria-pressed', 'true');
    } catch (e) { tip.textContent = t.camErr + ' (' + ((e as Error)?.name || 'error') + ')'; }
  };
  function close() {
    alive = false; head.destroy(); pc.destroy(); clearInterval(clk); stopTalk(); try { recog?.abort(); if (rec?.state === 'recording') rec.stop(); } catch { /* */ } meter?.();
    stream?.getTracks().forEach((x) => x.stop()); cam?.getTracks().forEach((x) => x.stop()); mic?.close().catch(() => {}); actx?.close().catch(() => {});
    try { unmount?.(); } catch { /* */ }
    if (d.open) d.close(); d.remove(); opts.onClose?.();
  }
  $('.v-x').onclick = close; $('.v-end').onclick = close; d.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  if (opts.first) { startMeter().then(() => handle(opts.first!)); } else if (tapMode) { set('paused'); tip.textContent = t.lmTip; startMeter(); } else listen();
}
