// Live mode (07.12.2026, Dmitry: «голос с камерой в реальном времени, как в ChatGPT»). Audio goes to /api/live as 16 kHz
// PCM, Vax answers as 24 kHz PCM that starts playing at once; the person can interrupt at any moment. The server proxies
// Gemini Live and charges the plan volume (worker/live.ts).
// v2 (07.12 night, Dmitry): 1) three looks — the Core, Live Vax (the cartoon Vax in clips), the Vax hologram (particles);
// 2) screen sharing: the whole screen, a window, a tab, or a part of the screen picked with the mouse; 3) a docked card, so
// the workspace stays usable while talking (it docks by itself when Vax starts work in the chat); 4) Vax can start real
// work in the chat (do_in_chat) and open the All-seeing Eye (open_eye) — the old voice mode could act, so does this one.
import { createVaxLip } from './vaxlip';
import { createVaxCore } from './vaxcore';
import { createVaxParticles } from './vaxparticles';
import type { HeadMode } from './vaxhead';

type Face = 'core' | 'live' | 'holo';
type Tools = { do_in_chat?: (task: string, chat: number) => Promise<string | void> | string | void; open_eye?: () => void; show_in_city?: (q: string) => string };
type Opts = { lang: string; chat?: () => number; onClose?: (changed: boolean, chat: number) => void; fallback?: () => void; tools?: Tools; start?: 'cam' | 'screen'; dock?: boolean; context?: string };
const T: Record<string, Record<string, string>> = {
  ru: { conn: 'Подключаюсь…', listen: 'Слушаю', talk: 'Говорю', think: 'Думаю', muted: 'Микрофон выключен', cam: 'Камера', flip: 'Сменить камеру', mute: 'Микрофон', end: 'Завершить', type: 'Написать…', send: 'Отправить', hint: 'Говорите — можно перебивать. Покажите камеру или экран, и Vax увидит. Попросите сделать сайт, документ или таблицу — он запустит работу в чате.', signin: 'Живой режим — для тех, кто вошёл в аккаунт.', off: 'Живой режим сейчас недоступен — открываю обычный голосовой режим.', volume: 'Объём тарифа на этот период закончился. Он обновится в начале следующего периода; можно перейти на тариф выше.', day_cap: 'Живой голос на сегодня приостановлен: дневной лимит платформы исчерпан. Пишите в чат — Vax ответит.', free_used: 'Бесплатные минуты живого режима в этом месяце закончились ({m} мин). На любом платном тарифе он входит в объём.', upstream: 'Связь с голосовым сервером прервалась.', mic: 'Нужен доступ к микрофону: значок у адреса сайта → Микрофон → Разрешить.', camErr: 'Камера недоступна — разрешите её у адреса сайта.', scrErr: 'Показ экрана отменён или недоступен в этом браузере.', reconnect: 'Переподключаюсь…', freeLeft: 'Бесплатно: {m} мин в этом месяце', saved: 'Разговор сохранён в чате.', screen: 'Показать экран', sAll: '🖥 Весь экран', sWin: '🪟 Окно', sTab: '🗂 Вкладка браузера', sReg: '✂️ Выделить область', sStop: '⏹ Перестать показывать', regH: 'Выделите мышью или пальцем область, которую видит Vax', regOk: 'Готово', regAll: 'Весь экран', fCore: 'Ядро', fLive: 'Живой Vax', fHolo: 'Голограмма', dock: 'Свернуть в угол — работать дальше', full: 'Развернуть', working: 'Делаю в чате: {t}', sharing: 'Vax видит ваш экран', eye: 'Открываю Око' },
  ua: { conn: 'Підключаюсь…', listen: 'Слухаю', talk: 'Говорю', think: 'Думаю', muted: 'Мікрофон вимкнено', cam: 'Камера', flip: 'Змінити камеру', mute: 'Мікрофон', end: 'Завершити', type: 'Написати…', send: 'Надіслати', hint: 'Говоріть — можна перебивати. Покажіть камеру чи екран, і Vax побачить. Попросіть зробити сайт, документ чи таблицю — він запустить роботу в чаті.', signin: 'Живий режим — для тих, хто увійшов в акаунт.', off: 'Живий режим зараз недоступний — відкриваю звичайний голосовий режим.', volume: 'Обсяг тарифу на цей період закінчився. Він оновиться на початку наступного періоду; можна перейти на вищий тариф.', day_cap: 'Живий голос на сьогодні призупинено: денний ліміт платформи вичерпано. Пишіть у чат — Vax відповість.', free_used: 'Безкоштовні хвилини живого режиму цього місяця закінчилися ({m} хв). На будь-якому платному тарифі він входить в обсяг.', upstream: 'Звʼязок із голосовим сервером перервався.', mic: 'Потрібен доступ до мікрофона: значок біля адреси сайту → Мікрофон → Дозволити.', camErr: 'Камера недоступна — дозвольте її біля адреси сайту.', scrErr: 'Показ екрана скасовано або він недоступний у цьому браузері.', reconnect: 'Перепідключаюсь…', freeLeft: 'Безкоштовно: {m} хв цього місяця', saved: 'Розмову збережено в чаті.', screen: 'Показати екран', sAll: '🖥 Увесь екран', sWin: '🪟 Вікно', sTab: '🗂 Вкладка браузера', sReg: '✂️ Виділити область', sStop: '⏹ Перестати показувати', regH: 'Виділіть мишею чи пальцем область, яку бачить Vax', regOk: 'Готово', regAll: 'Увесь екран', fCore: 'Ядро', fLive: 'Живий Vax', fHolo: 'Голограма', dock: 'Згорнути в кут — працювати далі', full: 'Розгорнути', working: 'Роблю в чаті: {t}', sharing: 'Vax бачить ваш екран', eye: 'Відкриваю Око' },
  en: { conn: 'Connecting…', listen: 'Listening', talk: 'Speaking', think: 'Thinking', muted: 'Mic is off', cam: 'Camera', flip: 'Switch camera', mute: 'Microphone', end: 'End', type: 'Type…', send: 'Send', hint: 'Just talk; you can interrupt. Show your camera or screen and Vax sees it. Ask for a site, a document or a table and he starts the work in the chat.', signin: 'Live mode is for signed-in people.', off: 'Live mode is unavailable right now: opening the regular voice mode.', volume: 'Your plan volume for this period is used up. It renews at the start of the next period, or you can move up a plan.', day_cap: 'Live voice is paused for today: the platform daily limit is used up. Type in the chat and Vax will answer.', free_used: 'This month\'s free live minutes are used ({m} min). On any paid plan live mode is part of the volume.', upstream: 'The connection to the voice server dropped.', mic: 'Microphone access is needed: the icon by the address → Microphone → Allow.', camErr: 'Camera unavailable: allow it by the address.', scrErr: 'Screen sharing was cancelled or is not available in this browser.', reconnect: 'Reconnecting…', freeLeft: 'Free: {m} min this month', saved: 'The conversation is saved in the chat.', screen: 'Share screen', sAll: '🖥 Whole screen', sWin: '🪟 A window', sTab: '🗂 A browser tab', sReg: '✂️ Pick an area', sStop: '⏹ Stop sharing', regH: 'Drag over the area Vax should see', regOk: 'Done', regAll: 'Whole screen', fCore: 'Core', fLive: 'Live Vax', fHolo: 'Hologram', dock: 'Dock to the corner and keep working', full: 'Full screen', working: 'Making it in the chat: {t}', sharing: 'Vax sees your screen', eye: 'Opening the Eye' },
};
const CSS = `
.vlive{position:fixed;inset:0;z-index:2147483000;background:#05070b;color:#eef0f4;font:15px/1.45 Inter,system-ui,sans-serif;display:flex;flex-direction:column;overflow:hidden;animation:vlIn .35s ease both}
@keyframes vlIn{from{opacity:0;transform:scale(.98)}}
.vlive>video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .4s;background:#000}
.vlive.cam>video{opacity:1}.vlive.scr>video{object-fit:contain}
.vlive .vl-shade{position:absolute;inset:0;background:linear-gradient(#05070bcc,#05070b00 22%,#05070b00 60%,#05070be6);opacity:0;transition:opacity .4s;pointer-events:none}
.vlive.cam .vl-shade{opacity:1}
.vlive .vl-top{position:relative;z-index:2;display:flex;align-items:center;gap:8px;padding:max(14px,env(safe-area-inset-top)) 16px 0;flex-wrap:wrap}
.vlive .vl-st{font:700 11px ui-monospace,monospace;letter-spacing:.12em;text-transform:uppercase;padding:6px 12px;border-radius:999px;background:#ffffff14;border:1px solid #ffffff22}
.vlive .vl-faces{display:flex;gap:2px;padding:3px;border-radius:999px;background:#ffffff10;border:1px solid #ffffff1f}
.vlive .vl-faces button{border:0;background:none;color:#c9cfda;font:600 12px Inter,sans-serif;padding:5px 11px;border-radius:999px;cursor:pointer}
.vlive .vl-faces button[aria-pressed="true"]{background:#fff;color:#05070b}
.vlive .vl-free{font-size:12px;color:#aab2c0}
.vlive .vl-sp{flex:1}
.vlive .vl-ic{width:36px;height:36px;border-radius:50%;border:1px solid #ffffff26;background:#ffffff12;color:#fff;display:grid;place-items:center;cursor:pointer}
.vlive .vl-ic svg{width:18px;height:18px}
.vlive .vl-stage{position:relative;flex:1;display:grid;place-items:center;min-height:0}
.vlive .vl-orb{position:relative;width:min(70vw,48vh);aspect-ratio:1;transition:width .45s cubic-bezier(.2,.8,.2,1),top .45s,right .45s;will-change:width;contain:layout paint}
.vlive .vl-orb>canvas{position:absolute;inset:-22%;width:144%;height:144%}
.vlive .vl-face{position:absolute;inset:8%;border-radius:50%;overflow:hidden}
.vlive .vl-face>*{position:absolute;inset:0;width:100%!important;height:100%!important}
.vlive .vl-face .v-vid{box-shadow:none!important}
.vlive[data-face="holo"] .vl-face{inset:-6%;overflow:visible;border-radius:0}.vlive[data-face="core"] .vl-face{inset:-22%;overflow:visible;border-radius:0} /* the particle raccoon draws its own disc */
.vlive.cam .vl-orb{position:absolute;right:16px;top:8px;width:min(24vw,118px)}
.vlive .vl-cap{position:relative;z-index:2;min-height:3.2em;max-height:30vh;overflow:hidden;padding:0 22px;text-align:center;font-size:clamp(16px,2.3vw,21px);line-height:1.4;text-shadow:0 1px 8px #000}
.vlive .vl-cap .u{color:#9fe7f2;font-size:.82em;display:block;margin-bottom:4px;opacity:.85}
.vlive .vl-hint{position:relative;z-index:2;text-align:center;color:#8b93a3;font-size:13px;padding:6px 22px 0;max-width:720px;margin:0 auto}
.vlive .vl-type{position:relative;z-index:2;display:flex;gap:8px;padding:10px 16px 0;max-width:640px;width:100%;margin:0 auto}
.vlive .vl-type input{flex:1;min-width:0;background:#ffffff12;border:1px solid #ffffff26;border-radius:999px;color:inherit;padding:10px 16px;font:inherit}
.vlive .vl-bar{position:relative;z-index:2;display:flex;justify-content:center;gap:16px;padding:14px 16px max(18px,env(safe-area-inset-bottom))}
.vlive .vl-b{width:56px;height:56px;border-radius:50%;border:0;background:#ffffff1c;color:#fff;display:grid;place-items:center;cursor:pointer;transition:background .2s,transform .15s}
.vlive .vl-b:active{transform:scale(.93)}.vlive .vl-b[aria-pressed="true"]{background:#fff;color:#05070b}
.vlive .vl-b.end{background:#e5484d}.vlive .vl-b[hidden]{display:none}
.vlive .vl-b svg{width:23px;height:23px}
.vlive .vl-menu{position:absolute;z-index:5;bottom:96px;left:50%;transform:translateX(-50%);background:#141924f2;border:1px solid #ffffff24;border-radius:16px;padding:6px;display:grid;min-width:230px;box-shadow:0 18px 50px #0009}
.vlive .vl-menu button{border:0;background:none;color:#eef0f4;text-align:left;font:500 14px Inter,sans-serif;padding:10px 12px;border-radius:10px;cursor:pointer}
.vlive .vl-menu button:hover{background:#ffffff14}
.vlive .vl-msg{position:absolute;z-index:6;left:50%;top:18%;transform:translateX(-50%);max-width:min(90%,520px);background:#141924ee;border:1px solid #ffffff22;border-radius:16px;padding:14px 18px;text-align:center}
.vlive .vl-work{position:absolute;z-index:4;left:50%;top:64px;transform:translateX(-50%);max-width:min(92%,560px);background:#f2a93b;color:#1a1206;font-weight:600;border-radius:999px;padding:8px 16px;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;animation:vlIn .3s}
.vlive .vl-reg{position:absolute;inset:0;z-index:8;background:#000d;display:grid;grid-template-rows:auto 1fr auto;gap:10px;padding:16px}
.vlive .vl-reg p{margin:0;text-align:center}
.vlive .vl-reg .box{position:relative;min-height:0;display:grid;place-items:center;touch-action:none;cursor:crosshair}
.vlive .vl-reg canvas{max-width:100%;max-height:100%;border-radius:8px}
.vlive .vl-reg .sel{position:absolute;border:2px solid #f2a93b;background:#f2a93b22;box-shadow:0 0 0 9999px #0008;pointer-events:none}
.vlive .vl-reg .row{display:flex;gap:10px;justify-content:center}
.vlive .vl-reg .row button{border:0;border-radius:999px;padding:10px 18px;font:600 14px Inter,sans-serif;cursor:pointer}
/* docked: a card in the corner, the workspace behind it keeps working */
.vlive.dock{inset:auto 16px 16px auto;width:min(360px,calc(100vw - 32px));height:min(560px,calc(100vh - 32px));border-radius:24px;border:1px solid #ffffff26;box-shadow:0 24px 70px #000a,0 0 0 1px #0006}
.vlive.dock .vl-top{padding:10px 10px 0;gap:6px}.vlive.dock .vl-faces button{padding:4px 8px;font-size:11px}.vlive.dock .vl-free{display:none}
.vlive.dock .vl-hint{display:none}.vlive.dock .vl-cap{font-size:15px;max-height:22vh}
.vlive.dock .vl-orb{width:min(52%,200px)}.vlive.dock.cam .vl-orb{width:78px;right:10px;top:4px}
.vlive.dock .vl-b{width:46px;height:46px}.vlive.dock .vl-bar{gap:10px;padding:10px}
.vlive.dock .vl-menu{bottom:70px}
@media (max-width:640px){.vlive.dock{inset:auto 8px 8px 8px;width:auto;height:min(460px,70vh)}.vlive .vl-faces button{padding:5px 8px}}
`;
const svg = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICON = {
  mic: svg('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
  micOff: svg('<path d="M3 3l18 18M9 9v2a3 3 0 0 0 5.1 2.1M15 9.3V6a3 3 0 0 0-5.7-1.3M19 11a7 7 0 0 1-1.1 3.8M5 11a7 7 0 0 0 11.4 5.4M12 18v3"/>'),
  cam: svg('<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3z"/>'),
  scr: svg('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'),
  flip: svg('<path d="M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5"/>'),
  end: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  dock: svg('<path d="M14 10l6-6M20 9V4h-5M10 14l-6 6M4 15v5h5"/>'),
  full: svg('<path d="M4 9V4h5M20 15v5h-5M4 4l6 6M20 20l-6-6"/>'),
};
const WORKLET = `class P extends AudioWorkletProcessor{constructor(){super();this.r=sampleRate/16000;this.acc=0;this.sum=0;this.n=0;this.buf=new Int16Array(1600);this.i=0}
process(inp){const c=inp[0]&&inp[0][0];if(!c)return true;let lv=0;for(let k=0;k<c.length;k++){const x=c[k];lv+=x*x;this.sum+=x;this.n++;this.acc+=1;if(this.acc>=this.r){this.acc-=this.r;const v=Math.max(-1,Math.min(1,this.sum/this.n));this.sum=0;this.n=0;this.buf[this.i++]=v<0?v*32768:v*32767;if(this.i===this.buf.length){this.port.postMessage({pcm:this.buf.buffer.slice(0)});this.i=0}}}
this.port.postMessage({lv:Math.sqrt(lv/c.length)});return true}}registerProcessor('vx-cap',P)`;

const b64 = (buf: ArrayBuffer) => { let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s: string) => { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; };
const store = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private */ } } };
/** A random id of this browser: the free minutes are shared by every account on one device (worker/live.ts). */
const deviceId = () => { let d = store.get('vx_dev'); if (!d) { d = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join(''); store.set('vx_dev', d); } return d; };

export function liveSupported(): boolean {
  return typeof WebSocket !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof AudioWorkletNode !== 'undefined';
}
export const screenSupported = () => !!navigator.mediaDevices?.getDisplayMedia;

let current: { dock: (on: boolean) => void; screen: () => void; cam: () => void } | null = null;
/** The open call, if any (the workspace and the Eye use it to bring the call forward instead of opening a second one). */
export const liveOpen = () => current;

export async function openLive(o: Opts): Promise<void> {
  if (current) { if (o.start === 'screen') current.screen(); else if (o.start === 'cam') current.cam(); return; }
  const L = T[o.lang] || T.en;
  if (!document.getElementById('vlive-css')) { const st = document.createElement('style'); st.id = 'vlive-css'; st.textContent = CSS; document.head.append(st); }
  const root = document.createElement('div'); root.className = 'vlive'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'VAXO Live');
  let face: Face = (['core', 'live', 'holo'] as Face[]).includes(store.get('vx_live_face') as Face) ? (store.get('vx_live_face') as Face) : 'live';
  root.dataset.face = face;
  root.innerHTML = `<video playsinline muted></video><div class="vl-shade"></div>
    <div class="vl-top"><span class="vl-st"></span><div class="vl-faces" role="group"><button type="button" data-f="core">${L.fCore}</button><button type="button" data-f="live">${L.fLive}</button><button type="button" data-f="holo">${L.fHolo}</button></div><span class="vl-free"></span><span class="vl-sp"></span><button type="button" class="vl-ic" data-k="dock"></button></div>
    <div class="vl-stage"><div class="vl-orb"><canvas width="720" height="720"></canvas><div class="vl-face"></div></div></div>
    <div class="vl-cap" aria-live="polite"></div><div class="vl-hint"></div>
    <form class="vl-type"><input type="text" autocomplete="off"><button class="vl-b" type="submit" style="width:44px;height:44px" aria-label="">${svg('<path d="M5 12h14M13 6l6 6-6 6"/>')}</button></form>
    <div class="vl-bar"><button class="vl-b" data-k="mic" aria-pressed="false"></button><button class="vl-b" data-k="cam" aria-pressed="false"></button><button class="vl-b" data-k="scr" aria-pressed="false"></button><button class="vl-b" data-k="flip" hidden></button><button class="vl-b end" data-k="end"></button></div>`;
  document.body.append(root);
  const $ = <E extends Element>(s: string) => root.querySelector(s) as E;
  const video = $<HTMLVideoElement>('video'), cv = $<HTMLCanvasElement>('.vl-orb canvas'), faceBox = $<HTMLElement>('.vl-face'), st = $<HTMLElement>('.vl-st'), cap = $<HTMLElement>('.vl-cap'), freeEl = $<HTMLElement>('.vl-free');
  const bMic = $<HTMLButtonElement>('[data-k="mic"]'), bCam = $<HTMLButtonElement>('[data-k="cam"]'), bScr = $<HTMLButtonElement>('[data-k="scr"]'), bFlip = $<HTMLButtonElement>('[data-k="flip"]'), bEnd = $<HTMLButtonElement>('[data-k="end"]'), bDock = $<HTMLButtonElement>('[data-k="dock"]');
  const form = $<HTMLFormElement>('.vl-type'), inp = form.querySelector('input')!;
  inp.placeholder = L.type; (form.querySelector('button') as HTMLButtonElement).setAttribute('aria-label', L.send);
  const label = (b: HTMLButtonElement, icon: string, t: string) => { b.innerHTML = icon; b.title = t; b.setAttribute('aria-label', t); };
  label(bMic, ICON.mic, L.mute); label(bCam, ICON.cam, L.cam); label(bScr, ICON.scr, L.screen); label(bFlip, ICON.flip, L.flip); label(bEnd, ICON.end, L.end);
  if (!screenSupported()) bScr.hidden = true;
  $<HTMLElement>('.vl-hint').textContent = L.hint;
  let state: 'conn' | 'listen' | 'think' | 'talk' | 'muted' = 'conn';
  const setState = (s: typeof state) => { state = s; st.textContent = L[s === 'conn' ? 'conn' : s]; };
  setState('conn');
  const say = (t: string, ms = 0) => { const m = document.createElement('div'); m.className = 'vl-msg'; m.textContent = t; root.append(m); if (ms) setTimeout(() => m.remove(), ms); return m; };

  // ——— docked or full screen ———
  const setDock = (on: boolean) => { root.classList.toggle('dock', on); label(bDock, on ? ICON.full : ICON.dock, on ? L.full : L.dock); store.set('vx_live_dock', on ? '1' : '0'); };
  setDock(o.dock ?? store.get('vx_live_dock') === '1');
  bDock.onclick = () => setDock(!root.classList.contains('dock'));

  // ——— audio out (24 kHz PCM from Google) ———
  const out = new AudioContext();
  const gain = out.createGain(); const an = out.createAnalyser(); an.fftSize = 512; gain.connect(an); an.connect(out.destination);
  let playAt = 0; const playing = new Set<AudioBufferSourceNode>();
  const play = (pcm: ArrayBuffer) => {
    const i16 = new Int16Array(pcm); if (!i16.length) return;
    const buf = out.createBuffer(1, i16.length, 24000); const ch = buf.getChannelData(0);
    for (let i = 0; i < i16.length; i++) ch[i] = i16[i] / 32768;
    const src = out.createBufferSource(); src.buffer = buf; src.connect(gain);
    playAt = Math.max(playAt, out.currentTime + 0.04); src.start(playAt); playAt += buf.duration;
    playing.add(src); src.onended = () => { playing.delete(src); if (!playing.size && state === 'talk') setState(muted ? 'muted' : 'listen'); };
    if (state !== 'talk') setState('talk');
  };
  const hush = () => { for (const s of playing) { try { s.stop(); } catch { /* done */ } } playing.clear(); playAt = 0; };

  // ——— mic in ———
  let stream: MediaStream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); }
  catch { say(L.mic); setTimeout(() => { out.close().catch(() => {}); root.remove(); o.onClose?.(false, 0); }, 4000); return; }
  const inCtx = new AudioContext();
  inCtx.resume().catch(() => {}); out.resume().catch(() => {});
  await inCtx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' })));
  const node = new AudioWorkletNode(inCtx, 'vx-cap'); inCtx.createMediaStreamSource(stream).connect(node);
  let micLv = 0, muted = false;

  // ——— what Vax sees: the camera or the screen (one at a time), one frame a second ———
  let camStream: MediaStream | null = null, scrStream: MediaStream | null = null, facing: 'user' | 'environment' = 'user', frameTimer = 0;
  let crop: { x: number; y: number; w: number; h: number } | null = null; // a part of the shared screen, 0..1
  const shot = document.createElement('canvas');
  let sending = false;
  const sendFrame = () => {
    const live = camStream || scrStream;
    if (sending || !live || !video.videoWidth || ws?.readyState !== 1) return;
    const vw = video.videoWidth, vh = video.videoHeight;
    const sx = crop ? crop.x * vw : 0, sy = crop ? crop.y * vh : 0, sw = crop ? crop.w * vw : vw, sh = crop ? crop.h * vh : vh;
    const max = scrStream ? 1280 : 768; // a screen needs more pixels to read its text
    const k = Math.min(1, max / Math.max(sw, sh));
    shot.width = Math.max(1, Math.round(sw * k)); shot.height = Math.max(1, Math.round(sh * k));
    shot.getContext('2d')!.drawImage(video, sx, sy, sw, sh, 0, 0, shot.width, shot.height);
    // 08.12: toBlob encodes off the main thread; toDataURL used to stall the face and the ring once a second
    sending = true;
    shot.toBlob((blob) => {
      if (!blob) { sending = false; return; }
      const fr = new FileReader();
      fr.onload = () => { sending = false; const data = String(fr.result).split(',')[1]; if (data && ws?.readyState === 1) ws.send(JSON.stringify({ realtimeInput: { video: { data, mimeType: 'image/jpeg' } } })); };
      fr.onerror = () => { sending = false; };
      fr.readAsDataURL(blob);
    }, 'image/jpeg', scrStream ? 0.78 : 0.7);
  };
  const startFrames = () => { clearInterval(frameTimer); frameTimer = window.setInterval(sendFrame, 1000); setTimeout(sendFrame, 300); };
  const camOff = () => { camStream?.getTracks().forEach((t) => t.stop()); camStream = null; if (!scrStream) { clearInterval(frameTimer); root.classList.remove('cam'); video.srcObject = null; } bCam.setAttribute('aria-pressed', 'false'); bFlip.hidden = true; };
  const scrOff = () => { scrStream?.getTracks().forEach((t) => t.stop()); scrStream = null; crop = null; if (!camStream) { clearInterval(frameTimer); root.classList.remove('cam'); video.srcObject = null; } root.classList.remove('scr'); bScr.setAttribute('aria-pressed', 'false'); };
  const camOn = async () => {
    try {
      scrOff(); camStream?.getTracks().forEach((t) => t.stop());
      camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } } });
      video.srcObject = camStream; video.style.transform = facing === 'user' ? 'scaleX(-1)' : ''; await video.play().catch(() => {});
      root.classList.add('cam'); bCam.setAttribute('aria-pressed', 'true');
      const devs = await navigator.mediaDevices.enumerateDevices().catch(() => [] as MediaDeviceInfo[]);
      bFlip.hidden = devs.filter((d) => d.kind === 'videoinput').length < 2;
      startFrames();
    } catch { say(L.camErr, 3500); }
  };
  // The part of the screen: the person drags a box over a still of the shared screen.
  const pickRegion = () => new Promise<void>((done) => {
    const w = document.createElement('div'); w.className = 'vl-reg';
    const still = document.createElement('canvas'); still.width = video.videoWidth; still.height = video.videoHeight; still.getContext('2d')!.drawImage(video, 0, 0);
    const box = document.createElement('div'); box.className = 'box'; box.append(still);
    const sel = document.createElement('div'); sel.className = 'sel'; sel.hidden = true; box.append(sel);
    const row = document.createElement('div'); row.className = 'row';
    const ok = document.createElement('button'); ok.textContent = L.regOk; ok.style.cssText = 'background:#f2a93b;color:#1a1206';
    const all = document.createElement('button'); all.textContent = L.regAll;
    row.append(all, ok); const p = document.createElement('p'); p.textContent = L.regH;
    w.append(p, box, row); root.append(w);
    let a: [number, number] | null = null, r: { x: number; y: number; w: number; h: number } | null = null;
    const rel = (e: PointerEvent): [number, number] => { const b = still.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), Math.min(1, Math.max(0, (e.clientY - b.top) / b.height))]; };
    const paint = () => { if (!r) return; const b = still.getBoundingClientRect(), o2 = box.getBoundingClientRect(); sel.hidden = false; Object.assign(sel.style, { left: b.left - o2.left + r.x * b.width + 'px', top: b.top - o2.top + r.y * b.height + 'px', width: r.w * b.width + 'px', height: r.h * b.height + 'px' }); };
    box.onpointerdown = (e) => { a = rel(e); box.setPointerCapture(e.pointerId); };
    box.onpointermove = (e) => { if (!a) return; const q = rel(e); r = { x: Math.min(a[0], q[0]), y: Math.min(a[1], q[1]), w: Math.abs(q[0] - a[0]), h: Math.abs(q[1] - a[1]) }; paint(); };
    box.onpointerup = () => { a = null; };
    const fin = (c: typeof r) => { crop = c && c.w > 0.03 && c.h > 0.03 ? c : null; w.remove(); done(); };
    ok.onclick = () => fin(r); all.onclick = () => fin(null);
  });
  const scrOn = async (kind: 'monitor' | 'window' | 'browser' | 'region') => {
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: kind === 'region' ? 'monitor' : kind, frameRate: { ideal: 5, max: 10 } } as MediaTrackConstraints, audio: false, selfBrowserSurface: 'include', surfaceSwitching: 'include' } as DisplayMediaStreamOptions);
      camOff(); scrStream?.getTracks().forEach((t) => t.stop()); scrStream = s; crop = null;
      video.srcObject = s; video.style.transform = ''; await video.play().catch(() => {});
      root.classList.add('cam', 'scr'); bScr.setAttribute('aria-pressed', 'true');
      s.getVideoTracks()[0].addEventListener('ended', scrOff);
      if (kind === 'region') { await new Promise((r) => setTimeout(r, 400)); await pickRegion(); }
      // while showing another window, the call goes to the corner so it does not cover what Vax is looking at
      setDock(true); say(L.sharing, 2200);
      startFrames();
    } catch { say(L.scrErr, 3000); }
  };
  let menu: HTMLElement | null = null;
  const scrMenu = () => {
    if (menu) { menu.remove(); menu = null; return; }
    menu = document.createElement('div'); menu.className = 'vl-menu';
    const item = (t: string, fn: () => void) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = t; b.onclick = () => { menu?.remove(); menu = null; fn(); }; menu!.append(b); };
    item(L.sAll, () => scrOn('monitor')); item(L.sWin, () => scrOn('window')); item(L.sTab, () => scrOn('browser')); // 08.12: «выделить область» removed — a browser cannot let you draw a region of the screen like macOS does
    if (scrStream) item(L.sStop, scrOff);
    root.append(menu);
  };

  // ——— connection (with resumption when Google rotates the connection) ———
  let ws: WebSocket | null = null, handle = '', closing = false, tries = 0, changed = false, chatId = o.chat?.() || 0, userLine = '', vaxLine = '';
  const drawCap = () => { cap.innerHTML = ''; if (userLine) { const u = document.createElement('span'); u.className = 'u'; u.textContent = userLine.slice(-140); cap.append(u); } if (vaxLine) cap.append(document.createTextNode(vaxLine.slice(-260))); };
  const work = (t: string) => { root.querySelector('.vl-work')?.remove(); const w = document.createElement('div'); w.className = 'vl-work'; w.textContent = L.working.replace('{t}', t.slice(0, 90)); root.append(w); setTimeout(() => w.remove(), 6000); };
  const onTool = async (calls: { id: string; name: string; args?: Record<string, unknown> }[]) => {
    const res: { id: string; name: string; response: { result: string } }[] = [];
    for (const c of calls) {
      let r = 'not available';
      try {
        if (c.name === 'do_in_chat' && o.tools?.do_in_chat) { const task = String(c.args?.task || '').slice(0, 2000); setDock(true); work(task); r = String((await o.tools.do_in_chat(task, chatId)) || 'started in the chat'); changed = true; }
        if (c.name === 'show_in_city' && o.tools?.show_in_city) { r = o.tools.show_in_city(String(c.args?.what || '')); }
        if (c.name === 'open_eye' && o.tools?.open_eye) { setDock(true); say(L.eye, 1500); o.tools.open_eye(); r = 'opened'; }
      } catch (e) { r = 'failed: ' + String(e).slice(0, 80); }
      res.push({ id: c.id, name: c.name, response: { result: r } });
    }
    if (ws?.readyState === 1) ws.send(JSON.stringify({ toolResponse: { functionResponses: res } }));
  };
  const connect = () => {
    const q = new URLSearchParams({ lang: o.lang, chat: String(chatId), dev: deviceId(), ...(handle ? { resume: handle } : {}), ...(o.context ? { ctx: o.context.slice(0, 3500) } : {}) });
    const s = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/live?${q}`); ws = s;
    s.onmessage = (ev) => {
      let m: any; try { m = JSON.parse(String(ev.data)); } catch { return; }
      if (m.vaxo) {
        const v = m.vaxo;
        if (v.chat) { chatId = v.chat; return; }
        if (v.ready) { tries = 0; setState(muted ? 'muted' : 'listen'); if (v.freeSec) freeEl.textContent = L.freeLeft.replace('{m}', String(Math.max(1, Math.floor(v.freeSec / 60)))); return; }
        if (v.error) {
          closing = true;
          if (v.error === 'off' || v.error === 'upstream' || v.error === 'day_cap') { say(v.error === 'day_cap' ? L.day_cap : L.off); setTimeout(() => { close(); o.fallback?.(); }, 1800); }
          else say((L[v.error] || L.upstream).replace('{m}', String(Math.round((v.sec || 180) / 60))));
          return;
        }
        return;
      }
      if (m.toolCall?.functionCalls?.length) { onTool(m.toolCall.functionCalls); return; }
      if (m.sessionResumptionUpdate?.newHandle) handle = m.sessionResumptionUpdate.newHandle;
      if (m.goAway) { reconnect(); return; }
      const sc = m.serverContent; if (!sc) return;
      if (sc.interrupted) { hush(); vaxLine = ''; setState(muted ? 'muted' : 'listen'); }
      if (sc.inputTranscription?.text) { if (vaxLine && !playing.size) { vaxLine = ''; userLine = ''; } userLine += sc.inputTranscription.text; drawCap(); if (state === 'listen') setState('think'); changed = true; }
      if (sc.outputTranscription?.text) { vaxLine += sc.outputTranscription.text; drawCap(); }
      for (const p of sc.modelTurn?.parts || []) if (p.inlineData?.data && /audio/.test(p.inlineData.mimeType || '')) play(unb64(p.inlineData.data));
      if (sc.turnComplete) { userLine = ''; }
    };
    s.onclose = () => { if (!closing && ws === s) reconnect(); };
  };
  const reconnect = () => {
    if (closing) return;
    try { ws?.close(); } catch { /* gone */ }
    if (++tries > 3) { say(L.upstream); return; }
    setState('conn'); st.textContent = L.reconnect;
    setTimeout(connect, 400 * tries);
  };
  node.port.onmessage = (e) => {
    if (e.data.lv !== undefined) { micLv = e.data.lv; return; }
    if (muted || ws?.readyState !== 1) return;
    ws.send(JSON.stringify({ realtimeInput: { audio: { data: b64(e.data.pcm), mimeType: 'audio/pcm;rate=16000' } } }));
  };
  connect();

  // ——— buttons ———
  bMic.onclick = () => {
    muted = !muted; bMic.innerHTML = muted ? ICON.micOff : ICON.mic; bMic.setAttribute('aria-pressed', String(muted));
    if (muted && ws?.readyState === 1) ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
    setState(muted ? 'muted' : playing.size ? 'talk' : 'listen');
  };
  bCam.onclick = () => (camStream ? camOff() : camOn());
  bScr.onclick = scrMenu;
  bFlip.onclick = () => { facing = facing === 'user' ? 'environment' : 'user'; camOn(); };
  form.onsubmit = (e) => { e.preventDefault(); const t = inp.value.trim(); if (!t || ws?.readyState !== 1) return; hush(); ws.send(JSON.stringify({ realtimeInput: { text: t } })); userLine = t; vaxLine = ''; drawCap(); inp.value = ''; setState('think'); changed = true; };
  bEnd.onclick = () => close();
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !root.classList.contains('dock')) close(); };
  document.addEventListener('keydown', onKey);
  current = { dock: setDock, screen: () => scrMenu(), cam: () => camOn() };
  if (o.start === 'cam') camOn(); else if (o.start === 'screen') scrMenu();

  // ——— the Eye is a modal <dialog>: everything outside it is inert, so while it is open the call lives inside it ———
  const mo = new MutationObserver(() => {
    const dlg = document.querySelector('dialog.vxc[open]');
    const host = dlg || document.body;
    if (root.parentElement !== host && !(root as any)._gone) { host.append(root); video.play().catch(() => {}); }
  });
  mo.observe(document.body, { childList: true });

  // ——— the look: the Core (vaxcore.ts, the voice-mode core), Live Vax (vaxlip.ts, lip-synced frames), the hologram (particles) ———
  type Head = { setMode(m: HeadMode): void; setLevel(x: number): void; setAnalyser(a: AnalyserNode | null): void; start(): void; destroy(): void };
  let head: Head | null = null;
  const mountFace = () => {
    head?.destroy(); head = null; faceBox.replaceChildren(); root.dataset.face = face;
    root.querySelectorAll<HTMLButtonElement>('.vl-faces [data-f]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.f === face)));
    try {
      if (face === 'live') { const box = document.createElement('div'); faceBox.append(box); head = createVaxLip(box); }
      if (face === 'core') { const c = document.createElement('canvas'); faceBox.append(c); head = createVaxCore(c); }
      if (face === 'holo') { const c = document.createElement('canvas'); faceBox.append(c); head = createVaxParticles(c, o.lang); }
      head?.setAnalyser(an); head?.start();
    } catch { head = null; }
  };
  root.querySelectorAll<HTMLButtonElement>('.vl-faces [data-f]').forEach((b) => (b.onclick = () => { face = b.dataset.f as Face; store.set('vx_live_face', face); mountFace(); }));
  mountFace();

  // ——— the ring around the look follows whoever speaks: amber for Vax, cyan for the person ———
  const g = cv.getContext('2d')!; const data = new Uint8Array(an.frequencyBinCount);
  let lvOut = 0, lvIn = 0, t = 0, raf = 0, lastMode: HeadMode | '' = '';
  const frame = () => {
    raf = requestAnimationFrame(frame); t += 1 / 60;
    if (document.hidden) return;
    const want = Math.max(240, Math.min(720, Math.round(cv.clientWidth * Math.min(2, devicePixelRatio || 1))));
    if (Math.abs(cv.width - want) > 40) cv.width = cv.height = want;
    an.getByteTimeDomainData(data); let s = 0; for (const v of data) { const x = (v - 128) / 128; s += x * x; }
    lvOut += (Math.min(1, Math.sqrt(s / data.length) * 4) - lvOut) * 0.25;
    lvIn += (Math.min(1, (muted ? 0 : micLv) * 8) - lvIn) * 0.2;
    const talk = state === 'talk', think = state === 'think' || state === 'conn';
    const mode: HeadMode = state === 'muted' ? 'paused' : talk ? 'talk' : think ? 'think' : lvIn > 0.12 ? 'hear' : 'listen';
    if (head) { if (mode !== lastMode) head.setMode(mode); head.setLevel(talk ? lvOut : lvIn); }
    lastMode = mode;
    const W = cv.width, c = W / 2, base = W * 0.3; // the look sits inside base (the orb is 144% of the face box)
    g.clearRect(0, 0, W, W);
    if (face === 'core') return;
    const lv = talk ? lvOut : lvIn;
    const hue = talk ? [242, 169, 59] : think ? [170, 150, 255] : [87, 211, 230];
    const R = base * (1.25 + lv * 0.35 + Math.sin(t * 1.6) * 0.03);
    const grd = g.createRadialGradient(c, c, base * 0.6, c, c, R * 1.5);
    grd.addColorStop(0, `rgba(${hue},.5)`); grd.addColorStop(0.55, `rgba(${hue},.13)`); grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd; g.beginPath(); g.arc(c, c, R * 1.5, 0, Math.PI * 2); g.fill();
    g.lineWidth = 4; g.strokeStyle = `rgba(${hue},.9)`; g.beginPath();
    for (let a = 0; a <= Math.PI * 2 + 0.01; a += Math.PI / 90) {
      const w = (Math.sin(a * 5 + t * 3) * 0.5 + Math.sin(a * 3 - t * 2.2) * 0.5) * lv * base * 0.12;
      const r = base * 1.12 + w; const x = c + Math.cos(a) * r, y = c + Math.sin(a) * r;
      a === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
    }
    g.stroke();
    if (think) { g.lineWidth = 3; g.strokeStyle = 'rgba(255,255,255,.55)'; g.beginPath(); g.arc(c, c, base * 1.22, t * 3, t * 3 + 1.2); g.stroke(); }
  };
  frame();

  function close() {
    if ((close as any).done) return; (close as any).done = true;
    closing = true; current = null; (root as any)._gone = true; mo.disconnect();
    try { ws?.send(JSON.stringify({ vaxo: 'end' })); } catch { /* gone */ }
    try { ws?.close(); } catch { /* gone */ }
    hush(); cancelAnimationFrame(raf); clearInterval(frameTimer); head?.destroy();
    stream?.getTracks().forEach((x) => x.stop()); camStream?.getTracks().forEach((x) => x.stop()); scrStream?.getTracks().forEach((x) => x.stop());
    inCtx.close().catch(() => {}); out.close().catch(() => {});
    document.removeEventListener('keydown', onKey);
    root.remove();
    o.onClose?.(changed, chatId);
  }
}
