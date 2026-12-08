// Voice input for every chat: a mic button next to the text field. On a computer the browser recognises speech itself
// where it can (Chrome, Edge, desktop Safari) and the words appear live. On phones (iOS Safari, Android Chrome) live
// recognition is unreliable — it stops silently or repeats words — so there we always record a clip (MediaRecorder,
// audio/mp4 on iPhone, webm on Android) and /api/stt turns it into text (Workers AI Whisper).
// The text lands in the field — the person checks it and sends it. With keepAudio the clip itself is attached too.

import { isTouch } from './compose';
import { dictFx, type DictFx } from './dictfx';

type Field = HTMLInputElement | HTMLTextAreaElement;
const LOCALE: Record<string, string> = { en: 'en-US', ru: 'ru-RU', ua: 'uk-UA', uk: 'uk-UA' };
const MAX_MS = 120000;
const T: Record<string, { allow: string; rec: string; wait: string; none: string; fail: string; https: string }> = {
  en: { allow: 'Allow the microphone: tap aA / the lock icon next to the address → Microphone → Allow, then tap 🎤 again', rec: '● Recording {s} — tap ■ to stop', wait: 'Turning your voice into text…', none: "Didn't catch that — tap 🎤 and speak a bit closer", fail: 'Voice did not go through — try again or type', https: 'Voice needs the secure site: open https://vaxogroup.com' },
  ru: { allow: 'Разрешите микрофон: значок aA / замок у адреса сайта → Микрофон → Разрешить, затем снова 🎤', rec: '● Запись {s} — нажмите ■, чтобы закончить', wait: 'Превращаю голос в текст…', none: 'Не расслышал — нажмите 🎤 и скажите чуть ближе к телефону', fail: 'Голос не дошёл — попробуйте ещё раз или напишите', https: 'Голос работает только на защищённом сайте: откройте https://vaxogroup.com' },
  ua: { allow: 'Дозвольте мікрофон: значок aA / замок біля адреси сайту → Мікрофон → Дозволити, потім знову 🎤', rec: '● Запис {s} — натисніть ■, щоб закінчити', wait: 'Перетворюю голос на текст…', none: 'Не розчув — натисніть 🎤 і скажіть трохи ближче', fail: 'Голос не дійшов — спробуйте ще раз або напишіть', https: 'Голос працює лише на захищеному сайті: відкрийте https://vaxogroup.com' },
};
const BAR_T: Record<string, { cancel: string; ok: string; wait: string; live: string }> = {
  en: { cancel: 'Cancel', ok: 'Done — turn into text', wait: 'Finishing the text…', live: 'Show / hide the live text' },
  ru: { cancel: 'Отменить', ok: 'Готово — превратить в текст', wait: 'Дописываю текст…', live: 'Показать / скрыть текст во время речи' },
  ua: { cancel: 'Скасувати', ok: 'Готово — перетворити на текст', wait: 'Дописую текст…', live: 'Показати / сховати текст під час мови' },
};
// 08.12 fix: own class and style id. Before, the bar shared «vx-dict» with the dictation mirror (dictfx.ts), got its
// pointer-events:none and transparent look, and a tap on ✕ / ✓ fell through to 📎 (a menu opened) or ➤ (the form sent).
const BAR_CSS = `.vx-dbar{position:absolute;right:6px;bottom:6px;height:46px;width:min(300px,calc(100% - 12px));z-index:8;display:flex;align-items:center;gap:8px;padding:0 4px;border-radius:23px;box-shadow:0 4px 18px #0002;background:var(--vx-dbar-bg,#17191f);color:var(--vx-dbar-ink,#f1f2f5);animation:vxdIn .18s ease both;pointer-events:auto;box-sizing:border-box}
@keyframes vxdIn{from{opacity:0}}
.vx-dbar.full{left:6px;right:6px;width:auto;box-shadow:none;padding:0 2px 0 8px}
.vx-dbar canvas{cursor:pointer}
.vx-live-off .vx-dict{visibility:hidden}
.vx-dbar canvas{flex:1;min-width:0;width:100%;height:34px;display:block}
.vx-dbar .t{flex:none;font:600 13px ui-monospace,SFMono-Regular,monospace;opacity:.6;min-width:38px;text-align:right}
.vx-dbar button{flex:none;width:38px;height:38px;border-radius:50%;border:0;display:grid;place-items:center;cursor:pointer;background:color-mix(in srgb,currentColor 12%,transparent);color:inherit;transition:transform .12s,background .15s;padding:0;margin:0}
.vx-dbar button:hover{background:color-mix(in srgb,currentColor 20%,transparent)}
.vx-dbar button:active{transform:scale(.92)}.vx-dbar button.ok{background:var(--vx-dbar-ink,#f1f2f5);color:var(--vx-dbar-bg,#17191f)}
.vx-dbar .w{flex:1;font-size:14px;background:linear-gradient(90deg,currentColor 0%,var(--acc,#e4a93f) 50%,currentColor 100%);background-size:200% 100%;-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;animation:vxdSh 1.4s linear infinite;opacity:.85}
@keyframes vxdSh{to{background-position:-200% 0}}`;
const X_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
const OK_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** ChatGPT-style dictation bar over the composer (08.12, Dmitry: «диктовка выглядит корявой»): a live voice wave that
 *  scrolls, a timer, ✕ to throw the clip away and ✓ to turn it into text. Nothing jumps in the text field meanwhile. */
function dictBar(field: HTMLElement, stream: MediaStream, lang: string, onCancel: () => void, onOk: () => void) {
  if (!document.getElementById('vx-dbar-css')) { const st = document.createElement('style'); st.id = 'vx-dbar-css'; st.textContent = BAR_CSS; document.head.append(st); }
  const host = (field.closest('form, .cmp, .composer') as HTMLElement | null) || field.parentElement!;
  if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
  const bg = getComputedStyle(host).backgroundColor;
  const L = BAR_T[lang] || BAR_T.en;
  const bar = document.createElement('div'); bar.className = 'vx-dbar';
  if (bg && !/rgba\(0, 0, 0, 0\)|transparent/.test(bg)) { bar.style.setProperty('--vx-dbar-bg', bg); bar.style.setProperty('--vx-dbar-ink', getComputedStyle(field).color); }
  // Like ChatGPT: the wave runs along the composer's bottom row (where the buttons are), the words grow above it;
  // tapping the wave hides / shows the live text. A one-row composer gets a compact bar on the right instead.
  const fr0 = field.getBoundingClientRect(), hr0 = host.getBoundingClientRect();
  const full = fr0.bottom < hr0.bottom - 30;
  if (full) bar.classList.add('full');
  bar.innerHTML = `<canvas title="${L.live}"></canvas><span class="t">0:00</span><button type="button" class="x" aria-label="${L.cancel}" title="${L.cancel}">${X_SVG}</button><button type="button" class="ok" aria-label="${L.ok}" title="${L.ok}">${OK_SVG}</button>`;
  host.append(bar);
  bar.querySelector('canvas')!.addEventListener('click', () => host.classList.toggle('vx-live-off'));
  // the words being dictated stay in view, left of the bar (the field gets room on the right while the bar is up)
  const padWas = field.style.paddingRight;
  const room = () => { if (full) return; const fr = field.getBoundingClientRect(), br = bar.getBoundingClientRect(); const over = fr.right - br.left + 8; if (over > 0 && over < fr.width * 0.8) field.style.paddingRight = over + 'px'; };
  requestAnimationFrame(room);
  const cv = bar.querySelector('canvas')!, g = cv.getContext('2d')!, tEl = bar.querySelector('.t')!;
  (bar.querySelector('.x') as HTMLButtonElement).onclick = (e) => { e.preventDefault(); onCancel(); };
  (bar.querySelector('.ok') as HTMLButtonElement).onclick = (e) => { e.preventDefault(); onOk(); };
  let ctx: AudioContext | null = null, an: AnalyserNode | null = null;
  try { ctx = new AudioContext(); an = ctx.createAnalyser(); an.fftSize = 1024; ctx.createMediaStreamSource(stream).connect(an); } catch { /* no wave, still records */ }
  const buf = new Uint8Array(1024), levels: number[] = [], started = Date.now();
  let raf = 0, acc = 0, last = 0;
  const draw = (now: number) => {
    raf = requestAnimationFrame(draw);
    const dpr = Math.min(2, devicePixelRatio || 1), W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    let lv = 0;
    if (an) { an.getByteTimeDomainData(buf); let q = 0; for (let i = 0; i < buf.length; i++) { const x = (buf[i] - 128) / 128; q += x * x; } lv = Math.min(1, Math.sqrt(q / buf.length) * 5.5); }
    acc += now - (last || now); last = now;
    if (acc > 70) { acc = 0; levels.push(lv); const max = Math.ceil(W / (6 * dpr)) + 2; while (levels.length > max) levels.shift(); }
    g.clearRect(0, 0, W, H);
    const step = 6 * dpr, bw = 3 * dpr, mid = H / 2;
    g.fillStyle = getComputedStyle(bar).color;
    for (let i = 0; i < levels.length; i++) {
      const x = W - (levels.length - i) * step, h = Math.max(2 * dpr, levels[i] * H * 0.92);
      g.globalAlpha = 0.35 + 0.65 * (i / levels.length);
      g.beginPath(); (g as any).roundRect ? (g as any).roundRect(x, mid - h / 2, bw, h, bw / 2) : g.rect(x, mid - h / 2, bw, h); g.fill();
    }
    // the dotted rest of the line, like ChatGPT
    g.globalAlpha = 0.25; for (let x = W - levels.length * step - step; x > 0; x -= step) g.fillRect(x, mid - dpr, bw, 2 * dpr);
    g.globalAlpha = 1;
    const s = Math.round((Date.now() - started) / 1000); tEl.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  raf = requestAnimationFrame(draw);
  return {
    wait() { cancelAnimationFrame(raf); ctx?.close().catch(() => {}); bar.innerHTML = `<span class="w">${L.wait}</span>`; },
    close() { cancelAnimationFrame(raf); ctx?.close().catch(() => {}); bar.remove(); field.style.paddingRight = padWas; host.classList.remove('vx-live-off'); },
  };
}

const STOP_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/></svg>';

/** The text arrives like ChatGPT's dictation, but alive: words rise in one after another with a soft gold glow
 *  (dictfx.ts), about 22 words a second, so a long dictation still lands within ~2 s. */
async function reveal(fx: DictFx, base: string, text: string) {
  const words = text.match(/\S+\s*/g) || [];
  if (!words.length || matchMedia('(prefers-reduced-motion: reduce)').matches) { fx.show(base, text); return; }
  const per = Math.max(1, Math.ceil(words.length / 45));
  for (let i = per; i < words.length + per; i += per) { fx.show(base, words.slice(0, i).join('')); await new Promise((r) => setTimeout(r, 45)); }
}

function pickType(): string {
  for (const t of ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus']) {
    try { if (MediaRecorder.isTypeSupported(t)) return t; } catch {}
  }
  return '';
}

export function attachMic(button: HTMLButtonElement, field: Field, lang: () => string, opts: { keepAudio?: boolean } = {}): void {
  const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  const canRecord = !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
  if (!SR && !canRecord && window.isSecureContext) { button.hidden = true; return; }
  const t = () => T[lang()] || T.en;
  const ph = field.placeholder;
  const icon = button.innerHTML;
  let stop: (() => void) | null = null;
  let tick: ReturnType<typeof setInterval> | undefined;
  const setOn = (on: boolean) => {
    button.classList.toggle('rec', on);
    button.setAttribute('aria-pressed', String(on));
    button.innerHTML = on ? STOP_SVG : icon || MIC_SVG;
  };
  const note = (s: string) => { field.placeholder = s; };
  const put = (base: string, said: string) => {
    field.value = (base ? base.replace(/\s*$/, ' ') : '') + said.trim();
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const hint = (s = t().allow) => { note(s); field.focus(); setTimeout(() => note(ph), 9000); };
  // Record a clip and let /api/stt (Whisper) turn it into text everywhere it is possible: live browser recognition on
  // computers failed silently for owners (30.10: "network" errors, blocked Google speech service), recording is reliable.
  // Live recognition stays only as a fallback where recording is impossible.
  let useRecorder = canRecord || !SR || isTouch();

  async function record() {
    if (!window.isSecureContext) { hint(t().https); return; }
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); } catch { hint(); return; }
    const base = field.value;
    const chunks: Blob[] = [];
    const type = pickType();
    let mr: MediaRecorder;
    try { mr = type ? new MediaRecorder(stream, { mimeType: type }) : new MediaRecorder(stream); } catch { mr = new MediaRecorder(stream); }
    const started = Date.now();
    mr.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const timer = setTimeout(() => mr.state !== 'inactive' && mr.stop(), MAX_MS);
    // 08.12 round 3 (Dmitry: «диктовка не отображается вслед за моей речью как в ChatGPT»): the words appear in the field
    // WHILE you speak, new ones rising in gold. A compact bar on the right (✕ · wave · time · ✓) leaves the field in view.
    // Live words come from the browser's own recogniser where it works (desktop Chrome/Edge: instant); everywhere else
    // the clip so far goes to Whisper every ~2 s. On ✓ the whole clip goes to Whisper once more for the clean final text.
    const fx = dictFx(field);
    let cancelled = false, finished = false, shown = '';
    const live = (text: string, interim = '') => { if (finished || cancelled) return; shown = (text + ' ' + interim).trim(); put(base, shown); fx.show(base, text, interim); };
    const restore = () => { field.value = base; field.dispatchEvent(new Event('input', { bubbles: true })); };
    // a) the browser's recogniser, in parallel with the recording (it never decides the final text)
    let sr: any = null, srWorks = false;
    if (SR && !isTouch()) {
      try {
        sr = new SR(); sr.lang = LOCALE[lang()] || navigator.language || 'en-US'; sr.interimResults = true; sr.continuous = true;
        let done = '';
        sr.onresult = (e: any) => {
          srWorks = true; let interim = '';
          for (let i = e.resultIndex; i < e.results.length; i++) { if (e.results[i].isFinal) done += e.results[i][0].transcript + ' '; else interim += e.results[i][0].transcript; }
          live(done.trim(), interim);
        };
        sr.onerror = () => { srWorks = false; };
        sr.onend = () => { if (!finished && !cancelled && srWorks) try { sr.start(); } catch {} };
        sr.start();
      } catch { sr = null; }
    }
    // b) Whisper on the clip so far (only while the browser gives nothing)
    // up to two requests at once, so a slow answer does not stall the live text; an older answer never overwrites a newer one
    let inflight = 0, seq = 0, applied = 0;
    const partial = async () => {
      if (srWorks || inflight >= 2 || finished || cancelled || !chunks.length || Date.now() - started > 90000) return;
      inflight++; const my = ++seq;
      try {
        const mime = (mr.mimeType || type || 'audio/webm').split(';')[0];
        const r = await fetch(`/api/stt?partial=1&lang=${encodeURIComponent(lang())}`, { method: 'POST', headers: { 'Content-Type': mime }, body: new Blob(chunks, { type: mime }) });
        const d = r.ok ? await r.json() : null; const said = String(d?.text || '').trim();
        if (said && !srWorks && my > applied) { applied = my; live(said); }
      } catch { /* the final pass still runs */ }
      inflight--;
    };
    const pt = setInterval(partial, 1500);
    const bar = dictBar(field, stream, lang(), () => { cancelled = true; if (mr.state !== 'inactive') mr.stop(); }, () => { if (mr.state !== 'inactive') mr.stop(); });
    mr.onstop = async () => {
      finished = true;
      clearTimeout(timer); clearInterval(tick); clearInterval(pt);
      try { sr?.abort(); } catch {}
      stream.getTracks().forEach((x) => x.stop());
      stop = null;
      setOn(false);
      const mime = (mr.mimeType || type || 'audio/webm').split(';')[0];
      const blob = new Blob(chunks, { type: mime });
      if (cancelled || !blob.size || Date.now() - started < 600) { bar.close(); if (cancelled || !shown) restore(); note(ph); fx.done(); field.focus(); return; }
      bar.wait(); button.classList.add('busy');
      const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
      try {
        const [r, f] = await Promise.all([
          fetch(`/api/stt?lang=${encodeURIComponent(lang())}`, { method: 'POST', headers: { 'Content-Type': mime }, body: blob }),
          opts.keepAudio ? fetch(`/api/file?name=voice-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.${ext}`, { method: 'POST', headers: { 'Content-Type': mime }, body: blob }).catch(() => null) : null,
        ]);
        const d = r.ok ? await r.json() : null;
        const file = f?.ok ? await f.json().catch(() => null) : null;
        const said = (d?.text || '').trim() || shown; // Whisper heard nothing but the live text did: keep the live text
        const text = [file?.url ? `📎 ${file.name} ${file.url}` : '', said].filter(Boolean).join('\n');
        bar.close();
        put(base, text);
        // words already on screen stay; only the corrected or new ones rise
        if (shown) fx.show(base, text); else await reveal(fx, base, text);
        fx.done();
        note(ph);
        if (!said && !file?.url) hint(r.ok ? t().none : t().fail);
      } catch { bar.close(); if (shown) put(base, shown); fx.done(); hint(t().fail); }
      button.classList.remove('busy');
      field.focus();
    };
    stop = () => mr.state !== 'inactive' && mr.stop();
    setOn(true);
    mr.start(500);
  }

  button.addEventListener('click', async () => {
    if (button.classList.contains('busy')) return;
    if (stop) { stop(); return; }
    if (useRecorder) { if (canRecord) record(); else hint(window.isSecureContext ? t().fail : t().https); return; }
    const base = field.value;
    const rec = new SR();
    rec.lang = LOCALE[lang()] || navigator.language || 'en-US';
    rec.interimResults = true;
    rec.continuous = true;
    let done = '', heard = false, failed = '';
    const fx: DictFx = dictFx(field);
    rec.onresult = (e: any) => {
      heard = true;
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) done += e.results[i][0].transcript + ' ';
        else interim += e.results[i][0].transcript;
      }
      put(base, done + interim);
      fx.show(base, done, interim);
    };
    rec.onerror = (e: any) => { failed = e.error || 'error'; };
    rec.onend = () => {
      stop = null; setOn(false); fx.done();
      if (!heard && failed && failed !== 'no-speech' && failed !== 'aborted') {
        // Live recognition is blocked or down: switch to recording for good (the next tap records).
        useRecorder = true;
        hint(failed === 'not-allowed' ? t().allow : t().none);
        return;
      }
      field.focus();
    };
    stop = () => rec.stop();
    setOn(true);
    try { rec.start(); } catch { stop = null; setOn(false); fx.done(); useRecorder = true; if (canRecord) record(); }
  });
}

/** Mic icon (inline SVG) for the button. */
export const MIC_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M12 14a3 3 0 0 0 3-3V5a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2Z"/></svg>';

// ---------- Answers read aloud (Decision 53: "dictate → hear the answer") ----------
// The browser's own speech (speechSynthesis): free, works offline, no audio sent anywhere. Chrome cuts one long
// utterance after ~15 s, so the text is spoken sentence by sentence.
export const canSpeak = (): boolean => typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
let speakRun = 0;
let speakEnd: (() => void) | null = null;

/** Text for the ear: no markers, links, code, table bars or emoji. */
export function speakable(s: string): string {
  return s
    .replace(/\[\[[^\]]*\]\]/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^📎.*$/gmu, ' ')
    .replace(/[*_`#>|~]+/g, ' ')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/\p{Extended_Pictographic}|️/gu, '')
    .replace(/\s*\n+\s*/g, '. ')
    .replace(/\.(\s*\.)+/g, '.')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function pickVoice(loc: string): SpeechSynthesisVoice | undefined {
  const vs = speechSynthesis.getVoices();
  const two = loc.slice(0, 2);
  const mine = vs.filter((v) => v.lang.replace('_', '-').toLowerCase().startsWith(two));
  return mine.find((v) => /natural|neural|premium|enhanced|google/i.test(v.name)) || mine.find((v) => v.localService) || mine[0];
}

export function stopSpeak(): void {
  speakRun++;
  try { speechSynthesis.cancel(); } catch {}
  const f = speakEnd; speakEnd = null; f?.();
}

/** Speaks the text in the page language; onEnd runs when it finishes or is stopped. */
export function speak(text: string, lang: string, onEnd?: () => void, opt: { voice?: string; rate?: number } = {}): boolean {
  if (!canSpeak()) return false;
  stopSpeak();
  const said = speakable(text);
  if (!said) return false;
  const run = ++speakRun;
  speakEnd = onEnd || null;
  const loc = LOCALE[lang] || (/[іїєґ]/i.test(said) ? 'uk-UA' : /[а-яё]/i.test(said) ? 'ru-RU' : 'en-US');
  const parts = said.match(/[^.!?…]+[.!?…]*\s*/g)?.reduce<string[]>((a, p) => { const l = a.length - 1; if (l >= 0 && (a[l] + p).length < 220) a[l] += p; else a.push(p); return a; }, []) || [said];
  const go = (i: number) => {
    if (run !== speakRun) return;
    if (i >= parts.length) { const f = speakEnd; speakEnd = null; f?.(); return; }
    const u = new SpeechSynthesisUtterance(parts[i].trim());
    u.lang = loc;
    // The voice the person picked in voice mode (saved in the browser), else the best one for the language.
    let want = opt.voice; if (want === undefined) { try { want = localStorage.getItem('vx_voice') || ''; } catch { want = ''; } }
    const v = (want && speechSynthesis.getVoices().find((x) => x.name === want)) || pickVoice(loc); if (v) u.voice = v;
    u.rate = opt.rate || (() => { try { return Number(localStorage.getItem('vx_rate')) || 1.03; } catch { return 1.03; } })();
    u.onend = () => go(i + 1);
    u.onerror = () => go(i + 1);
    speechSynthesis.speak(u);
  };
  // Voices load late on the first call in Chrome.
  if (!speechSynthesis.getVoices().length) { let started = false; const s = () => { if (!started) { started = true; go(0); } }; speechSynthesis.addEventListener('voiceschanged', s, { once: true }); setTimeout(s, 400); } else go(0);
  return true;
}
