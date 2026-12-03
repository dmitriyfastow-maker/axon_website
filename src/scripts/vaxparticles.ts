// «Енот Vax» from glowing particles (03.12, Dmitry: the cat-face reference — a dark blue disc, the face drawn by thousands
// of twinkling warm-white and blue particles, stripes, a spark by the ear, emotions, particles that scatter and gather).
// Our raccoon in that style: the mask around big round eyes, striped ears, the stripe up the forehead, a white muzzle and a
// kind smile — never sly. Every particle has a fixed place on a feature (outline, mask, eye, mouth…); a feature's shape is
// a function of the emotion, so changing the emotion morphs the particles, and a burst throws them out and lets them
// spring back. The mouth follows the voice (visemeFrom). Canvas 2D, pre-rendered glow sprites, ~1.5–2.4k particles.
import { visemeFrom, type HeadMode } from './vaxhead';

export type Emotion = 'neutral' | 'happy' | 'excited' | 'love' | 'surprised' | 'thinking' | 'calm' | 'sad' | 'wink';
export const EMOTIONS: Emotion[] = ['neutral', 'happy', 'excited', 'love', 'surprised', 'thinking', 'calm', 'sad', 'wink'];
export interface VaxParticles {
  setMode(m: HeadMode): void;
  setLevel(x: number): void;
  setAnalyser(an: AnalyserNode | null): void;
  /** shows an emotion for ms milliseconds (0 = until the next one), then goes back to neutral */
  emote(e: Emotion, ms?: number): void;
  start(): void;
  stop(): void;
  destroy(): void;
}

type P2 = [number, number];
const TAU = Math.PI * 2;
const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const ease = (k: number) => k * k * (3 - 2 * k);

/** Catmull-Rom through the points, then resampled by arc length: f(u) for u in 0..1. */
function curve(pts: P2[], closed = false): (u: number) => P2 {
  const P = closed ? [pts[pts.length - 1], ...pts, pts[0], pts[1]] : [pts[0], ...pts, pts[pts.length - 1]];
  const dense: P2[] = [];
  for (let i = 1; i < P.length - 2; i++) {
    const [p0, p1, p2, p3] = [P[i - 1], P[i], P[i + 1], P[i + 2]];
    for (let k = 0; k < 12; k++) {
      const t = k / 12, t2 = t * t, t3 = t2 * t;
      dense.push([0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
        0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)]);
    }
  }
  dense.push(closed ? dense[0] : P[P.length - 2]);
  const L = [0]; for (let i = 1; i < dense.length; i++) L.push(L[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]));
  const tot = L[L.length - 1] || 1;
  return (u: number) => {
    const s = clamp(u) * tot; let lo = 0, hi = L.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (L[m] < s) lo = m; else hi = m; }
    const k = (s - L[lo]) / ((L[hi] - L[lo]) || 1);
    return [lerp(dense[lo][0], dense[hi][0], k), lerp(dense[lo][1], dense[hi][1], k)];
  };
}
const mirror = (pts: P2[]): P2[] => pts.map(([x, y]) => [-x, y] as P2);
function inside(poly: P2[], x: number, y: number) { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; }
function fillPts(poly: P2[], n: number, rnd: () => number): P2[] {
  let x0 = 9, x1 = -9, y0 = 9, y1 = -9; for (const [x, y] of poly) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const out: P2[] = []; for (let g = 0; out.length < n && g < n * 60; g++) { const x = lerp(x0, x1, rnd()), y = lerp(y0, y1, rnd()); if (inside(poly, x, y)) out.push([x, y]); }
  return out;
}
function seeded(s: number) { return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; }

// ---- the raccoon (face units: cheeks at x ±1, ear tips y -1.02, chin y 0.7; drawn at 0.31 of the canvas)
const HEAD_L: P2[] = [[0, -0.6], [-0.3, -0.6], [-0.55, -0.52], [-0.76, -0.36], [-0.88, -0.16], [-1.04, -0.02], [-0.9, 0.05], [-1.0, 0.17], [-0.84, 0.21], [-0.92, 0.33], [-0.74, 0.35], [-0.74, 0.47], [-0.56, 0.52], [-0.38, 0.62], [-0.18, 0.68], [0, 0.7]];
const HEAD: P2[] = [...HEAD_L, ...mirror(HEAD_L).reverse().slice(1)];
const EAR_L: P2[] = [[-0.3, -0.6], [-0.36, -0.86], [-0.5, -1.01], [-0.66, -1.0], [-0.78, -0.86], [-0.82, -0.62], [-0.77, -0.42]];
const EAR_IN_L: P2[] = [[-0.4, -0.63], [-0.45, -0.84], [-0.54, -0.93], [-0.64, -0.92], [-0.71, -0.82], [-0.73, -0.62]];
const EAR_PIVOT_L: P2 = [-0.56, -0.58];
const EAR_STRIPES_L: P2[][] = [[[-0.47, -0.74], [-0.58, -0.71], [-0.7, -0.74]], [[-0.45, -0.66], [-0.58, -0.62], [-0.72, -0.66]]];
// the bandit mask around each eye, cute and round (it droops a little towards the cheek)
const MASK_L: P2[] = [[-0.1, -0.14], [-0.2, -0.27], [-0.4, -0.3], [-0.6, -0.24], [-0.74, -0.08], [-0.76, 0.1], [-0.64, 0.2], [-0.46, 0.14], [-0.3, 0.1], [-0.14, 0.06]];
const STRIPE: P2[] = [[-0.05, -0.58], [0.05, -0.58], [0.06, -0.3], [0.035, -0.12], [-0.035, -0.12], [-0.06, -0.3]];
const BROW_STROKES_L: P2[][] = [[[-0.18, -0.52], [-0.24, -0.42]], [[-0.3, -0.54], [-0.36, -0.44]]];
const MUZZLE: P2[] = [[-0.3, 0.12], [-0.38, 0.3], [-0.3, 0.48], [0, 0.56], [0.3, 0.48], [0.38, 0.3], [0.3, 0.12], [0, 0.08]];
const WHISK_L: P2[][] = [[[-0.5, 0.3], [-0.78, 0.26]], [[-0.5, 0.36], [-0.8, 0.38]], [[-0.48, 0.42], [-0.74, 0.48]]];
const EYE: [P2, P2] = [[-0.38, -0.08], [0.38, -0.08]];
const EX = 0.17, EY = 0.155;

type Kind = 'line' | 'fill' | 'eye' | 'brow' | 'nose' | 'mouth' | 'tongue' | 'star';
interface Pt { k: Kind; side: number; u: number; r: number; bx: number; by: number; x: number; y: number; vx: number; vy: number; c: number; a: number; tw: number; sz: number; ear: number; on: number }

// colours: 0 warm white, 1 gold, 2 cyan, 3 blue, 4 pink, 5 white
const COLS = ['255,240,214', '255,204,128', '120,222,255', '86,150,255', '255,150,214', '255,255,255'];

export function createVaxParticles(canvas: HTMLCanvasElement, lang = 'en'): VaxParticles {
  const cx = canvas.getContext('2d')!;
  const small = Math.min(window.innerWidth, window.innerHeight) < 700 || (navigator.hardwareConcurrency || 8) <= 4;
  const rnd = seeded(7);
  const P: Pt[] = [];
  const add = (k: Kind, side: number, u: number, r: number, b: P2, c: number, a = 1, ear = 0) => P.push({ k, side, u, r, bx: b[0], by: b[1], x: b[0] + (rnd() - 0.5) * 3, y: b[1] + (rnd() - 0.5) * 3, vx: 0, vy: 0, c, a, tw: rnd() * TAU, sz: 0.6 + rnd() * 0.9, ear, on: 1 });
  const line = (pts: P2[], n: number, c: number, closed = false, jit = 0.012, a = 1, ear = 0) => { const f = curve(pts, closed); for (let i = 0; i < n; i++) { const u = rnd(), [x, y] = f(u); add('line', 0, u, 0, [x + (rnd() - 0.5) * jit * 2, y + (rnd() - 0.5) * jit * 2], c, a, ear); } };
  const fill = (poly: P2[], n: number, c: number, a = 0.5, kind: Kind = 'fill', ear = 0) => { for (const p of fillPts(poly, n, rnd)) add(kind, 0, 0, 0, p, c, a, ear); };
  const sc = small ? 0.65 : 1, N = (n: number) => Math.round(n * sc);
  // outline of the head (warm white and gold), fluffy cheeks
  line(HEAD, N(620), 0, true, 0.018); line(HEAD, N(160), 1, true, 0.03, 0.7);
  for (const s of [1, -1]) {
    const m = (pts: P2[]) => (s > 0 ? pts : mirror(pts));
    const ear = s > 0 ? 1 : 2;
    line(m(EAR_L), N(150), 0, false, 0.014, 1, ear); line(m(EAR_IN_L), N(70), 2, false, 0.012, 0.8, ear);
    for (const st of EAR_STRIPES_L) line(m(st), N(34), 2, false, 0.016, 0.95, ear);
    fill(m(EAR_IN_L), N(40), 3, 0.35, 'fill', ear);
    line(m(MASK_L), N(150), 2, true, 0.012, 0.9); fill(m(MASK_L), N(240), 3, 0.42);
    for (const st of BROW_STROKES_L) line(m(st), N(26), 2, false, 0.014);
    for (const w of WHISK_L) line(m(w), N(22), 5, false, 0.006, 0.55);
    // the eye: outline (r=1) and glow fill (r<1); brows that only show for some emotions
    for (let i = 0; i < N(300); i++) { const ring = i < N(90); add('eye', s, rnd(), ring ? 1 : Math.sqrt(rnd()) * 0.94, [0, 0], 5, ring ? 1 : 0.75); }
    for (let i = 0; i < N(60); i++) add('brow', s, rnd(), rnd(), [0, 0], 5, 1);
  }
  line(STRIPE, N(110), 2, true, 0.01); fill(STRIPE, N(70), 3, 0.5);
  line(MUZZLE, N(120), 0, true, 0.02, 0.5); fill(MUZZLE, N(160), 0, 0.16);
  for (let i = 0; i < N(90); i++) add('nose', 0, rnd(), i < N(40) ? 1 : Math.sqrt(rnd()), [0, 0], 4, 0.9);
  for (let i = 0; i < N(180); i++) add('mouth', 0, rnd(), i % 3, [0, 0], i % 3 === 2 ? 4 : 0, 1);
  for (let i = 0; i < N(70); i++) add('tongue', 0, rnd(), Math.sqrt(rnd()), [0, 0], 4, 0.6);
  for (let i = 0; i < 26; i++) add('star', 0, rnd(), rnd(), [0, 0], i % 2 ? 1 : 5, 0.9);
  // the background dust of the disc
  const dust = Array.from({ length: small ? 90 : 160 }, () => { const a = rnd() * TAU, r = Math.sqrt(rnd()) * 0.98; return { x: Math.cos(a) * r, y: Math.sin(a) * r, tw: rnd() * TAU, c: rnd() < 0.5 ? 2 : 0 }; });

  // glow sprites (one per colour)
  const SPR = COLS.map((c) => { const s = document.createElement('canvas'); s.width = s.height = 32; const g = s.getContext('2d')!; const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16); gr.addColorStop(0, `rgba(${c},1)`); gr.addColorStop(0.18, `rgba(${c},0.9)`); gr.addColorStop(0.45, `rgba(${c},0.25)`); gr.addColorStop(1, `rgba(${c},0)`); g.fillStyle = gr; g.fillRect(0, 0, 32, 32); return s; });

  // ---- state
  let mode: HeadMode = 'paused', level = 0, an: AnalyserNode | null = null, freq: Uint8Array<ArrayBuffer> | null = null;
  let emo: Emotion = 'neutral', prevEmo: Emotion = 'neutral', emoK = 1, emoUntil = 0, label = '', labelAt = 0;
  let open = 0, wide = 0, round = 0, nod = 0, lastOpen = 0;
  let blink = 0, blinkAt = 1.5, gazeX = 0, gazeY = 0, gazeTX = 0, gazeTY = 0, gazeAt = 0;
  let earL = 0, earR = 0, twitchAt = 3, tilt = 0, bob = 0, think = 0;
  let raf = 0, running = false, last = 0, W = 0;
  const T0 = performance.now();
  const NAMES: Record<string, Partial<Record<Emotion, string>>> = {
    ru: { happy: 'РАДОСТЬ', excited: 'ВОСТОРГ', love: 'ЛЮБОВЬ', surprised: 'УДИВЛЕНИЕ', thinking: 'ДУМАЮ', calm: 'СПОКОЙСТВИЕ', sad: 'ГРУСТЬ', wink: 'ПОДМИГНУЛ' },
    ua: { happy: 'РАДІСТЬ', excited: 'ЗАХВАТ', love: 'ЛЮБОВ', surprised: 'ЗДИВУВАННЯ', thinking: 'ДУМАЮ', calm: 'СПОКІЙ', sad: 'СУМ', wink: 'ПІДМОРГНУВ' },
    en: { happy: 'HAPPY', excited: 'EXCITED', love: 'LOVE', surprised: 'SURPRISED', thinking: 'THINKING', calm: 'CALM', sad: 'SAD', wink: 'WINK' },
  };

  const burst = (power: number) => { for (const p of P) { const a = Math.atan2(p.y, p.x) + (rnd() - 0.5) * 1.2, f = power * (0.4 + rnd()); p.vx += Math.cos(a) * f; p.vy += Math.sin(a) * f; } };

  // ---- feature shapes for an emotion
  type EyeShape = 'open' | 'wide' | 'arc' | 'line' | 'heart' | 'sad';
  const eyeOf = (e: Emotion, side: number): EyeShape => e === 'happy' ? 'arc' : e === 'excited' || e === 'surprised' ? 'wide' : e === 'love' ? 'heart' : e === 'calm' ? 'line' : e === 'sad' ? 'sad' : e === 'wink' ? (side > 0 ? 'arc' : 'open') : 'open';
  function eyePt(sh: EyeShape, u: number, r: number): P2 {
    const a = u * TAU;
    switch (sh) {
      case 'wide': return [Math.cos(a) * r * EX * 1.18, Math.sin(a) * r * EY * 1.22];
      case 'sad': return [Math.cos(a) * r * EX * 0.92, Math.sin(a) * r * EY * 0.9 + 0.02];
      case 'arc': { const x = (u - 0.5) * 2 * EX * 1.05; return [x, 0.03 - Math.sin(u * Math.PI) * EY * 0.85 + (r - 0.5) * 0.035]; }
      case 'line': { const x = (u - 0.5) * 2 * EX; return [x, 0.04 + Math.sin(u * Math.PI) * EY * 0.28 + (r - 0.5) * 0.025]; }
      case 'heart': { const t = a, hx = 16 * Math.sin(t) ** 3, hy = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t); const k = 0.0135 * (r < 1 ? Math.sqrt(r) : 1); return [hx * k, -hy * k + 0.015]; }
      default: return [Math.cos(a) * r * EX, Math.sin(a) * r * EY];
    }
  }
  const pupilOf = (sh: EyeShape) => (sh === 'open' || sh === 'sad' ? 1 : sh === 'wide' ? 0.78 : 0);
  // brows: raised for surprised, tilted for sad and thinking; hidden otherwise
  function browPt(e: Emotion, side: number, u: number): [number, number, number] {
    const x = (u - 0.5) * 0.22;
    if (e === 'surprised' || e === 'excited') return [x, -0.37 - Math.cos((u - 0.5) * 2) * 0.03, 1];
    if (e === 'sad') return [x, -0.31 + (u - 0.5) * 0.12, 1];
    if (e === 'thinking' && side < 0) return [x, -0.36 - Math.sin(u * Math.PI) * 0.03, 1];
    return [x, -0.28, 0];
  }
  // mouth: the raccoon «ω» smile; the lower lip opens with the voice; the smile bends with the emotion
  const smileOf = (e: Emotion) => (e === 'happy' ? 1 : e === 'excited' ? 1.1 : e === 'love' ? 0.9 : e === 'calm' ? 0.6 : e === 'sad' ? -1.3 : e === 'surprised' ? 0 : e === 'wink' ? 0.9 : e === 'thinking' ? 0.15 : 0.55);
  const baseOpen = (e: Emotion) => (e === 'excited' ? 0.4 : e === 'surprised' ? 0.32 : e === 'happy' ? 0.12 : 0);
  function mouthPt(u: number, part: number, sm: number, op: number, wd: number, rd: number): P2 {
    const w = 0.2 * (1 + wd * 0.25 - rd * 0.45), y0 = 0.29;
    if (part === 0) { // upper lip: ω from corner to corner through the centre under the nose
      const x = (u - 0.5) * 2 * w, t = Math.abs(x) / w;
      return [x, y0 + Math.sin(t * Math.PI) * 0.045 - t * t * 0.04 * sm + (1 - t) * 0.005];
    }
    if (part === 1) { // the line from the nose down
      return [0, 0.2 + u * 0.09];
    }
    // lower lip: an arc below that opens
    const x = (u - 0.5) * 2 * w * (0.92 - rd * 0.2), t = Math.abs(x) / w;
    const depth = 0.02 + op * 0.2 + rd * op * 0.05;
    return [x, y0 + 0.01 - t * t * 0.04 * sm + Math.cos(t * Math.PI / 2) * depth];
  }
  const noseTri: P2[] = [[-0.1, 0.1], [0.1, 0.1], [0.06, 0.16], [0, 0.2], [-0.06, 0.16]];
  const noseF = curve(noseTri, true);

  function resize() {
    const r = canvas.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(200, Math.round(r.width * dpr)) || 600;
    if (w !== W) { if (W) { const k = w / W; for (const q of P) { q.x *= k; q.y *= k; q.vx = q.vy = 0; } } else for (const q of P) { q.x = w / 2 + (q.bx * 0.355 + (Math.random() - 0.5) * 0.9) * w; q.y = w / 2 + (q.by * 0.355 + (Math.random() - 0.5) * 0.9) * w; } W = w; canvas.width = canvas.height = w; }
  }

  function frame(now: number) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    resize();
    const dt = Math.min(0.05, (now - (last || now)) / 1000); last = now;
    const t = (now - T0) / 1000;
    // the voice → the mouth
    let vis = { open: 0, wide: 0, round: 0 };
    if (an && mode === 'talk') { freq ??= new Uint8Array(an.frequencyBinCount); if (freq.length !== an.frequencyBinCount) freq = new Uint8Array(an.frequencyBinCount); an.getByteFrequencyData(freq); vis = visemeFrom(freq, an.context.sampleRate, an.fftSize); }
    else if (mode === 'talk') { const v = clamp(level); vis = { open: clamp((v - 0.12) * 1.6), wide: 0.4, round: 0 }; }
    const kk = 1 - Math.exp(-dt * 22);
    open += (vis.open - open) * kk; wide += (vis.wide - wide) * kk; round += (vis.round - round) * kk;
    if (open - lastOpen > 0.25) nod = Math.min(1, nod + 0.5); lastOpen = open; nod *= Math.exp(-dt * 6);
    // emotion timing
    if (emoUntil && now > emoUntil) { prevEmo = emo; emo = 'neutral'; emoK = 0; emoUntil = 0; }
    emoK = Math.min(1, emoK + dt * 3.2);
    const ek = ease(emoK);
    // blinks and looks (never during heart or closed eyes)
    blinkAt -= dt; if (blinkAt <= 0) { blink = 1; blinkAt = 2.2 + rnd() * 3.5; if (rnd() < 0.2) blinkAt = 0.25; }
    blink = Math.max(0, blink - dt * 7);
    const bl = blink > 0 ? Math.sin(blink * Math.PI) : 0;
    if (now > gazeAt) { gazeAt = now + 700 + rnd() * 2200; gazeTX = mode === 'think' ? 0.5 : (rnd() - 0.5) * (mode === 'talk' ? 0.5 : 1.1); gazeTY = mode === 'think' ? -0.7 : (rnd() - 0.5) * 0.5; if (mode === 'listen' || mode === 'hear') { gazeTX *= 0.3; gazeTY = 0.1; } }
    const gk = 1 - Math.exp(-dt * 14); gazeX += (gazeTX - gazeX) * gk; gazeY += (gazeTY - gazeY) * gk;
    // ears: perk up while listening, a twitch now and then
    twitchAt -= dt; let tw = 0; if (twitchAt < 0) { tw = 1; twitchAt = 3 + rnd() * 5; }
    const perk = mode === 'listen' || mode === 'hear' ? -0.16 : mode === 'think' ? 0.05 : 0;
    earL += (perk + Math.sin(t * 1.3) * 0.03 - earL) * (1 - Math.exp(-dt * 6)); earR += (perk + Math.sin(t * 1.1 + 1) * 0.03 - earR) * (1 - Math.exp(-dt * 6));
    if (tw) { if (rnd() < 0.5) earL -= 0.22; else earR -= 0.22; }
    // the head: breath, tilt by state, nods with syllables
    const tt = mode === 'hear' ? 0.09 + Math.sin(t * 2) * 0.03 : mode === 'listen' ? 0.07 : mode === 'think' ? -0.06 + Math.sin(t * 0.8) * 0.04 : mode === 'talk' ? Math.sin(t * 2.3) * 0.04 : Math.sin(t * 0.7) * 0.03;
    tilt += (tt - tilt) * (1 - Math.exp(-dt * 4));
    bob = Math.sin(t * 1.6) * 0.012 + nod * 0.025 + (mode === 'hear' ? level * 0.03 : 0);
    think += ((mode === 'think' ? 1 : 0) - think) * (1 - Math.exp(-dt * 4));

    const S = W, C = S / 2, R = S * 0.355, cy0 = C + S * 0.075;
    cx.setTransform(1, 0, 0, 1, 0, 0); cx.clearRect(0, 0, S, S);
    // the disc
    const g = cx.createRadialGradient(C, C * 0.86, S * 0.04, C, C, S * 0.5);
    g.addColorStop(0, '#2b3a8f'); g.addColorStop(0.55, '#16205a'); g.addColorStop(1, '#070b26');
    cx.fillStyle = g; cx.beginPath(); cx.arc(C, C, S * 0.49, 0, TAU); cx.fill();
    cx.strokeStyle = 'rgba(150,180,255,0.22)'; cx.lineWidth = S * 0.004; cx.stroke();
    cx.globalCompositeOperation = 'lighter';
    // a soft glow behind the face, brighter with the voice
    const vol = mode === 'talk' ? open : mode === 'hear' ? level : 0;
    const gl = cx.createRadialGradient(C, cy0 - R * 0.1, 0, C, cy0 - R * 0.1, R * 1.25);
    gl.addColorStop(0, `rgba(170,150,255,${0.18 + vol * 0.12 + (emo === 'love' ? 0.12 * ek : 0)})`); gl.addColorStop(1, 'rgba(60,80,200,0)');
    cx.fillStyle = gl; cx.fillRect(0, 0, S, S);
    for (const d of dust) { const a = 0.15 + 0.25 * Math.sin(t * 1.7 + d.tw); if (a <= 0.02) continue; cx.globalAlpha = a; const s = S * 0.012; cx.drawImage(SPR[d.c], C + d.x * S * 0.47 - s / 2, C + d.y * S * 0.47 - s / 2, s, s); }
    // the outer ring reacts to the voice and the state
    const rings = mode === 'think' ? 1 : vol;
    if (rings > 0.02 || mode === 'listen') {
      cx.globalAlpha = 1; const n = 64;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU + (mode === 'think' ? t * 1.6 : 0), on = mode === 'think' ? clamp(Math.sin(a * 1 - t * 4) * 0.5 + 0.5) ** 3 : clamp(vol * (0.5 + 0.5 * Math.sin(i * 1.7 + t * 9)) + (mode === 'listen' ? 0.15 : 0));
        if (on < 0.03) continue; const rr = S * 0.46 + on * S * 0.012, s = S * (0.012 + on * 0.014); cx.globalAlpha = on;
        cx.drawImage(SPR[i % 2 ? 2 : 0], C + Math.cos(a) * rr - s / 2, C + Math.sin(a) * rr - s / 2, s, s);
      }
    }

    // the eyes glow from inside (white when open, pink hearts), like the reference
    {
      const tl = Math.cos(tilt), ts = Math.sin(tilt);
      for (let i = 0; i < 2; i++) {
        const sa = eyeOf(prevEmo, i ? 1 : -1), sb = eyeOf(emo, i ? 1 : -1);
        const w = (sh: EyeShape) => (sh === 'arc' || sh === 'line' ? 0.25 : 1);
        const gk = lerp(w(sa), w(sb), ease(emoK)) * (1 - (blink > 0 ? Math.sin(blink * Math.PI) : 0) * 0.7);
        const heart = sb === 'heart' ? ease(emoK) : 0;
        const ex = EYE[i][0], ey = EYE[i][1] + bob, px = C + (ex * tl - ey * ts) * R, py = cy0 + (ex * ts + ey * tl) * R;
        const rr = R * EX * 1.9;
        const eg = cx.createRadialGradient(px, py, 0, px, py, rr);
        const col = heart > 0.5 ? '255,140,210' : '235,240,255';
        eg.addColorStop(0, `rgba(${col},${0.55 * gk})`); eg.addColorStop(0.45, `rgba(${col},${0.22 * gk})`); eg.addColorStop(1, `rgba(${col},0)`);
        cx.globalAlpha = 1; cx.fillStyle = eg; cx.fillRect(px - rr, py - rr, rr * 2, rr * 2);
      }
    }
    // ---- every particle: its target on its feature, a spring, a twinkle
    const cs = Math.cos(tilt), sn = Math.sin(tilt);
    const smA = smileOf(prevEmo), smB = smileOf(emo), sm = lerp(smA, smB, ek);
    const op = Math.max(open, lerp(baseOpen(prevEmo), baseOpen(emo), ek) * (mode === 'talk' ? 0.6 : 1));
    const spring = 1 - Math.exp(-dt * 9), damp = Math.exp(-dt * 5);
    const shA = [eyeOf(prevEmo, -1), eyeOf(prevEmo, 1)], shB = [eyeOf(emo, -1), eyeOf(emo, 1)];
    for (const p of P) {
      let x = p.bx, y = p.by, a = p.a;
      if (p.k === 'eye') {
        const i = p.side > 0 ? 1 : 0;
        const [ax, ay] = eyePt(shA[i], p.u, p.r), [bx, by] = eyePt(shB[i], p.u, p.r);
        let ex = lerp(ax, bx, ek), ey = lerp(ay, by, ek);
        const closedish = shB[i] === 'arc' || shB[i] === 'line' || shB[i] === 'heart';
        if (!closedish) ey *= 1 - bl * 0.88;
        if (shB[i] === 'heart') { const pul = 1 + Math.sin(t * 6) * 0.06; ex *= pul; ey *= pul; }
        x = EYE[i][0] + ex; y = EYE[i][1] + ey;
        p.c = shB[i] === 'heart' ? (p.r === 1 ? 5 : 4) : 5; if (shB[i] === 'heart') a = 1;
      } else if (p.k === 'brow') {
        const [x0, y0, on] = browPt(emo, p.side, p.u);
        x = EYE[p.side > 0 ? 1 : 0][0] + x0 * (p.side > 0 ? 1 : -1); y = y0 + (p.r - 0.5) * 0.02; a *= on * ek;
      } else if (p.k === 'nose') {
        if (p.r === 1) [x, y] = noseF(p.u); else { const [px, py] = noseF(p.u); x = px * p.r; y = 0.14 + (py - 0.14) * p.r; }
        y += Math.sin(t * 2.4) * 0.004;
      } else if (p.k === 'mouth') {
        [x, y] = mouthPt(p.u, p.r, sm, op, wide, round);
        if (p.r === 1) a *= 0.8;
      } else if (p.k === 'tongue') {
        const [lx, ly] = mouthPt(p.u, 2, sm, op, wide, round), top = 0.29 + 0.01;
        x = lx * 0.8; y = lerp(top, ly - 0.012, p.r); a *= clamp((op - 0.12) * 4);
      } else if (p.k === 'star') {
        // thinking dots that circle the head; sparkles when excited or in love
        const on = Math.max(think, emo === 'excited' || emo === 'love' ? ek : 0);
        const ang = p.u * TAU + t * (0.6 + p.r * 0.4);
        x = Math.cos(ang) * (1.08 + p.r * 0.12); y = -0.12 + Math.sin(ang) * (0.95 + p.r * 0.1); a *= on * (0.5 + 0.5 * Math.sin(t * 5 + p.tw));
      }
      if (p.ear) { const s = p.ear === 1 ? 1 : -1, pv = s > 0 ? EAR_PIVOT_L : [-EAR_PIVOT_L[0], EAR_PIVOT_L[1]], ang = (s > 0 ? earL : -earR); const dx = x - pv[0], dy = y - pv[1]; x = pv[0] + dx * Math.cos(ang) - dy * Math.sin(ang); y = pv[1] + dx * Math.sin(ang) + dy * Math.cos(ang); }
      // the whole head: tilt and bob; features shift a little with the gaze (a 3/4 feel)
      const par = p.k === 'line' ? 0 : 0.03;
      const hx = x + gazeX * par, hy = y + gazeY * par * 0.6 + bob;
      const tx = C + (hx * cs - hy * sn) * R, ty = cy0 + (hx * sn + hy * cs) * R;
      p.vx = p.vx * damp + (tx - p.x) * spring * 0.5; p.vy = p.vy * damp + (ty - p.y) * spring * 0.5;
      p.x += p.vx * 0.5 + (tx - p.x) * spring * 0.5; p.y += p.vy * 0.5 + (ty - p.y) * spring * 0.5;
      if (a <= 0.01) continue;
      const twk = 0.55 + 0.45 * Math.sin(t * (2 + p.sz * 2) + p.tw);
      cx.globalAlpha = clamp(a * twk * (p.k === 'fill' ? 1 : 1));
      const s = S * 0.0125 * p.sz * (p.k === 'fill' ? 0.9 : 1.1) * (1 + vol * 0.15);
      cx.drawImage(SPR[p.c], p.x - s / 2, p.y - s / 2, s, s);
    }
    // pupils (dark, round, cute) with a highlight; they follow the gaze
    cx.globalCompositeOperation = 'source-over';
    for (let i = 0; i < 2; i++) {
      const pv = lerp(pupilOf(shA[i]), pupilOf(shB[i]), ek) * (1 - bl);
      if (pv < 0.05) continue;
      const ex = EYE[i][0] + gazeX * EX * 0.35, ey = EYE[i][1] + gazeY * EY * 0.35 + bob + (emo === 'sad' ? 0.03 : 0);
      const px = C + (ex * cs - ey * sn) * R, py = cy0 + (ex * sn + ey * cs) * R;
      const pr = R * EY * 0.55 * (emo === 'surprised' ? 0.7 : 1) * (0.9 + open * 0.08);
      cx.globalAlpha = pv; cx.fillStyle = '#0a0f2e';
      cx.beginPath(); cx.ellipse(px, py, pr * 0.9, pr * (1 - bl * 0.8), 0, 0, TAU); cx.fill();
      cx.globalCompositeOperation = 'lighter'; cx.globalAlpha = pv * 0.95;
      const hs = pr * 0.9; cx.drawImage(SPR[5], px - pr * 0.35 - hs / 2, py - pr * 0.4 - hs / 2, hs, hs);
      if (emo === 'excited') { const s2 = pr * 0.55; cx.drawImage(SPR[5], px + pr * 0.3 - s2 / 2, py + pr * 0.25 - s2 / 2, s2, s2); }
      cx.globalCompositeOperation = 'source-over';
    }
    // the spark by the ear: a little ring with a glowing star (it flares when Vax is happy)
    cx.globalCompositeOperation = 'lighter';
    const sx = C + (-0.84 * cs - -0.62 * sn) * R, sy = cy0 + (-0.84 * sn + -0.62 * cs) * R + bob * R;
    const fl = 0.7 + 0.3 * Math.sin(t * 3) + (emo !== 'neutral' ? 0.3 * ek : 0);
    cx.globalAlpha = 0.5; cx.strokeStyle = 'rgba(255,230,190,0.8)'; cx.lineWidth = S * 0.003; cx.beginPath(); cx.arc(sx, sy, R * 0.1, 0, TAU); cx.stroke();
    cx.globalAlpha = clamp(fl); const ss = R * 0.22 * fl; cx.drawImage(SPR[4], sx + R * 0.06 - ss / 2, sy + R * 0.06 - ss / 2, ss, ss); cx.drawImage(SPR[5], sx + R * 0.06 - ss / 4, sy + R * 0.06 - ss / 4, ss / 2, ss / 2);
    // the emotion's name, small, at the top of the disc (like the reference), for a moment
    if (label && now - labelAt < 2600) {
      const k = clamp(Math.min((now - labelAt) / 250, (2600 - (now - labelAt)) / 400));
      cx.globalCompositeOperation = 'source-over'; cx.globalAlpha = k * 0.85; cx.fillStyle = '#cfe9ff';
      cx.font = `600 ${Math.round(S * 0.026)}px system-ui, sans-serif`; cx.textAlign = 'center'; cx.fillText('●  ' + label, C, S * 0.085);
    }
    cx.globalAlpha = 1; cx.globalCompositeOperation = 'source-over';
  }

  return {
    setMode(m) {
      if (mode === 'think' && m === 'talk') burst(S2() * 0.004);
      mode = m;
    },
    setLevel(x) { level = clamp(x); },
    setAnalyser(a) { an = a; if (a) { a.smoothingTimeConstant = 0.45; a.minDecibels = -88; a.maxDecibels = -22; } },
    emote(e, ms = 0) {
      if (!EMOTIONS.includes(e)) return;
      if (e !== emo) { prevEmo = emo; emo = e; emoK = 0; }
      emoUntil = ms ? performance.now() + ms : 0;
      if (e === 'excited' || e === 'surprised') burst(S2() * (e === 'excited' ? 0.012 : 0.008));
      else if (e === 'love' || e === 'happy') burst(S2() * 0.004);
      if (e !== 'neutral') { label = (NAMES[lang] || NAMES.en)[e] || ''; labelAt = performance.now(); }
    },
    start() { if (running) return; running = true; last = 0; raf = requestAnimationFrame(frame); },
    stop() { running = false; cancelAnimationFrame(raf); },
    destroy() { running = false; cancelAnimationFrame(raf); an = null; },
  };
  function S2() { return W || 600; }
}
