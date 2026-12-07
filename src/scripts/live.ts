// Live mode (07.12.2026, Dmitry: «голос с камерой в реальном времени, как в ChatGPT»). One screen: Vax in a glowing orb
// that follows the voices, the camera (front or back) when it is on, live captions, and four buttons. Audio goes to
// /api/live as 16 kHz PCM, Vax answers as 24 kHz PCM that starts playing at once; the person can interrupt at any moment
// (Google detects speech, we stop the playback). Camera: one frame a second. The server proxies Gemini Live and charges
// the plan volume (worker/live.ts).
type Opts = { lang: string; chat?: () => number; onClose?: (changed: boolean, chat: number) => void; fallback?: () => void; vaxImg?: string };
const T: Record<string, Record<string, string>> = {
  ru: { conn: 'Подключаюсь…', listen: 'Слушаю', talk: 'Говорю', think: 'Думаю', muted: 'Микрофон выключен', cam: 'Камера', flip: 'Сменить камеру', mute: 'Микрофон', end: 'Завершить', type: 'Написать…', send: 'Отправить', hint: 'Говорите — можно перебивать. Включите камеру, и Vax увидит, что вы показываете.', signin: 'Живой режим — для тех, кто вошёл в аккаунт.', off: 'Живой режим сейчас недоступен — открываю обычный голосовой режим.', volume: 'Объём тарифа на этот период закончился. Он обновится в начале следующего периода; можно перейти на тариф выше.', free_used: 'Бесплатные минуты живого режима в этом месяце закончились ({m} мин). На любом платном тарифе он входит в объём.', upstream: 'Связь с голосовым сервером прервалась.', mic: 'Нужен доступ к микрофону: значок у адреса сайта → Микрофон → Разрешить.', camErr: 'Камера недоступна — разрешите её у адреса сайта.', reconnect: 'Переподключаюсь…', freeLeft: 'Бесплатно: осталось {m} мин в этом месяце', saved: 'Разговор сохранён в чате.' },
  ua: { conn: 'Підключаюсь…', listen: 'Слухаю', talk: 'Говорю', think: 'Думаю', muted: 'Мікрофон вимкнено', cam: 'Камера', flip: 'Змінити камеру', mute: 'Мікрофон', end: 'Завершити', type: 'Написати…', send: 'Надіслати', hint: 'Говоріть — можна перебивати. Увімкніть камеру, і Vax побачить, що ви показуєте.', signin: 'Живий режим — для тих, хто увійшов в акаунт.', off: 'Живий режим зараз недоступний — відкриваю звичайний голосовий режим.', volume: 'Обсяг тарифу на цей період закінчився. Він оновиться на початку наступного періоду; можна перейти на вищий тариф.', free_used: 'Безкоштовні хвилини живого режиму цього місяця закінчилися ({m} хв). На будь-якому платному тарифі він входить в обсяг.', upstream: 'Звʼязок із голосовим сервером перервався.', mic: 'Потрібен доступ до мікрофона: значок біля адреси сайту → Мікрофон → Дозволити.', camErr: 'Камера недоступна — дозвольте її біля адреси сайту.', reconnect: 'Перепідключаюсь…', freeLeft: 'Безкоштовно: лишилось {m} хв цього місяця', saved: 'Розмову збережено в чаті.' },
  en: { conn: 'Connecting…', listen: 'Listening', talk: 'Speaking', think: 'Thinking', muted: 'Mic is off', cam: 'Camera', flip: 'Switch camera', mute: 'Microphone', end: 'End', type: 'Type…', send: 'Send', hint: 'Just talk; you can interrupt. Turn on the camera and Vax sees what you show.', signin: 'Live mode is for signed-in people.', off: 'Live mode is unavailable right now: opening the regular voice mode.', volume: 'Your plan volume for this period is used up. It renews at the start of the next period, or you can move up a plan.', free_used: 'This month\'s free live minutes are used ({m} min). On any paid plan live mode is part of the volume.', upstream: 'The connection to the voice server dropped.', mic: 'Microphone access is needed: the icon by the address → Microphone → Allow.', camErr: 'Camera unavailable: allow it by the address.', reconnect: 'Reconnecting…', freeLeft: 'Free: {m} min left this month', saved: 'The conversation is saved in the chat.' },
};
const CSS = `
.vlive{position:fixed;inset:0;z-index:2147483000;background:#05070b;color:#eef0f4;font:15px/1.45 Inter,system-ui,sans-serif;display:flex;flex-direction:column;overflow:hidden;animation:vlIn .35s ease both}
@keyframes vlIn{from{opacity:0}}
.vlive video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .4s}
.vlive.cam video{opacity:1}
.vlive.cam .vl-shade{opacity:1}
.vlive .vl-shade{position:absolute;inset:0;background:linear-gradient(#05070bcc,#05070b00 22%,#05070b00 60%,#05070be6);opacity:0;transition:opacity .4s;pointer-events:none}
.vlive .vl-top{position:relative;display:flex;align-items:center;gap:10px;padding:max(14px,env(safe-area-inset-top)) 16px 0}
.vlive .vl-st{font:700 11px ui-monospace,monospace;letter-spacing:.12em;text-transform:uppercase;padding:6px 12px;border-radius:999px;background:#ffffff14;border:1px solid #ffffff22}
.vlive .vl-free{font-size:12px;color:#aab2c0;margin-left:auto}
.vlive .vl-stage{position:relative;flex:1;display:grid;place-items:center;min-height:0}
.vlive canvas{width:min(78vw,52vh);aspect-ratio:1;transition:transform .5s cubic-bezier(.2,.8,.2,1)}
.vlive.cam canvas{position:absolute;right:16px;top:8px;width:min(26vw,120px)}
.vlive .vl-cap{position:relative;min-height:3.2em;max-height:30vh;overflow:hidden;padding:0 22px;text-align:center;font-size:clamp(16px,2.3vw,21px);line-height:1.4;text-shadow:0 1px 8px #000}
.vlive .vl-cap .u{color:#9fe7f2;font-size:.82em;display:block;margin-bottom:4px;opacity:.85}
.vlive .vl-hint{position:relative;text-align:center;color:#8b93a3;font-size:13px;padding:6px 22px 0}
.vlive .vl-type{position:relative;display:flex;gap:8px;padding:10px 16px 0;max-width:640px;width:100%;margin:0 auto}
.vlive .vl-type input{flex:1;min-width:0;background:#ffffff12;border:1px solid #ffffff26;border-radius:999px;color:inherit;padding:10px 16px;font:inherit}
.vlive .vl-bar{position:relative;display:flex;justify-content:center;gap:18px;padding:14px 16px max(18px,env(safe-area-inset-bottom))}
.vlive .vl-b{width:58px;height:58px;border-radius:50%;border:0;background:#ffffff1c;color:#fff;display:grid;place-items:center;cursor:pointer;transition:background .2s,transform .15s}
.vlive .vl-b:active{transform:scale(.93)}.vlive .vl-b[aria-pressed="true"]{background:#fff;color:#05070b}
.vlive .vl-b.end{background:#e5484d}.vlive .vl-b[hidden]{display:none}
.vlive .vl-b svg{width:24px;height:24px}
.vlive .vl-msg{position:absolute;left:50%;top:18%;transform:translateX(-50%);max-width:min(90vw,520px);background:#141924ee;border:1px solid #ffffff22;border-radius:16px;padding:14px 18px;text-align:center}
`;
const svg = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICON = {
  mic: svg('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
  micOff: svg('<path d="M3 3l18 18M9 9v2a3 3 0 0 0 5.1 2.1M15 9.3V6a3 3 0 0 0-5.7-1.3M19 11a7 7 0 0 1-1.1 3.8M5 11a7 7 0 0 0 11.4 5.4M12 18v3"/>'),
  cam: svg('<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3z"/>'),
  flip: svg('<path d="M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5"/>'),
  end: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
};
const WORKLET = `class P extends AudioWorkletProcessor{constructor(){super();this.r=sampleRate/16000;this.acc=0;this.sum=0;this.n=0;this.buf=new Int16Array(1600);this.i=0}
process(inp){const c=inp[0]&&inp[0][0];if(!c)return true;let lv=0;for(let k=0;k<c.length;k++){const x=c[k];lv+=x*x;this.sum+=x;this.n++;this.acc+=1;if(this.acc>=this.r){this.acc-=this.r;const v=Math.max(-1,Math.min(1,this.sum/this.n));this.sum=0;this.n=0;this.buf[this.i++]=v<0?v*32768:v*32767;if(this.i===this.buf.length){this.port.postMessage({pcm:this.buf.buffer.slice(0)});this.i=0}}}
this.port.postMessage({lv:Math.sqrt(lv/c.length)});return true}}registerProcessor('vx-cap',P)`;

const b64 = (buf: ArrayBuffer) => { let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s: string) => { const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; };

export function liveSupported(): boolean {
  return typeof WebSocket !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof AudioWorkletNode !== 'undefined';
}

export async function openLive(o: Opts): Promise<void> {
  const L = T[o.lang] || T.en;
  if (!document.getElementById('vlive-css')) { const st = document.createElement('style'); st.id = 'vlive-css'; st.textContent = CSS; document.head.append(st); }
  const root = document.createElement('div'); root.className = 'vlive'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'VAXO Live');
  root.innerHTML = `<video playsinline muted></video><div class="vl-shade"></div><div class="vl-top"><span class="vl-st"></span><span class="vl-free"></span></div><div class="vl-stage"><canvas width="600" height="600"></canvas></div><div class="vl-cap" aria-live="polite"></div><div class="vl-hint"></div><form class="vl-type"><input type="text" autocomplete="off"><button class="vl-b" type="submit" style="width:44px;height:44px" aria-label="">${svg('<path d="M5 12h14M13 6l6 6-6 6"/>')}</button></form><div class="vl-bar"><button class="vl-b" data-k="mic" aria-pressed="false"></button><button class="vl-b" data-k="cam" aria-pressed="false"></button><button class="vl-b" data-k="flip" hidden></button><button class="vl-b end" data-k="end"></button></div>`;
  document.body.append(root);
  const $ = <E extends Element>(s: string) => root.querySelector(s) as E;
  const video = $<HTMLVideoElement>('video'), cv = $<HTMLCanvasElement>('canvas'), st = $<HTMLElement>('.vl-st'), cap = $<HTMLElement>('.vl-cap'), freeEl = $<HTMLElement>('.vl-free');
  const bMic = $<HTMLButtonElement>('[data-k="mic"]'), bCam = $<HTMLButtonElement>('[data-k="cam"]'), bFlip = $<HTMLButtonElement>('[data-k="flip"]'), bEnd = $<HTMLButtonElement>('[data-k="end"]');
  const form = $<HTMLFormElement>('.vl-type'), inp = form.querySelector('input')!;
  inp.placeholder = L.type; (form.querySelector('button') as HTMLButtonElement).setAttribute('aria-label', L.send);
  bMic.innerHTML = ICON.mic; bMic.title = L.mute; bMic.setAttribute('aria-label', L.mute);
  bCam.innerHTML = ICON.cam; bCam.title = L.cam; bCam.setAttribute('aria-label', L.cam);
  bFlip.innerHTML = ICON.flip; bFlip.title = L.flip; bFlip.setAttribute('aria-label', L.flip);
  bEnd.innerHTML = ICON.end; bEnd.title = L.end; bEnd.setAttribute('aria-label', L.end);
  $<HTMLElement>('.vl-hint').textContent = L.hint;
  let state: 'conn' | 'listen' | 'think' | 'talk' | 'muted' = 'conn';
  const setState = (s: typeof state) => { state = s; st.textContent = L[s === 'conn' ? 'conn' : s]; };
  setState('conn');
  const say = (t: string, ms = 0) => { const m = document.createElement('div'); m.className = 'vl-msg'; m.textContent = t; root.append(m); if (ms) setTimeout(() => m.remove(), ms); return m; };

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

  // ——— camera ———
  let camStream: MediaStream | null = null, facing: 'user' | 'environment' = 'user', camTimer = 0;
  const shot = document.createElement('canvas');
  const sendFrame = () => {
    if (!camStream || !video.videoWidth || ws?.readyState !== 1) return;
    const k = Math.min(1, 768 / Math.max(video.videoWidth, video.videoHeight));
    shot.width = Math.round(video.videoWidth * k); shot.height = Math.round(video.videoHeight * k);
    shot.getContext('2d')!.drawImage(video, 0, 0, shot.width, shot.height);
    const data = shot.toDataURL('image/jpeg', 0.7).split(',')[1];
    ws.send(JSON.stringify({ realtimeInput: { video: { data, mimeType: 'image/jpeg' } } }));
  };
  const camOn = async () => {
    try {
      camStream?.getTracks().forEach((t) => t.stop());
      camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } } });
      video.srcObject = camStream; video.style.transform = facing === 'user' ? 'scaleX(-1)' : ''; await video.play().catch(() => {});
      root.classList.add('cam'); bCam.setAttribute('aria-pressed', 'true');
      const devs = await navigator.mediaDevices.enumerateDevices().catch(() => [] as MediaDeviceInfo[]);
      bFlip.hidden = devs.filter((d) => d.kind === 'videoinput').length < 2;
      clearInterval(camTimer); camTimer = window.setInterval(sendFrame, 1000); setTimeout(sendFrame, 300);
    } catch { say(L.camErr, 3500); }
  };
  const camOff = () => { camStream?.getTracks().forEach((t) => t.stop()); camStream = null; clearInterval(camTimer); root.classList.remove('cam'); bCam.setAttribute('aria-pressed', 'false'); bFlip.hidden = true; };

  // ——— connection (with resumption when Google rotates the connection) ———
  let ws: WebSocket | null = null, handle = '', closing = false, tries = 0, changed = false, chatId = o.chat?.() || 0, userLine = '', vaxLine = '';
  const drawCap = () => { cap.innerHTML = ''; if (userLine) { const u = document.createElement('span'); u.className = 'u'; u.textContent = userLine.slice(-140); cap.append(u); } if (vaxLine) cap.append(document.createTextNode(vaxLine.slice(-260))); };
  const connect = () => {
    const q = new URLSearchParams({ lang: o.lang, chat: String(chatId), ...(handle ? { resume: handle } : {}) });
    const s = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/live?${q}`); ws = s;
    s.onmessage = (ev) => {
      let m: any; try { m = JSON.parse(String(ev.data)); } catch { return; }
      if (m.vaxo) {
        const v = m.vaxo;
        if (v.chat) { chatId = v.chat; return; }
        if (v.ready) { tries = 0; setState(muted ? 'muted' : 'listen'); if (v.freeSec) freeEl.textContent = L.freeLeft.replace('{m}', String(Math.max(1, Math.floor(v.freeSec / 60)))); return; }
        if (v.error) {
          closing = true;
          if (v.error === 'off' || v.error === 'upstream') { say(L.off); setTimeout(() => { close(); o.fallback?.(); }, 1800); }
          else say((L[v.error] || L.upstream).replace('{m}', String(Math.round((v.sec || 300) / 60))));
          return;
        }
        return;
      }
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
  bFlip.onclick = () => { facing = facing === 'user' ? 'environment' : 'user'; camOn(); };
  form.onsubmit = (e) => { e.preventDefault(); const t = inp.value.trim(); if (!t || ws?.readyState !== 1) return; hush(); ws.send(JSON.stringify({ realtimeInput: { text: t } })); userLine = t; vaxLine = ''; drawCap(); inp.value = ''; setState('think'); changed = true; };
  bEnd.onclick = () => close();
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);

  // ——— the orb: Vax inside a glow that follows whoever speaks ———
  const img = new Image(); img.src = o.vaxImg || '/mascot/vax-happy.webp';
  const g = cv.getContext('2d')!; const data = new Uint8Array(an.frequencyBinCount);
  let lvOut = 0, lvIn = 0, t = 0, raf = 0;
  const frame = () => {
    raf = requestAnimationFrame(frame); t += 1 / 60;
    an.getByteTimeDomainData(data); let s = 0; for (const v of data) { const x = (v - 128) / 128; s += x * x; }
    lvOut += (Math.min(1, Math.sqrt(s / data.length) * 4) - lvOut) * 0.25;
    lvIn += (Math.min(1, (muted ? 0 : micLv) * 8) - lvIn) * 0.2;
    const W = cv.width, c = W / 2, base = W * 0.27;
    g.clearRect(0, 0, W, W);
    const talk = state === 'talk', think = state === 'think' || state === 'conn';
    const lv = talk ? lvOut : lvIn;
    const hue = talk ? [242, 169, 59] : [87, 211, 230];
    // soft halo
    const R = base * (1.25 + lv * 0.35 + Math.sin(t * 1.6) * 0.03);
    const grd = g.createRadialGradient(c, c, base * 0.6, c, c, R * 1.5);
    grd.addColorStop(0, `rgba(${hue},.55)`); grd.addColorStop(0.55, `rgba(${hue},.14)`); grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd; g.beginPath(); g.arc(c, c, R * 1.5, 0, Math.PI * 2); g.fill();
    // a living ring: smooth waves when someone speaks, a calm circle otherwise
    g.lineWidth = 4; g.strokeStyle = `rgba(${hue},.9)`; g.beginPath();
    for (let a = 0; a <= Math.PI * 2 + 0.01; a += Math.PI / 90) {
      const w = (Math.sin(a * 5 + t * 3) * 0.5 + Math.sin(a * 3 - t * 2.2) * 0.5) * lv * base * 0.12;
      const r = base * 1.08 + w; const x = c + Math.cos(a) * r, y = c + Math.sin(a) * r;
      a === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
    }
    g.stroke();
    if (think) { g.lineWidth = 3; g.strokeStyle = 'rgba(255,255,255,.55)'; g.beginPath(); g.arc(c, c, base * 1.2, t * 3, t * 3 + 1.2); g.stroke(); }
    // Vax: breathes gently, leans into his own voice (no fake lip-sync)
    g.save(); g.beginPath(); g.arc(c, c, base, 0, Math.PI * 2); g.clip();
    g.fillStyle = '#141924'; g.fillRect(c - base, c - base, base * 2, base * 2);
    if (img.complete && img.naturalWidth) {
      const k = 1 + Math.sin(t * 1.4) * 0.012 + (talk ? lvOut * 0.06 : 0);
      const sz = base * 2.1 * k, tilt = talk ? Math.sin(t * 2.3) * 0.03 * lvOut : Math.sin(t * 0.7) * 0.01;
      g.translate(c, c + base * 0.08); g.rotate(tilt); g.drawImage(img, -sz / 2, -sz / 2, sz, sz);
    }
    g.restore();
  };
  frame();

  function close() {
    if ((close as any).done) return; (close as any).done = true;
    closing = true;
    try { ws?.send(JSON.stringify({ vaxo: 'end' })); } catch { /* gone */ }
    try { ws?.close(); } catch { /* gone */ }
    hush(); cancelAnimationFrame(raf); clearInterval(camTimer);
    stream?.getTracks().forEach((x) => x.stop()); camStream?.getTracks().forEach((x) => x.stop());
    inCtx.close().catch(() => {}); out.close().catch(() => {});
    document.removeEventListener('keydown', onKey);
    root.remove();
    o.onClose?.(changed, chatId);
  }
}
