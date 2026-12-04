// «Живой Vax» v4 (04.12, Dmitry: «badly animated, not the cute face we have everywhere, the face floats»).
// The drawn rig (vaxhead.ts) painted eyes and a mouth over a still frame, and that is what floated. Now the live head IS the
// approved cartoon Vax: real Veo clips of him (waiting, listening, talking — ~/Завод (VAXO)/Мультик/vax-companion/),
// cut to a square and played as seamless loops. Two <video> elements cross-fade, so a loop seam or a change of state never
// jumps. Talking follows the voice: the clip runs a bit faster on loud syllables and slower on quiet ones.
// The emotions of the answer are shown around him (a hop of joy, hearts, a surprised start, a thoughtful tilt), never by
// redrawing his face — so it always stays the cute face from the cartoon.
import type { HeadMode, VaxHead } from './vaxhead';

type Clip = 'idle' | 'listen' | 'talk';
const CLIP: Record<HeadMode, Clip> = { paused: 'idle', listen: 'idle', hear: 'listen', think: 'listen', talk: 'talk' };
const RATE: Record<HeadMode, number> = { paused: 0.9, listen: 1, hear: 1, think: 0.8, talk: 1 };
const FADE = 0.4; // seconds of cross-fade

const CSS = `
.v-vid{position:relative;width:100%;aspect-ratio:1;border-radius:50%;overflow:hidden;background:#e7b24c;
  box-shadow:0 0 0 3px rgba(255,214,140,.35),0 18px 60px rgba(0,0,0,.45);transition:box-shadow .5s,transform .5s cubic-bezier(.3,1.4,.5,1)}
.v-vid video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity ${FADE}s linear;will-change:transform,opacity;transform:scale(1.05)}
.v-vid video.on{opacity:1}
.v-vid[data-m="hear"]{box-shadow:0 0 0 4px rgba(126,240,208,.75),0 0 46px rgba(126,240,208,.45),0 18px 60px rgba(0,0,0,.45)}
.v-vid[data-m="think"]{box-shadow:0 0 0 4px rgba(170,150,255,.7),0 0 46px rgba(170,150,255,.4),0 18px 60px rgba(0,0,0,.45)}
.v-vid[data-m="talk"]{box-shadow:0 0 0 4px rgba(255,200,110,.8),0 0 calc(30px + var(--lv,0) * 50px) rgba(255,190,90,.55),0 18px 60px rgba(0,0,0,.45)}
.v-vid .v-fx{position:absolute;inset:0;pointer-events:none}
.v-vid .v-fx i{position:absolute;font-style:normal;font-size:clamp(16px,7cqw,34px);animation:vfx 1.6s ease-out forwards;filter:drop-shadow(0 2px 6px rgba(0,0,0,.25))}
@keyframes vfx{0%{transform:translateY(0) scale(.4);opacity:0}20%{opacity:1;transform:translateY(-10%) scale(1)}100%{transform:translateY(-140%) scale(.9);opacity:0}}
.v-vid .v-dots{position:absolute;left:50%;bottom:9%;transform:translateX(-50%);display:none;gap:6px}
.v-vid[data-m="think"] .v-dots{display:flex}
.v-vid .v-dots b{width:9px;height:9px;border-radius:50%;background:#fff;opacity:.85;animation:vdot 1.1s infinite ease-in-out}
.v-vid .v-dots b:nth-child(2){animation-delay:.15s}.v-vid .v-dots b:nth-child(3){animation-delay:.3s}
@keyframes vdot{0%,100%{transform:translateY(0);opacity:.45}40%{transform:translateY(-7px);opacity:1}}
.v-vid.e-happy,.v-vid.e-excited{animation:vhop .7s cubic-bezier(.3,1.6,.5,1)}
.v-vid.e-excited{animation-iteration-count:2}
.v-vid.e-surprised{animation:vstart .5s cubic-bezier(.3,1.8,.5,1)}
.v-vid.e-thinking{transform:rotate(-4deg)}
.v-vid.e-sad{transform:translateY(3%) scale(.97)}.v-vid.e-sad video{filter:saturate(.75) brightness(.95)}
.v-vid.e-calm{transform:scale(.985)}
.v-vid.e-wink,.v-vid.e-love{animation:vhop .8s cubic-bezier(.3,1.4,.5,1)}
@keyframes vhop{0%{transform:translateY(0)}35%{transform:translateY(-5%) scale(1.02)}65%{transform:translateY(1%)}100%{transform:none}}
@keyframes vstart{0%{transform:scale(1)}40%{transform:scale(1.06)}100%{transform:scale(1)}}
@media (prefers-reduced-motion:reduce){.v-vid,.v-vid video{transition:none;animation:none!important}}
`;

const FX: Record<string, string[]> = { love: ['💛', '💛', '✨'], happy: ['✨', '✨'], excited: ['✨', '⭐', '✨'], surprised: ['❗'], wink: ['✨'], sad: ['💧'] };

export function createVaxVideo(box: HTMLElement, base = '/mascot/live2/'): VaxHead {
  if (!document.getElementById('vxv-css')) { const st = document.createElement('style'); st.id = 'vxv-css'; st.textContent = CSS; document.head.append(st); }
  box.classList.add('v-vid');
  const mk = () => { const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.setAttribute('muted', ''); v.preload = 'auto'; v.disablePictureInPicture = true; return v; };
  const A = mk(), B = mk();
  const fx = document.createElement('div'); fx.className = 'v-fx';
  const dots = document.createElement('div'); dots.className = 'v-dots'; dots.innerHTML = '<b></b><b></b><b></b>';
  box.replaceChildren(A, B, fx, dots);
  box.style.backgroundImage = `url(${base}idle.jpg)`; box.style.backgroundSize = 'cover';
  // the three clips are fetched once, so a change of state starts at once
  for (const c of ['idle', 'listen', 'talk'] as Clip[]) { const l = document.createElement('link'); l.rel = 'preload'; l.as = 'video'; l.href = `${base}${c}.mp4`; document.head.append(l); }

  let cur = A, clip: Clip | '' = '', mode: HeadMode = 'paused', on = false, level = 0, lvS = 0, raf = 0, an: AnalyserNode | null = null;
  let tbuf = new Uint8Array(0), emoT = 0, fading = false, rot = 0, px = 0, py = 0;
  const other = () => (cur === A ? B : A);

  /** Starts `c` on the hidden element and cross-fades to it once it really plays. */
  function show(c: Clip, at = 0) {
    const nx = other();
    const src = `${base}${c}.mp4`;
    if (!nx.src.endsWith(src)) nx.src = src;
    fading = true;
    const go = () => {
      nx.playbackRate = RATE[mode];
      nx.classList.add('on'); cur.classList.remove('on');
      const old = cur; cur = nx; clip = c;
      setTimeout(() => { if (old !== cur) old.pause(); fading = false; }, FADE * 1000 + 50);
    };
    try { nx.currentTime = at; } catch { /* not loaded yet */ }
    const p = nx.play();
    if (p) p.then(go).catch(() => { fading = false; }); else go();
  }

  function tick() {
    raf = requestAnimationFrame(tick);
    // loudness of the voice (the analyser of the playing answer) or of the person
    if (an) {
      if (tbuf.length !== an.fftSize) tbuf = new Uint8Array(an.fftSize);
      an.getByteTimeDomainData(tbuf); let q = 0; for (const v of tbuf) q += (v - 128) ** 2;
      level = Math.min(1, Math.sqrt(q / tbuf.length) / 22);
    }
    lvS += (level - lvS) * 0.18;
    box.style.setProperty('--lv', lvS.toFixed(3));
    if (mode === 'talk' && clip === 'talk') cur.playbackRate = 0.88 + lvS * 0.3;
    // 04.12 micro-motion: the head is never frozen — a slow breath and sway, leaning in while listening, a thoughtful
    // tilt while thinking, small nods on loud syllables while talking. Springs, so a change of state never jumps.
    const t = performance.now() / 1000;
    const tr = mode === 'hear' ? 2.2 : mode === 'think' ? -3 + Math.sin(t * 0.9) * 0.8 : mode === 'talk' ? Math.sin(t * 1.9) * 1.1 : Math.sin(t * 0.55) * 0.9;
    const ty = (mode === 'hear' ? -1.2 : 0) + Math.sin(t * 1.4) * 0.5 + (mode === 'talk' ? lvS * 1.6 : 0);
    const tx = Math.sin(t * 0.37) * 0.6 + (mode === 'hear' ? 0.8 : 0);
    const k = 0.06; rot += (tr - rot) * k; py += (ty - py) * 0.15; px += (tx - px) * k;
    const z = 1.05 + (mode === 'hear' ? 0.02 : 0) + Math.sin(t * 1.4) * 0.006;
    const tf = `translate(${px.toFixed(2)}%,${py.toFixed(2)}%) rotate(${rot.toFixed(2)}deg) scale(${z.toFixed(3)})`;
    A.style.transform = tf; B.style.transform = tf;
    // seamless loop: a little before the end the same clip starts again on the other element
    if (!fading && cur.duration && cur.currentTime > cur.duration - FADE - 0.1) show(clip || 'idle', 0);
    if (!fading && clip !== CLIP[mode]) show(CLIP[mode], CLIP[mode] === 'idle' ? Math.random() * 4 : 0);
  }

  const api: VaxHead = {
    setMode(m) { mode = m; box.dataset.m = m; if (cur.playbackRate !== undefined && mode !== 'talk') cur.playbackRate = RATE[m]; },
    setLevel(x) { if (!an) level = Math.max(0, Math.min(1, x)); },
    setAnalyser(a) { an = a; if (!a) level = 0; },
    react(kind) { api.emote(kind === 'joy' ? 'happy' : 'calm', 900); },
    emote(e, ms = 0) {
      clearTimeout(emoT);
      box.className = box.className.replace(/\be-\w+/g, '').trim();
      if (!e || e === 'neutral') return;
      void box.offsetWidth; box.classList.add('e-' + e);
      for (const [i, s] of (FX[e] || []).entries()) {
        const el = document.createElement('i'); el.textContent = s;
        el.style.left = `${18 + Math.random() * 64}%`; el.style.top = `${22 + Math.random() * 30}%`; el.style.animationDelay = `${i * 0.18}s`;
        fx.append(el); setTimeout(() => el.remove(), 2200 + i * 200);
      }
      emoT = window.setTimeout(() => api.emote('neutral'), ms || 2600);
    },
    start() { if (on) return; on = true; if (!clip) show(CLIP[mode], 0); else cur.play().catch(() => {}); raf = requestAnimationFrame(tick); },
    stop() { on = false; cancelAnimationFrame(raf); A.pause(); B.pause(); },
    destroy() { api.stop(); for (const v of [A, B]) { v.removeAttribute('src'); v.load(); } box.replaceChildren(); },
  };
  return api;
}
