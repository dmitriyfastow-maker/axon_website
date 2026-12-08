// «Живой Vax» v5 (08.12, Dmitry: «губы и мимика не сходятся с тем, как он говорит»).
// v4 (vaxvideo.ts) played the cartoon talk clip in a loop, so the mouth moved on its own rhythm, also in pauses.
// Now the same approved cartoon Vax is cut into frames (scripts/lipsheet.py: 145 frames at 15 fps in one sheet), each with
// how open his mouth is and which frames have the closest head pose. Many times a second we read the voice that is
// playing right now (its spectrum → visemeFrom) and show the frame whose mouth matches it, choosing only between the next
// frames of the clip and frames with nearly the same head pose — so the mouth follows the syllables and closes in pauses,
// while the head keeps moving smoothly like in the cartoon. Silence = a calm closed-mouth stretch of the clip.
import { visemeFrom, type HeadMode, type VaxHead } from './vaxhead';

interface Lip { n: number; cols: number; size: number; fps: number; open: number[]; near: number[][]; dist: number[][] }

export function createVaxLip(box: HTMLElement, base = '/mascot/live3/'): VaxHead {
  const cv = document.createElement('canvas'); cv.width = cv.height = 640;
  cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border-radius:50%;background:#e7b24c url(/mascot/live2/talk.jpg) center/cover';
  box.style.position = 'absolute'; box.style.inset = '0'; box.append(cv);
  const cx = cv.getContext('2d')!;
  const sheet = new Image(); sheet.decoding = 'async'; sheet.src = base + 'sheet.jpg';
  let lip: Lip | null = null;
  fetch(base + 'lip.json').then((r) => r.json()).then((j: Lip) => { lip = j; }).catch(() => {});

  let mode: HeadMode = 'paused', level = 0, an: AnalyserNode | null = null, buf = new Uint8Array(0);
  let p = 90, acc = 0, last = 0, raf = 0, on = false, openS = 0, drawn = -1;

  const pick = (target: number) => {
    const L = lip!; const n = L.n;
    // candidates: the clip going on (no head jump) and the frames with the closest head pose
    const cand: [number, number][] = [[(p + 1) % n, 0], [(p + 2) % n, 0.04], [p, 0.06]];
    L.near[p].forEach((j, k) => cand.push([j, 0.05 + L.dist[p][k] * 2.2]));
    let best = cand[0][0], bs = 1e9;
    for (const [j, cost] of cand) { const s = Math.abs(L.open[j] - target) * 1.3 + cost; if (s < bs) { bs = s; best = j; } }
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
    openS += (target - openS) * (target > openS ? 0.7 : 0.45); // opens fast, closes a bit softer, like a real jaw
    if (!lip || !sheet.complete || !sheet.naturalWidth) return;
    acc += dt * (mode === 'talk' ? 24 : lip.fps); // a little faster while speaking: syllables are quick
    if (acc < 1) return;
    acc = 0;
    p = mode === 'talk' ? pick(openS) : pick(Math.min(0.12, openS));
    if (p === drawn) return; drawn = p;
    const s = lip.size, sx = (p % lip.cols) * s, sy = Math.floor(p / lip.cols) * s;
    cx.globalAlpha = 0.82; // a soft blend between frames hides the small pose steps
    cx.drawImage(sheet, sx, sy, s, s, 0, 0, cv.width, cv.height);
    cx.globalAlpha = 1;
  };

  return {
    setMode(m) { mode = m; },
    setLevel(x) { level = x; },
    setAnalyser(a) { an = a; },
    react() { /* the face stays the cartoon face */ },
    emote() { /* emotions show around him, never by redrawing his face */ },
    start() { if (on) return; on = true; raf = requestAnimationFrame(tick); },
    stop() { on = false; cancelAnimationFrame(raf); },
    destroy() { on = false; cancelAnimationFrame(raf); cv.remove(); },
  };
}
