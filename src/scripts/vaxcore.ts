// The VAXO Core (08.12, Dmitry: «ядро ты почему-то поменял на другое, хотя предыдущее было лучше»).
// The same living core as in the voice mode (voicemode.ts): five soft layers that breathe while listening, gather while
// thinking and swell with the voice, orbiting sparks and three arcs. Here it is a module, so Live uses exactly that core.
import type { HeadMode, VaxHead } from './vaxhead';

const LAY = [[242, 169, 59], [87, 211, 230], [255, 206, 130], [235, 130, 40], [120, 232, 244]];

export function createVaxCore(cv: HTMLCanvasElement, light = () => false): VaxHead {
  cv.width = cv.height = 640;
  const cx = cv.getContext('2d')!;
  const N = 240, pts = Array.from({ length: N }, (_, i) => ({ a: (i / N) * Math.PI * 2, r: 0.6 + Math.random() * 0.24, s: 0.3 + Math.random() * 0.7, k: Math.random() }));
  let mode: HeadMode = 'paused', level = 0, amp = 0, raf = 0, on = false; const t0 = performance.now();
  const draw = (now: number) => {
    if (!on) return;
    raf = requestAnimationFrame(draw);
    const tt = (now - t0) / 1000, W = cv.width, C = W / 2, li = light();
    const target = mode === 'talk' ? 0.35 + level * 0.9 : mode === 'hear' ? 0.25 + level * 0.8 : mode === 'think' ? 0.3 : mode === 'paused' ? 0.04 : 0.12 + 0.07 * Math.sin(tt * 1.6);
    amp += (target - amp) * 0.18;
    cx.clearRect(0, 0, W, W);
    cx.globalCompositeOperation = li ? 'source-over' : 'lighter';
    const g = cx.createRadialGradient(C, C, 0, C, C, C * 0.8);
    g.addColorStop(0, `rgba(242,169,59,${(li ? 0.18 : 0.28) * (0.7 + amp)})`); g.addColorStop(0.5, `rgba(87,211,230,${li ? 0.06 : 0.08})`); g.addColorStop(1, 'rgba(0,0,0,0)');
    cx.fillStyle = g; cx.fillRect(0, 0, W, W);
    const sp = mode === 'think' ? 2.4 : 1;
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
      lg.addColorStop(0, li ? 'rgba(255,190,90,.55)' : 'rgba(255,236,200,.35)'); lg.addColorStop(0.45, `rgba(${r},${gg},${bb},${li ? 0.32 : 0.26})`); lg.addColorStop(1, `rgba(${r},${gg},${bb},0)`);
      cx.fillStyle = lg; cx.fill();
      cx.strokeStyle = `rgba(${r},${gg},${bb},${(li ? 0.55 : 0.45) * (0.5 + amp)})`; cx.lineWidth = 1.6; cx.stroke();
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
  };
  return {
    setMode(m) { mode = m; }, setLevel(x) { level = x; }, setAnalyser() { /* follows the level */ },
    react() { /* */ }, emote() { /* */ },
    start() { if (on) return; on = true; raf = requestAnimationFrame(draw); },
    stop() { on = false; cancelAnimationFrame(raf); },
    destroy() { on = false; cancelAnimationFrame(raf); },
  };
}
