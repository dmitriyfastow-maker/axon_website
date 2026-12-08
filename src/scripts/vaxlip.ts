// «Живой Vax» v7 (v5 →) (08.12, Dmitry: «губы и мимика не сходятся с тем, как он говорит»).
// v4 (vaxvideo.ts) played the cartoon talk clip in a loop, so the mouth moved on its own rhythm, also in pauses.
// Now the same approved cartoon Vax is cut into frames (scripts/lipsheet.py: 145 frames at 15 fps in one sheet), each with
// how open his mouth is and which frames have the closest head pose. Many times a second we read the voice that is
// playing right now (its spectrum → visemeFrom) and show the frame whose mouth matches it, choosing only between the next
// frames of the clip and frames with nearly the same head pose — so the mouth follows the syllables and closes in pauses,
// while the head keeps moving smoothly like in the cartoon. Silence = a calm closed-mouth stretch of the clip.
import { visemeFrom, type HeadMode, type VaxHead } from './vaxhead';

interface Lip { n: number; cols: number; size: number; fps: number; open: number[]; near: number[][]; dist: number[][] }

export function createVaxLip(box: HTMLElement, base = '/mascot/live3/'): VaxHead {
  const cv = document.createElement('canvas'); cv.width = cv.height = 420; // the sheet frames are 320 px: more only costs fill rate
  cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border-radius:50%;background:#e7b24c url(/mascot/live2/talk.jpg) center/cover';
  box.style.position = 'absolute'; box.style.inset = '0'; box.append(cv);
  const cx = cv.getContext('2d')!;
  const sheet = new Image(); sheet.decoding = 'async'; sheet.src = base + 'sheet.jpg';
  let lip: Lip | null = null;
  fetch(base + 'lip.json').then((r) => r.json()).then((j: Lip) => { lip = j; }).catch(() => {});
  // 08.12 v7 («мимика подвисает»): the sheet is 3840×4160, above the 4096 px texture limit of many phone GPUs, so every
  // draw from it could fall off the fast path (and iOS may drop the decoded pixels and decode again → freezes).
  // Once loaded, it is cut into pre-decoded bands of whole rows, each ≤ 4096 px, and frames are drawn from those.
  let bands: { img: CanvasImageSource; rows: number }[] = [];
  const ROWS = 12; // 12 rows × 320 px = 3840 ≤ 4096
  let cutting = false;
  const cut = async () => {
    if (!sheet.naturalWidth || bands.length || cutting) return;
    cutting = true;
    const w = sheet.naturalWidth, h = sheet.naturalHeight, rh = Math.round(h / Math.ceil(h / 320)) || 320;
    const out: typeof bands = [];
    try {
      for (let y = 0; y < h; y += ROWS * rh) {
        const bh = Math.min(ROWS * rh, h - y);
        out.push({ img: await createImageBitmap(sheet, 0, y, w, bh), rows: Math.round(bh / rh) });
      }
      bands = out;
    } catch { /* old browser: draw from the sheet itself as before */ }
  };
  sheet.onload = () => { void cut(); };

  let mode: HeadMode = 'paused', level = 0, an: AnalyserNode | null = null, buf = new Uint8Array(0);
  let p = 90, acc = 0, last = 0, raf = 0, on = false, openS = 0, prev = -1, mix = 1, calm = 0;

  const pick = (target: number) => {
    const L = lip!; const n = L.n;
    // candidates: the clip going on (no head jump) and the frames with the closest head pose
    // 08.12 v6: the clip itself is the default (smooth head); a jump to a near pose must win clearly
    const cand: [number, number][] = [[(p + 1) % n, 0], [(p + 2) % n, 0.03], [p, 0.05]];
    // v7: after a jump the head must play on for a few frames before the next one (no shaking from jump to jump)
    if (calm <= 0) L.near[p].slice(0, 8).forEach((j, k) => cand.push([j, 0.16 + L.dist[p][k] * 4]));
    let best = cand[0][0], bs = 1e9;
    for (const [j, cost] of cand) { const s = Math.abs(L.open[j] - target) * 1.3 + cost; if (s < bs) { bs = s; best = j; } }
    if (best !== (p + 1) % n && best !== (p + 2) % n && best !== p) calm = 3; else calm--;
    return best;
  };

  const tick = (now: number) => {
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.1, (now - (last || now)) / 1000); last = now;
    // the mouth target: the real spectrum of the voice that is playing (talk), closed otherwise
    let target = 0;
    if (mode === 'talk') {
      if (an) { if (buf.length !== an.frequencyBinCount) buf = new Uint8Array(an.frequencyBinCount); an.getByteFrequencyData(buf); target = visemeFrom(buf, an.context.sampleRate, an.fftSize).open; }
      else target = Math.min(1, level * 1.6);
    }
    // opens fast, closes a bit softer, like a real jaw; v7: the same speed on 60 Hz and 120 Hz screens
    openS += (target - openS) * (1 - Math.pow(target > openS ? 0.3 : 0.55, dt * 60));
    if (!lip || !sheet.complete || !sheet.naturalWidth) return;
    if (document.hidden) { last = 0; return; }
    if (!bands.length) void cut();
    acc += dt * (mode === 'talk' ? 20 : lip.fps); // a little faster while speaking: syllables are quick
    if (acc >= 1) {
      acc -= Math.floor(acc);
      const np = mode === 'talk' ? pick(openS) : pick(Math.min(0.12, openS));
      if (np !== p) { prev = p; p = np; mix = 0; }
    }
    if (mix >= 1 && prev === -2) return; // nothing changed since the last full draw
    // a real cross-fade (old frame under, new one fading in over ~55 ms) instead of a hard cut or ghost trails
    mix = Math.min(1, mix + dt / 0.055);
    const L = lip, s = L.size;
    const draw = (q: number) => {
      let r = Math.floor(q / L.cols); const x = (q % L.cols) * s;
      for (const b of bands) { if (r < b.rows) { cx.drawImage(b.img, x, r * s, s, s, 0, 0, cv.width, cv.height); return; } r -= b.rows; }
      cx.drawImage(sheet, x, Math.floor(q / L.cols) * s, s, s, 0, 0, cv.width, cv.height);
    };
    if (prev >= 0 && mix < 1) { cx.globalAlpha = 1; draw(prev); }
    cx.globalAlpha = prev >= 0 && mix < 1 ? mix : 1; draw(p);
    cx.globalAlpha = 1;
    if (mix >= 1) prev = -2;
  };

  return {
    setMode(m) { mode = m; },
    setLevel(x) { level = x; },
    setAnalyser(a) { an = a; },
    react() { /* the face stays the cartoon face */ },
    emote() { /* emotions show around him, never by redrawing his face */ },
    start() { if (on) return; on = true; raf = requestAnimationFrame(tick); },
    stop() { on = false; cancelAnimationFrame(raf); },
    destroy() { on = false; cancelAnimationFrame(raf); cv.remove(); bands.forEach((b) => (b.img as ImageBitmap).close?.()); bands = []; },
  };
}
