// Spoken answers that start fast (03.12): phrases go to /api/tts the moment they are ready; the streamed PCM of each
// phrase is played through Web Audio as it arrives, back to back, and an analyser feeds the head's mouth.
// A phrase the live voice refuses → the caller's fallback (the browser's own voice).

export interface Speaker {
  analyser: AnalyserNode;
  /** queue a phrase; it is fetched at once and played after the earlier ones */
  push(text: string): void;
  /** resolves when everything queued has been played (false if the live voice failed somewhere) */
  done(): Promise<boolean>;
  cancel(): void;
  onStart?: () => void;
  onPhrase?: (text: string) => void;
}

export function makeCtx(): AudioContext | null {
  try { return new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)(); } catch { return null; }
}

/** Splits a growing text into finished phrases: the first one short (a comma is enough), the rest by sentence.
 *  04.12: a short opening sentence («Конечно!», «Привет!») goes alone — the server keeps such phrases as ready audio,
 *  so the first sound comes at once; the phrase after it may again start at its first pause. */
export const OPENER_MAX = 32;
export function takePhrases(text: string, from: number, first: boolean, final: boolean): { phrases: string[]; next: number } {
  const out: string[] = []; let i = from;
  for (;;) {
    const rest = text.slice(i);
    if (!rest.trim()) break;
    let m = rest.match(/^[\s\S]*?[.!?…]+(?=\s|$)["»)]*\s*/);
    const lead = first && out.every((p) => p.length <= OPENER_MAX);
    if (lead && !m) m = rest.match(/^[\s\S]{24,}?[,;:—–](?=\s)\s*/); // a long first sentence starts at its first pause
    if (m && m[0].trim().length < 3 && !final) break;
    if (m) {
      // tiny pieces («Да.») join the next one so the voice does not stutter
      let piece = m[0];
      const opener = lead && !out.length && /[.!?…]["»)]*\s*$/.test(piece) && piece.trim().length >= 2;
      if (piece.trim().length < 14 && !final && !opener) { const n = rest.slice(piece.length).match(/^[\s\S]*?[.!?…]+(?=\s|$)\s*/); if (!n) break; piece += n[0]; }
      out.push(piece.trim()); i += piece.length; continue;
    }
    if (final) { out.push(rest.trim()); i = text.length; }
    break;
  }
  return { phrases: out.filter(Boolean), next: i };
}

/** 04.12 speed: the instant reaction («Так…», «Секунду…») heard the moment a person stops talking, while the answer is
 *  being made. The same short phrases are kept as ready audio on the server (worker/tts.ts OPENERS), and the page loads
 *  them once when the voice mode opens, so they play with no wait at all. */
export const FILLERS: Record<string, string[]> = {
  ru: ['Так…', 'Секунду…', 'Ага, так…', 'Сейчас…'],
  ua: ['Так…', 'Секунду…', 'Зараз…', 'Ага…'],
  en: ['So…', 'One sec…', 'Okay, so…', 'Hmm, right…'],
};
/** Ready audio of a short phrase as samples (the server's cached L16, else any audio file). */
export async function loadPcm(ctx: AudioContext, text: string, voice: string, lang: string): Promise<{ f: Float32Array; rate: number } | null> {
  const r = await fetch('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, voice, lang, stream: true }) }).catch(() => null);
  if (!r?.ok) return null;
  const type = r.headers.get('Content-Type') || '', ab = await r.arrayBuffer().catch(() => null);
  if (!ab || ab.byteLength < 2000) return null;
  if (/l16|pcm/i.test(type)) {
    const n = ab.byteLength >> 1, dv = new DataView(ab), f = new Float32Array(n);
    for (let i = 0; i < n; i++) f[i] = dv.getInt16(i * 2, true) / 32768;
    // trim the silence Google puts around a phrase, so the reaction is heard at once
    let a = 0, z = n; while (a < n && Math.abs(f[a]) < 0.01) a++; while (z > a && Math.abs(f[z - 1]) < 0.01) z--;
    return { f: f.slice(Math.max(0, a - 240), Math.min(n, z + 2400)), rate: Number(/rate=(\d+)/.exec(type)?.[1]) || 24000 };
  }
  try { const b = await ctx.decodeAudioData(ab); return { f: b.getChannelData(0), rate: b.sampleRate }; } catch { return null; }
}

/** `startAt` (AudioContext time): the answer waits for a reaction that is still being heard. */
export function createSpeaker(ctx: AudioContext, voice: string, lang: string, startAt = 0): Speaker {
  const analyser = ctx.createAnalyser(); analyser.fftSize = 1024; analyser.connect(ctx.destination);
  let at = startAt, ok = true, cancelled = false, started = false;
  const sources: AudioBufferSourceNode[] = [];
  const readers: ReadableStreamDefaultReader<Uint8Array>[] = [];
  let chain: Promise<void> = Promise.resolve();
  const sp: Speaker = {
    analyser,
    push(text) {
      const req = fetch('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, voice, lang, stream: true }) }).catch(() => null);
      chain = chain.then(async () => {
        if (cancelled || !ok) return;
        const r = await req;
        if (!r || !r.ok) { ok = false; return; }
        sp.onPhrase?.(text);
        await play(r);
      });
    },
    async done() { await chain; while (!cancelled && ctx.currentTime < at - 0.02) await new Promise((r) => setTimeout(r, 60)); return ok && !cancelled; },
    cancel() { cancelled = true; for (const s of sources) { try { s.stop(); } catch { /* */ } } for (const r of readers) r.cancel().catch(() => {}); at = 0; },
  };
  const schedule = (f: Float32Array, rate: number) => {
    if (cancelled || !f.length) return;
    const buf = ctx.createBuffer(1, f.length, rate); buf.copyToChannel(f as unknown as Float32Array<ArrayBuffer>, 0);
    const s = ctx.createBufferSource(); s.buffer = buf; s.connect(analyser);
    const start = Math.max(at, ctx.currentTime + 0.04); s.start(start); at = start + buf.duration;
    sources.push(s); s.onended = () => { const k = sources.indexOf(s); if (k >= 0) sources.splice(k, 1); };
    if (!started) { started = true; setTimeout(() => sp.onStart?.(), Math.max(0, (start - ctx.currentTime) * 1000)); }
  };
  async function play(r: Response) {
    const type = r.headers.get('Content-Type') || '';
    if (/l16|pcm/i.test(type) && r.body) {
      const rate = Number(/rate=(\d+)/.exec(type)?.[1]) || 24000;
      const rd = r.body.getReader(); readers.push(rd);
      let carry: Uint8Array | null = null, pend: Float32Array[] = [], pn = 0;
      const flush = () => { if (!pn) return; const f = new Float32Array(pn); let o = 0; for (const p of pend) { f.set(p, o); o += p.length; } pend = []; pn = 0; schedule(f, rate); };
      for (;;) {
        const { value, done } = await rd.read().catch(() => ({ value: undefined, done: true }));
        if (done || cancelled) break;
        let bytes = value!;
        if (carry) { const m = new Uint8Array(carry.length + bytes.length); m.set(carry); m.set(bytes, carry.length); bytes = m; carry = null; }
        const even = bytes.length & ~1; if (even < bytes.length) carry = bytes.slice(even);
        const dv = new DataView(bytes.buffer, bytes.byteOffset, even), f = new Float32Array(even / 2);
        for (let i = 0; i < f.length; i++) f[i] = dv.getInt16(i * 2, true) / 32768;
        pend.push(f); pn += f.length;
        // ~120 ms pieces (the first one sooner) keep the sound smooth without waiting long
        if (pn >= (started ? 2880 : 1440)) flush();
      }
      flush();
      return;
    }
    try { const ab = await r.arrayBuffer(); const b = await ctx.decodeAudioData(ab); schedule(b.getChannelData(0), b.sampleRate); } catch { ok = false; }
  }
  return sp;
}
