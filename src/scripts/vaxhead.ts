// «Живой Vax» (03.12): a live raccoon head for voice mode — the approved Pixar Vax from the cartoon, rigged.
// Why this technique: a layered Canvas 2D rig cut from the approved Veo frame (scripts/vax-head-rig.py) keeps the exact
// approved look (Rive/Lottie would need the character redrawn by hand in their editors, and a drawn copy drifts off-model),
// weighs ~80 KB of images and no runtime library, and runs at 60 fps on a phone. The fur, ears, nose and jaw are real
// pixels of the approved frame; eyes, eyelids and the mouth are drawn live, so they can blink, look and speak.
// Lip-sync: the TTS audio goes through an AnalyserNode; visemeFrom() turns its spectrum into mouth shapes
// (open / wide «и-е» / round «о-у» / closed «м-б-п»); syllable onsets give small nods, like a real speaker.

export type HeadMode = 'listen' | 'hear' | 'think' | 'talk' | 'paused';
export interface Viseme { open: number; wide: number; round: number }

const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);

/** Mouth shape from one frame of byte frequency data (AnalyserNode.getByteFrequencyData). Pure, unit-tested. */
export function visemeFrom(freq: ArrayLike<number>, sampleRate: number, fftSize: number): Viseme {
  const hz = sampleRate / fftSize;
  const band = (a: number, b: number) => {
    const i0 = Math.max(1, Math.floor(a / hz)), i1 = Math.min(freq.length - 1, Math.ceil(b / hz));
    let s = 0; for (let i = i0; i <= i1; i++) s += freq[i]; return i1 >= i0 ? s / (i1 - i0 + 1) / 255 : 0;
  };
  const lo = band(120, 900), mid = band(900, 2300), hi = band(2300, 4500), fr = band(4500, 8000);
  const vol = Math.max(lo, mid * 1.15, hi * 1.3);
  let open = clamp((vol - 0.26) / 0.36);
  // «с/ш/ф»: hiss without a voiced low band → teeth almost together, lips wide
  const hiss = clamp((fr - lo * 0.85) * 3.2);
  if (hiss > 0.35) open = Math.min(open, 0.18);
  const round = clamp((lo - mid) * 2.4 - 0.08) * clamp(open * 2);
  const wide = clamp(Math.max((mid + hi - lo * 1.5) * 2.2 + 0.25, hiss));
  return { open, wide: wide * (1 - round * 0.8), round };
}

interface Layer { x: number; y: number; w: number; h: number; px?: number; py?: number }
interface Rig { w: number; h: number; layers: Record<string, Layer>; eyes: { x: number; y: number; rx: number; ry: number }[]; mouth: { l: number; r: number; y: number; d: number; p: number; cx: number }; neck: { x: number; y: number } }

// a smoothed value: moves towards its target with its own speed
class S { v: number; t: number; k: number; constructor(v: number, k: number) { this.v = v; this.t = v; this.k = k; } step(dt: number, k = this.k) { this.v += (this.t - this.v) * (1 - Math.exp(-k * dt)); return this.v; } }

export interface VaxHead {
  setMode(m: HeadMode): void;
  /** 0..1 loudness: the user's voice while hearing, or a fake level when the browser speaks (no analyser). */
  setLevel(x: number): void;
  /** the analyser of the playing TTS audio, or null when it stops */
  setAnalyser(an: AnalyserNode | null): void;
  react(kind: 'joy' | 'nod'): void;
  /** an emotion of the answer (the same names as the particle raccoon) for ms milliseconds, 0 = until the next one */
  emote(e: string, ms?: number): void;
  start(): void;
  stop(): void;
  destroy(): void;
}

export function createVaxHead(cv: HTMLCanvasElement, base = '/mascot/rig/'): VaxHead {
  const cx = cv.getContext('2d')!;
  let rig: Rig | null = null; const img: Record<string, HTMLImageElement> = {};
  fetch(base + 'rig.json').then((r) => r.json()).then((j: Rig) => {
    for (const k of Object.keys(j.layers)) { const i = new Image(); i.decoding = 'async'; i.src = `${base}${k}.webp`; img[k] = i; }
    rig = j;
  }).catch(() => {});

  let mode: HeadMode = 'paused', level = 0, an: AnalyserNode | null = null, fbuf = new Uint8Array(0), raf = 0, on = false, last = 0;
  const T = { joy: 0, nod: 0 };
  // motion channels
  const rot = new S(0, 4), yaw = new S(0, 3.5), pitch = new S(0, 5), hy = new S(0, 6);
  const gx = new S(0, 22), gy = new S(0, 22), pup = new S(1, 6);
  const squint = new S(0, 8), joyL = new S(0, 7), earL = new S(0, 9), earR = new S(0, 9), wide = new S(1, 6);
  const mOpen = new S(0, 28), mWide = new S(0.3, 18), mRound = new S(0, 18), smile = new S(1, 6), mSide = new S(0, 5);
  let nodV = 0, nodX = 0; // a spring for nods
  // 03.12: emotions (Dmitry: livelier, brighter, more varied faces): joy, delight, love, surprise, thought, sadness, a wink
  let emo = 'neutral', emoUntil = 0, winkT = -1; const blush = new S(0, 5);
  let blinkAt = 0, blinkT = -1, dbl = false, sacAt = 0, earAt = 0, prevOpen = 0, ringE = 0;
  let lookAt = 3, lookT = 0, lookDir = 1; // 04.12: now and then he looks around while waiting
  const ph = Array.from({ length: 6 }, () => Math.random() * 100);
  const noise = (t: number, i: number) => Math.sin(t * 0.37 + ph[i]) * 0.6 + Math.sin(t * 0.83 + ph[i] * 1.7) * 0.3 + Math.sin(t * 1.9 + ph[i] * 2.3) * 0.1;

  const fit = () => {
    const r = cv.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(64, Math.round(r.width * dpr));
    if (cv.width !== w) { cv.width = w; cv.height = w; }
  };
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null; ro?.observe(cv);

  const ell = (x: number, y: number, rx: number, ry: number) => { cx.beginPath(); cx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); };
  const layer = (k: string, dx = 0, dy = 0) => { const L = rig!.layers[k], i = img[k]; if (i?.complete && i.naturalWidth) cx.drawImage(i, L.x + dx, L.y + dy, L.w, L.h); };

  function eye(e: Rig['eyes'][0], side: number, dx: number, dy: number, tt: number) {
    const x = e.x + dx, y = e.y + dy, rx = e.rx + 4, ry = (e.ry + 4) * (0.94 + wide.v * 0.06);
    cx.fillStyle = 'rgba(40,24,16,.92)'; ell(x, y, rx + 4, ry + 4); cx.fill();
    cx.save(); ell(x, y, rx, ry); cx.clip();
    const sg = cx.createRadialGradient(x - rx * 0.25, y - ry * 0.2, 4, x, y, rx * 1.1);
    sg.addColorStop(0, '#fffbf5'); sg.addColorStop(0.7, '#f1e8dc'); sg.addColorStop(1, '#c7b6a4');
    cx.fillStyle = sg; cx.fillRect(x - rx, y - ry, rx * 2, ry * 2);
    // the iris follows the gaze; a slight convergence keeps him looking at you, not through you
    const ix = x + gx.v * rx * 0.45 - side * 3, iy = y + gy.v * ry * 0.4 + 3, ir = 25.5;
    const ig = cx.createRadialGradient(ix, iy + 6, 2, ix, iy, ir);
    ig.addColorStop(0, '#e9b06a'); ig.addColorStop(0.45, '#b8732f'); ig.addColorStop(0.85, '#6a3a16'); ig.addColorStop(1, '#2b170a');
    cx.fillStyle = ig; ell(ix, iy, ir, ir); cx.fill();
    cx.fillStyle = '#120a06'; const pr = 11.5 * pup.v; ell(ix, iy, pr, pr); cx.fill();
    cx.fillStyle = 'rgba(255,255,255,.95)';
    if (emo === 'love') { const hx = ix + 7, hy = iy - 8, k = 0.55; cx.beginPath(); cx.moveTo(hx, hy + 6 * k * 2); cx.bezierCurveTo(hx - 14 * k, hy, hx - 7 * k, hy - 9 * k, hx, hy - 3 * k); cx.bezierCurveTo(hx + 7 * k, hy - 9 * k, hx + 14 * k, hy, hx, hy + 6 * k * 2); cx.fill(); }
    else { ell(ix + 8, iy - 9, 6.2, 5.6); cx.fill(); }
    if (emo === 'excited') { ell(ix - 7, iy - 4, 3.4, 3.4); cx.fill(); }
    cx.fillStyle = 'rgba(255,255,255,.7)'; ell(ix - 8, iy + 9, 2.6, 2.6); cx.fill();
    // the lid's soft shadow on the eyeball
    const sh = cx.createLinearGradient(0, y - ry, 0, y - ry * 0.35); sh.addColorStop(0, 'rgba(70,45,30,.42)'); sh.addColorStop(1, 'rgba(70,45,30,0)');
    cx.fillStyle = sh; cx.fillRect(x - rx, y - ry, rx * 2, ry * 2);
    // eyelids: blink + squint from above, a happy cheek-lid from below; a little tilt for thinking
    const bl = blinkT >= 0 ? (blinkT < 0.07 ? blinkT / 0.07 : blinkT < 0.1 ? 1 : Math.max(0, 1 - (blinkT - 0.1) / 0.11)) : 0;
    // eyes stay big and open (approved cute Vax: no half-closed, «sly» lids — rejected 22.10); lids only blink
    const wk = side > 0 && winkT >= 0 ? (winkT < 0.08 ? winkT / 0.08 : winkT < 0.45 ? 1 : Math.max(0, 1 - (winkT - 0.45) / 0.12)) : 0;
    const up = clamp(Math.max(bl, squint.v, wk)), tilt = 0 * side;
    if (up > 0.01) {
      const ly = y - ry + ry * 2.08 * up;
      cx.fillStyle = '#3c291d'; cx.beginPath(); cx.moveTo(x - rx - 2, y - ry - 4); cx.lineTo(x + rx + 2, y - ry - 4);
      cx.lineTo(x + rx + 2, ly - tilt); cx.quadraticCurveTo(x, ly + ry * 0.38 * (1 - up), x - rx - 2, ly + tilt); cx.closePath(); cx.fill();
      cx.strokeStyle = 'rgba(20,10,6,.85)'; cx.lineWidth = 3; cx.beginPath(); cx.moveTo(x + rx + 2, ly - tilt); cx.quadraticCurveTo(x, ly + ry * 0.38 * (1 - up), x - rx - 2, ly + tilt); cx.stroke();
    }
    const lo = clamp(joyL.v);
    if (lo > 0.01) {
      const ly = y + ry - ry * 1.2 * lo;
      cx.fillStyle = '#463024'; cx.beginPath(); cx.moveTo(x - rx - 2, y + ry + 4); cx.lineTo(x - rx - 2, ly + ry * 0.3); cx.quadraticCurveTo(x, ly - ry * 0.25, x + rx + 2, ly + ry * 0.3); cx.lineTo(x + rx + 2, y + ry + 4); cx.closePath(); cx.fill();
    }
    cx.restore();
    void tt;
  }

  function mouth(dx: number, dy: number) {
    const M = rig!.mouth, o = clamp(mOpen.v), r = clamp(mRound.v), w = clamp(mWide.v), s = clamp(smile.v);
    const mx = M.cx + dx + mSide.v, hw = ((M.r - M.l) / 2) * (1 + 0.07 * w - 0.34 * r) * (0.86 + 0.14 * s);
    const L = mx - hw, R = mx + hw, cy0 = M.y + dy - 3 * s * o;
    const depth = M.d * (0.35 + 0.65 * s) * (1 - 0.3 * o - 0.25 * r);
    const J = o * 38 * (1 + r * 0.2); // 03.12: 58 px made the lower jaw slide off the face («he spreads»)
    const up = (t: number) => cy0 + depth * (1 - Math.abs(2 * t - 1) ** M.p) - r * 6 * (1 - Math.abs(2 * t - 1) ** 2);
    const lowP = 1.5 - r * 0.6;
    const lowY = (t: number) => up(t) + J * (1 - Math.abs(2 * t - 1) ** lowP);
    // the lower jaw (real fur of the approved frame) drops with the mouth
    layer('chin', dx * 0.6 + mSide.v * 0.5, J * 0.85);
    const N = 18;
    if (o > 0.03) {
      cx.beginPath();
      for (let i = 0; i <= N; i++) { const t = i / N, x = L + (R - L) * t; i ? cx.lineTo(x, up(t)) : cx.moveTo(x, up(t)); }
      for (let i = N; i >= 0; i--) { const t = i / N; cx.lineTo(L + (R - L) * t, lowY(t)); }
      cx.closePath();
      const g = cx.createLinearGradient(0, up(0.5), 0, lowY(0.5)); g.addColorStop(0, '#2a0b0d'); g.addColorStop(1, '#5e1d22');
      cx.fillStyle = g; cx.fill();
      cx.save(); cx.clip();
      // teeth: a soft white band under the upper lip; tongue: rounded, at the bottom
      if (o > 0.12) { cx.fillStyle = '#f7efe4'; const th = Math.min(9, J * 0.22); cx.beginPath(); for (let i = 3; i <= N - 3; i++) { const t = i / N, x = L + (R - L) * t; i > 3 ? cx.lineTo(x, up(t) + th) : cx.moveTo(x, up(t) + th); } for (let i = N - 3; i >= 3; i--) { const t = i / N; cx.lineTo(L + (R - L) * t, up(t) - 2); } cx.closePath(); cx.fill(); }
      const tg = cx.createRadialGradient(mx, lowY(0.5) - J * 0.15, 2, mx, lowY(0.5), hw * 0.6);
      tg.addColorStop(0, '#f0909a'); tg.addColorStop(1, '#c4505e');
      cx.fillStyle = tg; ell(mx, lowY(0.5) - J * 0.05, hw * (0.5 - r * 0.15), Math.max(6, J * 0.42)); cx.fill();
      cx.restore();
      cx.strokeStyle = 'rgba(70,35,25,.55)'; cx.lineWidth = 2.5; cx.beginPath();
      for (let i = 2; i <= N - 2; i++) { const t = i / N, x = L + (R - L) * t; i > 2 ? cx.lineTo(x, lowY(t) + 1) : cx.moveTo(x, lowY(t) + 1); } cx.stroke();
    }
    // the upper lip line with little smile curls at the corners (the approved closed smile when silent)
    cx.strokeStyle = 'rgba(32,14,8,.92)'; cx.lineWidth = 5.5; cx.lineCap = 'round'; cx.lineJoin = 'round'; cx.beginPath();
    for (let i = 0; i <= N; i++) { const t = i / N, x = L + (R - L) * t; i ? cx.lineTo(x, up(t)) : cx.moveTo(x, up(t)); } cx.stroke();
    cx.lineWidth = 4; cx.beginPath(); cx.moveTo(L + 1, up(0)); cx.quadraticCurveTo(L - 7, up(0) - 3 * s, L - 9, up(0) - 9 * s); cx.moveTo(R - 1, up(1)); cx.quadraticCurveTo(R + 7, up(1) - 3 * s, R + 9, up(1) - 9 * s); cx.stroke();
  }

  function ring(C: number, R: number, tt: number) {
    // a soft halo around the circle: breathes when waiting, a spinning arc while thinking, a sound ring when talking/hearing
    cx.save();
    const glow = cx.createRadialGradient(C, C, R * 0.92, C, C, R * 1.22);
    glow.addColorStop(0, `rgba(242,169,59,${0.18 + ringE * 0.4})`); glow.addColorStop(0.5, `rgba(87,211,230,${0.08 + ringE * 0.22})`); glow.addColorStop(1, 'rgba(87,211,230,0)');
    cx.fillStyle = glow; cx.beginPath(); cx.arc(C, C, R * 1.22, 0, Math.PI * 2); cx.arc(C, C, R * 0.98, 0, Math.PI * 2, true); cx.fill();
    cx.lineCap = 'round';
    if (mode === 'think') {
      cx.lineWidth = R * 0.025; cx.strokeStyle = 'rgba(87,211,230,.85)';
      cx.beginPath(); cx.arc(C, C, R * 1.06, tt * 3, tt * 3 + 1.1); cx.stroke();
      cx.strokeStyle = 'rgba(242,169,59,.8)'; cx.beginPath(); cx.arc(C, C, R * 1.06, tt * 3 + Math.PI, tt * 3 + Math.PI + 0.7); cx.stroke();
    } else if (ringE > 0.02) {
      const n = 72; cx.lineWidth = Math.max(1.5, R * 0.018);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 - Math.PI / 2;
        let v: number;
        if (an && fbuf.length) { const k = 2 + Math.floor((Math.abs(((i / n) * 2) - 1)) * 60); v = fbuf[k] / 255; } else v = level * (0.6 + 0.4 * Math.sin(i * 1.7 + tt * 9));
        const len = R * (0.02 + 0.13 * v * ringE);
        cx.strokeStyle = i % 2 ? `rgba(87,211,230,${0.35 + v * 0.6})` : `rgba(242,169,59,${0.35 + v * 0.6})`;
        cx.beginPath(); cx.moveTo(C + Math.cos(a) * R * 1.04, C + Math.sin(a) * R * 1.04); cx.lineTo(C + Math.cos(a) * (R * 1.04 + len), C + Math.sin(a) * (R * 1.04 + len)); cx.stroke();
      }
    }
    cx.strokeStyle = `rgba(87,211,230,${0.35 + ringE * 0.4})`; cx.lineWidth = Math.max(1, R * 0.008); cx.beginPath(); cx.arc(C, C, R * 1.005, 0, Math.PI * 2); cx.stroke();
    cx.restore();
  }

  function behave(tt: number, dt: number) {
    // eyes: blinks (sometimes double), saccades; ears: little flicks
    if (blinkT >= 0) { blinkT += dt; if (blinkT > 0.22) { blinkT = -1; if (dbl) { dbl = false; blinkAt = tt + 0.12; } } }
    else if (tt > blinkAt) { blinkT = 0; dbl = Math.random() < 0.18; blinkAt = tt + (mode === 'listen' || mode === 'hear' ? 3 : 2) + Math.random() * 3.5; }
    if (tt > sacAt) {
      const big = Math.abs(gx.t);
      if (mode === 'think') { gx.t = (Math.random() < 0.5 ? -1 : 1) * (0.45 + Math.random() * 0.25); gy.t = -0.55 - Math.random() * 0.2; sacAt = tt + 0.9 + Math.random() * 1.4; }
      else if (mode === 'talk') { const away = Math.random() < 0.22; gx.t = away ? (Math.random() - 0.5) * 1.1 : (Math.random() - 0.5) * 0.12; gy.t = away ? -0.15 - Math.random() * 0.25 : (Math.random() - 0.5) * 0.1; sacAt = tt + (away ? 0.5 : 1.2) + Math.random() * 1.4; }
      else if (mode === 'listen' || mode === 'hear') { gx.t = (Math.random() - 0.5) * 0.14; gy.t = (Math.random() - 0.5) * 0.1; sacAt = tt + 1 + Math.random() * 2; }
      else { gx.t = (Math.random() - 0.5) * 0.9; gy.t = (Math.random() - 0.5) * 0.55; sacAt = tt + 0.8 + Math.random() * 2.4; }
      if (Math.abs(gx.t - big) > 0.6 && blinkT < 0 && Math.random() < 0.5) { blinkT = 0; blinkAt = tt + 2 + Math.random() * 3; }
    }
    const perk = mode === 'listen' || mode === 'hear' ? 1 : 0;
    if (tt > earAt) { const k = Math.random() < 0.5 ? earL : earR; k.v += (k === earL ? -1 : 1) * (6 + Math.random() * 5); earAt = tt + 3 + Math.random() * 6; }
    earL.t = perk * 7 + (mode === 'think' ? -4 : 0); earR.t = -perk * 7 + (mode === 'think' ? 6 : 0);

    // talking: mouth from the TTS spectrum (or the level), syllable onsets → nods and lively eyes
    let tOpen = 0, tWide = 0.3, tRound = 0;
    if (mode === 'talk') {
      if (an) {
        if (fbuf.length !== an.frequencyBinCount) fbuf = new Uint8Array(an.frequencyBinCount);
        an.getByteFrequencyData(fbuf);
        const v = visemeFrom(fbuf, an.context.sampleRate, an.fftSize); tOpen = v.open; tWide = v.wide; tRound = v.round;
      } else { tOpen = clamp(level * 1.3); tWide = 0.4; }
      if (tOpen - prevOpen > 0.24 && T.nod <= 0) { nodV += 2.3 + tOpen; T.nod = 0.16; rot.t = (Math.random() - 0.5) * 8; }
    }
    prevOpen += (tOpen - prevOpen) * 0.5; T.nod -= dt; T.joy -= dt;
    // a fast attack and a softer release reads as real speech, not a flapping jaw
    mOpen.t = tOpen; mOpen.step(dt, tOpen > mOpen.v ? 34 : 16); mWide.t = tWide; mRound.t = tRound;

    // the head: calm noise in every state, a pose per state
    const n0 = noise(tt, 0), n1 = noise(tt, 1), n2 = noise(tt, 2);
    const amp = mode === 'paused' ? 1.1 : mode === 'talk' ? 1 : 0.8;
    // 04.12 (Dmitry: «Живой Vax is a still picture»): bigger, cartoon-like head motion in every state
    if (mode === 'paused' && tt > lookAt) { lookT = 1.3 + Math.random() * 0.6; lookDir = Math.random() < 0.5 ? -1 : 1; lookAt = tt + 4 + Math.random() * 4; gx.t = lookDir * 0.7; sacAt = tt + lookT; }
    lookT -= dt;
    if (mode !== 'talk' || T.nod < -0.8) rot.t = (mode === 'listen' || mode === 'hear' ? 9 : mode === 'think' ? -8 : 0) + n0 * 4 * amp + (lookT > 0 ? lookDir * 3 : 0);
    yaw.t = (mode === 'think' ? 0.35 : 0) + n1 * 0.38 * amp + (mode === 'talk' ? gx.v * 0.15 : gx.v * 0.12) + (lookT > 0 ? lookDir * 0.6 : 0);
    pitch.t = (mode === 'think' ? -0.5 : mode === 'listen' || mode === 'hear' ? 0.15 : 0) + n2 * 0.26 * amp;
    // hearing: small «I see» nods with the user's voice
    if (mode === 'hear' && level > 0.35 && T.nod <= 0) { nodV += 0.9; T.nod = 0.6; }
    nodV += (-nodX * 60 - nodV * 9) * dt; nodX += nodV * dt;
    squint.t = 0;
    if (emoUntil && performance.now() > emoUntil) { emo = 'neutral'; emoUntil = 0; }
    if (winkT >= 0) { winkT += dt; if (winkT > 0.6) winkT = -1; }
    const E = emo;
    joyL.t = T.joy > 0 || E === 'happy' || E === 'excited' ? 0.3 : 0;
    blush.t = E === 'love' ? 1 : E === 'happy' || E === 'excited' ? 0.55 : 0;
    wide.t = E === 'surprised' ? 1.16 : E === 'excited' ? 1.1 : mode === 'listen' || mode === 'hear' || mode === 'think' ? 1.06 : 1;
    pup.t = E === 'surprised' ? 0.8 : E === 'love' || E === 'sad' ? 1.3 : E === 'excited' ? 1.25 : mode === 'listen' || mode === 'hear' ? 1.12 : T.joy > 0 ? 1.15 : 1;
    smile.t = E === 'sad' ? 0.55 : E === 'happy' || E === 'excited' || E === 'love' ? 1.15 : mode === 'think' || E === 'thinking' ? 0.75 : 1; mSide.t = mode === 'think' || E === 'thinking' ? 4 : 0;
    if (E === 'sad') { earL.t += 9; earR.t -= 9; } else if (E === 'surprised' || E === 'excited') { earL.t -= 6; earR.t += 6; }
    if (E === 'thinking' && mode !== 'talk') gy.t = Math.min(gy.t, -0.4);
    if (E === 'surprised' && mode !== 'talk') mOpen.v = Math.max(mOpen.v, 0.25);
    
    hy.t = T.joy > 0 ? -12 * Math.sin(clamp(T.joy / 1.4) * Math.PI) : 0;
    ringE += ((mode === 'talk' ? 0.4 + mOpen.v : mode === 'hear' ? 0.3 + level : mode === 'listen' ? 0.25 : 0.05) - ringE) * (1 - Math.exp(-8 * dt));
    for (const s of [rot, yaw, pitch, hy, gx, gy, pup, squint, joyL, earL, earR, wide, mWide, mRound, smile, mSide, blush]) s.step(dt);
  }

  function draw(now: number) {
    raf = 0; if (!on) return;
    raf = requestAnimationFrame(draw);
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016); last = now; const tt = now / 1000;
    if (!rig) return;
    if (!cv.width || cv.width < 64) fit();
    behave(tt, dt);
    const W = cv.width, C = W / 2, R = W * 0.4;
    cx.setTransform(1, 0, 0, 1, 0, 0); cx.clearRect(0, 0, W, W);
    ring(C, R, tt);
    // the circle: warm VAXO amber with a soft light from above
    cx.save(); cx.beginPath(); cx.arc(C, C, R, 0, Math.PI * 2); cx.clip();
    const bg = cx.createRadialGradient(C, C - R * 0.35, R * 0.1, C, C, R * 1.05);
    bg.addColorStop(0, '#f6c56a'); bg.addColorStop(0.6, '#e8a945'); bg.addColorStop(1, '#c9822a');
    cx.fillStyle = bg; cx.fillRect(0, 0, W, W);
    // the frame: rig pixels → the circle (shows ears to the apron's top)
    const k = (R * 2) / 760; cx.translate(C - 366 * k, C - 400 * k); cx.scale(k, k);
    const br = Math.sin(tt * 1.7) * 0.01 + mOpen.v * 0.012; // breathing, and a little stretch on open vowels
    const ny = rig.neck;
    cx.save(); cx.translate(ny.x, 900); cx.scale(1 + br * 0.5, 1 - br); cx.translate(-ny.x, -900); layer('body'); cx.restore();
    const Y = yaw.v, P = pitch.v + nodX * 0.12;
    cx.translate(ny.x + Y * 7, ny.y + hy.v + P * 6); cx.rotate((rot.v * Math.PI) / 180); cx.scale(1 - Math.abs(Y) * 0.02, 1 + br); cx.translate(-ny.x, -ny.y);
    for (const [kk, s, sg] of [['earL', earL, -1], ['earR', earR, 1]] as const) {
      const L = rig.layers[kk]; cx.save(); cx.translate(L.px! - Y * 4, L.py! - P * 3); cx.rotate((s.v * Math.PI) / 180); cx.translate(-L.px!, -L.py!); layer(kk); cx.restore(); void sg;
    }
    layer('head');
    const ex = Y * 3, ey = P * 3.5; // 03.12: smaller parallax — the features no longer slide off the face
    rig.eyes.forEach((e, i) => eye(e, i ? 1 : -1, ex, ey, tt));
    if (blush.v > 0.02) for (const e of rig.eyes) { const bx = e.x + ex * 0.8 + (e.x < 366 ? -10 : 10), by = e.y + 70 + ey; const g = cx.createRadialGradient(bx, by, 2, bx, by, 46); g.addColorStop(0, `rgba(255,120,140,${0.42 * blush.v})`); g.addColorStop(1, 'rgba(255,120,140,0)'); cx.fillStyle = g; ell(bx, by, 48, 30); cx.fill(); }
    mouth(Y * 4, P * 4);
    layer('nose', Y * 5, P * 4.5);
    cx.restore();
  }

  const vis = () => { if (document.hidden) { cancelAnimationFrame(raf); raf = 0; } else if (on && !raf) { last = 0; raf = requestAnimationFrame(draw); } };
  document.addEventListener('visibilitychange', vis);
  let prevMode: HeadMode = 'paused';
  return {
    setMode(m) { if (prevMode === 'think' && m === 'talk') T.joy = 1.4; prevMode = mode = m; sacAt = 0; },
    setLevel(x) { level = clamp(x); },
    emote(e, ms = 0) {
      emo = e; emoUntil = ms ? performance.now() + ms : 0;
      if (e === 'happy' || e === 'excited' || e === 'love') T.joy = e === 'excited' ? 1.4 : 0.9;
      if (e === 'surprised') { nodV -= 2.2; }
      if (e === 'wink') winkT = 0;
    },
    setAnalyser(a) { an = a; if (a) { a.smoothingTimeConstant = 0.45; a.minDecibels = -88; a.maxDecibels = -22; } },
    react(kind) { if (kind === 'joy') T.joy = 1.4; else nodV += 1.4; },
    start() { if (on) return; on = true; fit(); last = 0; if (!raf) raf = requestAnimationFrame(draw); },
    stop() { on = false; cancelAnimationFrame(raf); raf = 0; },
    destroy() { on = false; cancelAnimationFrame(raf); ro?.disconnect(); document.removeEventListener('visibilitychange', vis); },
  };
}
