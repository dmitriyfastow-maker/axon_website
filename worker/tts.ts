// Live voices for «Привет, VAXO» (Decision 69, 20.11): text → natural speech with Google Gemini TTS.
// The key is pasted once in the HQ (settings gemini_key, sealed with ADMIN_TOKEN). Without a key the endpoint answers
// 501 and the browser falls back to its own voice. Only signed-in people; short pieces (the client sends sentence by sentence).
import type { DB } from './partner.js';
import { open as openSealed } from './sitepay.js';

// 03.12 (Dmitry: «the voice changes by itself: a robot, then a live one, but female»): ONE constant Vax voice by default —
// male, lively (Puck) — with one constant short style. The old prompt «Скажи тепло…» glued to every phrase made the
// voice drift (Google's speech docs: extra prompt text is the most common cause of drift). Other voices only by choice.
export const VOICES: Record<string, string> = { vax: 'Puck', friendly: 'Achird', lively: 'Sadachbia', calm: 'Charon', warm: 'Sulafat', soft: 'Achernar', bright: 'Puck', bold: 'Fenrir' };
export const DEFAULT_VOICE = 'vax';
const STYLE = 'friendly, lively and natural';
// Gemini 3.8 Flash-Lite TTS (03.12, aistudio.google.com/docs/pricing): $0.50 / 1M text in, $6 / 1M audio out (25 tokens
// a second) through 31.12.2026 — cheaper than 2.5 Flash TTS ($10) and it streams audio. 2.5 stays as the fallback.
const FAST = 'gemini-3.8-flash-lite-tts';
const MODELS = [FAST, 'gemini-2.5-flash-preview-tts', 'gemini-2.5-flash-tts'];
const OUT_PER_M: Record<string, number> = { [FAST]: 6, 'gemini-2.5-flash-preview-tts': 10, 'gemini-2.5-flash-tts': 10 };
let cached: { key: string; at: number } | null = null;

export async function geminiKey(db: DB, adminToken?: string, envKey?: string): Promise<string | null> {
  // 10.12: a key pasted in the HQ wins over the Cloudflare secret, so the owner can replace a key without a deploy
  // (the old one keeps working until the new one is checked and saved; then it can be revoked at Google).
  if (!(cached && Date.now() - cached.at < 300_000)) {
    const v = (await db.prepare("SELECT value FROM settings WHERE key = 'gemini_key'").first<{ value: string }>().catch(() => null))?.value;
    const key = v && adminToken ? await openSealed(adminToken, v).catch(() => '') : '';
    cached = { key: key || '', at: Date.now() };
  }
  return cached.key || envKey || null;
}
export function forgetGeminiKey() { cached = null; modeCache = null; }
/** Gemini 2.5 Flash TTS (ai.google.dev pricing, checked 30.11.2026): $0.50 per 1M text tokens in, $10 per 1M audio tokens
 *  out, 25 audio tokens per second. 16-bit mono PCM at 24 kHz = 48,000 bytes per second. Text: ≥ 1 token per 2 chars. */
export const ttsUsd = (chars: number, pcmBytes: number, rate = 24000, outPerM = 10) => (Math.ceil(chars / 2) * 0.5 + (pcmBytes / (rate * 2)) * 25 * outPerM) / 1e6;

/** 16-bit mono PCM → a WAV file the browser can play. */
export function wav(pcm: Uint8Array, rate = 24000): Uint8Array {
  const h = new DataView(new ArrayBuffer(44));
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) h.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); h.setUint32(4, 36 + pcm.length, true); w(8, 'WAVE'); w(12, 'fmt '); h.setUint32(16, 16, true); h.setUint16(20, 1, true);
  h.setUint16(22, 1, true); h.setUint32(24, rate, true); h.setUint32(28, rate * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true);
  w(36, 'data'); h.setUint32(40, pcm.length, true);
  const out = new Uint8Array(44 + pcm.length); out.set(new Uint8Array(h.buffer), 0); out.set(pcm, 44); return out;
}

export type Spoken = { wav: Uint8Array; inTok: number | null; outTok: number | null; model: string };
export async function speakText(key: string, text: string, voice: string): Promise<Spoken | null> {
  const prompt = text; // the transcript only: no style words glued in front (they made the voice drift)
  for (const model of MODELS) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } } }),
    }).catch(() => null);
    if (!r) continue;
    if (r.status === 404) continue;
    if (!r.ok) { lastErr = `${model} ${r.status} ${(await r.text().catch(() => '')).slice(0, 300)}`; continue; }
    const d = (await r.json().catch(() => null)) as { usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number }; candidates?: { content?: { parts?: { inlineData?: { data?: string; mimeType?: string } }[] } }[] } | null;
    const part = d?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
    if (!part?.data) continue;
    const rate = Number(/rate=(\d+)/.exec(part.mimeType || '')?.[1]) || 24000;
    const bin = Uint8Array.from(atob(part.data), (c) => c.charCodeAt(0));
    const u = d?.usageMetadata;
    return { wav: wav(bin, rate), inTok: typeof u?.promptTokenCount === 'number' ? u.promptTokenCount : null, outTok: typeof u?.candidatesTokenCount === 'number' ? u.candidatesTokenCount : null, model };
  }
  return null;
}

/** Streams one phrase as raw 16-bit 24 kHz mono PCM chunks (Interactions API, stream: true). Resolves once the first audio
 *  chunk is here; null if none came (the caller then makes the plain request). */
export async function streamText(key: string, text: string, voice: string, onEnd: (bytes: number) => void): Promise<ReadableStream<Uint8Array> | null> {
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ model: FAST, input: [{ type: 'user_input', content: [{ type: 'text', text, annotations: [{ type: 'speech_metadata', style: STYLE }] }] }], response_format: { type: 'audio', mime_type: 'audio/l16', sample_rate: 24000 }, generation_config: { speech_config: [{ voice }] }, stream: true }),
  }).catch(() => null);
  if (!r?.ok || !r.body) { if (r) lastErr = `stream ${r.status} ${(await r.text().catch(() => '')).slice(0, 400)}`; return null; }
  const reader = r.body.getReader(), dec = new TextDecoder();
  let buf = '', bytes = 0, ended = false;
  const end = () => { if (!ended) { ended = true; onEnd(bytes); } };
  // the audio chunks of the next SSE lines ([] when the lines had none), null at the end of the stream
  const pull = async (): Promise<Uint8Array[] | null> => {
    const { value, done } = await reader.read();
    if (done) return null;
    buf += dec.decode(value, { stream: true });
    const out: Uint8Array[] = [];
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      try {
        const ev = JSON.parse(line.slice(5)) as { delta?: { type?: string; data?: string } };
        const d = ev.delta;
        if (d?.data && (!d.type || d.type === 'audio')) { const b = Uint8Array.from(atob(d.data), (c) => c.charCodeAt(0)); bytes += b.length; out.push(b); }
      } catch { /* a keep-alive or a non-JSON line */ }
    }
    return out;
  };
  const first: Uint8Array[] = [];
  let head = '';
  for (let n = 0; n < 400 && !first.length; n++) { const c = await pull(); if (c === null) break; first.push(...c); if (!head) head = buf.slice(0, 300); }
  if (!first.length) { lastErr = 'stream: no audio · ' + (head || buf).slice(0, 300); reader.cancel().catch(() => {}); return null; }
  return new ReadableStream<Uint8Array>({
    start(ctl) { for (const c of first) ctl.enqueue(c); },
    // keep reading until there is audio to hand over: a pull that enqueues nothing is not called again
    async pull(ctl) { for (;;) { const c = await pull().catch(() => null); if (c === null) { ctl.close(); end(); return; } if (c.length) { for (const x of c) ctl.enqueue(x); return; } } },
    cancel() { reader.cancel().catch(() => {}); end(); },
  });
}
let lastErr = '';

type KV = { get(k: string, t: 'arrayBuffer'): Promise<ArrayBuffer | null>; put(k: string, v: ArrayBuffer | Uint8Array, o?: { expirationTtl?: number }): Promise<void> };
/** 04.12 speed: short phrases («Конечно!», «Привет!») are kept as ready audio — they start in ~0.1 s instead of ~1.6 s. */
export const CACHE_MAX = 48;
/** The usual openers (the voice prompt asks for one): made once per voice, then always ready. They do not count toward a
 *  guest's daily phrases — the list is fixed, so this cannot be used to speak anything else. */
export const OPENERS = ['Конечно!', 'Привет!', 'Да, могу.', 'Хороший вопрос.', 'Понял.', 'Отлично!', 'Да!', 'Хорошо.', 'Смотрите.', 'Сейчас.', 'Ага.', 'Конечно.', 'Да, конечно.', 'Отличный вопрос!', 'Привет-привет!', 'Звучит здорово!',
  'Звісно!', 'Привіт!', 'Так, можу.', 'Гарне питання.', 'Зрозумів.', 'Чудово!', 'Так!', 'Добре.', 'Дивіться.',
  'Sure!', 'Hi!', 'Hey there!', 'Yes, I can.', 'Good question.', 'Got it.', 'Great!', 'Of course!', 'Okay.', 'Sure thing!',
  // 04.12: the instant reaction the page plays the moment a person stops talking (voiceplay FILLERS)
  'Так…', 'Секунду…', 'Ага, так…', 'Сейчас…', 'Зараз…', 'Ага…', 'So…', 'One sec…', 'Okay, so…', 'Hmm, right…'];
const OPEN_SET = new Set(OPENERS.map((x) => x.toLowerCase()));
const cacheKey = async (voice: string, text: string) => 'tts1:' + voice + ':' + Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text.toLowerCase())))).slice(0, 12).map((x) => x.toString(16).padStart(2, '0')).join('');
let modeCache: { m: string; at: number } | null = null;
export async function handleTts(db: DB, request: Request, adminToken: string | undefined, signedIn: boolean, envKey?: string, kv?: KV, wait?: (p: Promise<unknown>) => void): Promise<Response> {
  if (request.method !== 'POST') return new Response(null, { status: 405 });
  const b = (await request.json().catch(() => ({}))) as { text?: string; voice?: string; lang?: string; stream?: boolean; probe?: boolean };
  const text = String(b.text || '').replace(/\s+/g, ' ').trim().slice(0, 700);
  if (!text) return new Response(null, { status: 400 });
  const voice = VOICES[String(b.voice || DEFAULT_VOICE)] || VOICES[DEFAULT_VOICE];
  const ck = kv && text.length <= CACHE_MAX ? await cacheKey(voice, text) : '';
  if (ck && b.stream) {
    const hit = await kv!.get(ck, 'arrayBuffer').catch(() => null);
    if (hit && hit.byteLength > 2000) return new Response(hit, { headers: { 'Content-Type': 'audio/l16; rate=24000; channels=1', 'Cache-Control': 'no-store', 'X-Tts': 'cache' } });
  }
  // 20.11: guests on the home page get a few live phrases a day (the «wow» before sign-up); after that the browser speaks.
  const quota = async () => {
    if (ck && OPEN_SET.has(text.toLowerCase())) return true;
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    const h = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('vaxo-tts:' + ip)))).slice(0, 8).map((x) => x.toString(16).padStart(2, '0')).join('');
    // 09.12 security audit (B3): signed-in accounts had no ceiling at all (a free account could loop paid Gemini voice).
    // Now 300 phrases a day per network for signed-in people (a long voice conversation is ~100 an hour), 12 for guests.
    const k = `tts_${signedIn ? 's' : 'g'}_${new Date().toISOString().slice(0, 10)}_${h}`;
    const n = Number((await db.prepare('SELECT value FROM settings WHERE key = ?').bind(k).first<{ value: string }>().catch(() => null))?.value || 0);
    if (n >= (signedIn ? 300 : 12)) return false;
    await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(k, String(n + 1)).run().catch(() => {});
    return true;
  };
  const mode = async () => {
    if (modeCache && Date.now() - modeCache.at < 60_000) return modeCache.m;
    const m = (await db.prepare(`SELECT mode FROM ai_balance WHERE provider = 'gemini'`).first<{ mode: string | null }>().catch(() => null))?.mode || '';
    if (m === "prepaid" || m === "postpaid") modeCache = { m, at: Date.now() }; return m; // only a paid tier is remembered: a free tier is checked every time
  };
  const [qok, key, gm] = await Promise.all([quota(), geminiKey(db, adminToken, envKey), mode()]);
  if (!qok) return new Response(null, { status: 429 });
  if (!key) return new Response(null, { status: 501 });
  // 10.12: platform day cap reached → no paid voice today; the browser voice takes over (same as no key)
  // (10.12 evening) one atomic hold for the dearest model and the longest audio this text can make; settled by the real cost
  const g = await import('./gate.js');
  const est = (text.length * 2 * 0.5 + Math.ceil(text.length / 10) * 25 * Math.max(...Object.values(OUT_PER_M))) / 1e6 * 2;
  let hold: import('./gate.js').Hold | null = await g.dayHold(db, 'gemini', 'tts hold', est).catch(() => null);
  if (!hold) return new Response(null, { status: 501 });
  const unhold = () => { const h = hold; hold = null; return h ? g.release(db, h, 'tts_not_run').catch(() => {}) : Promise.resolve(); };
  // Owner rule 01.12.2026: client texts never go to the Gemini FREE tier (Google may use free-tier data). Until the daily
  // reading shows a paid tier (ai_balance.mode = prepaid/postpaid), the browser speaks (501 = the client's own fallback).
  if (gm !== 'prepaid' && gm !== 'postpaid') { await unhold(); return new Response(null, { status: 501 }); }
  // Every phrase goes to the ledger at the cost the RESPONSE reports (usageMetadata tokens); without it, from the audio
  // length.
  const book = (model: string, chars: number, pcm: number, inTok?: number | null, outTok?: number | null) => {
    const per = OUT_PER_M[model] ?? 10;
    const list = inTok != null && outTok != null ? (inTok * 0.5 + outTok * per) / 1e6 : ttsUsd(chars, pcm, 24000, per);
    const h = hold; hold = null;
    return (h ? g.settle(db, h, list) : g.record(db, { provider: 'gemini', op: `tts ${model}`, usd: list, payer: 'platform' })).catch(() => {});
  };
  // 03.12: streamed — the first sound starts while the rest of the phrase is still being made.
  lastErr = '';
  if (b.stream) {
    const t0 = Date.now();
    const st = await streamText(key, text, voice, (bytes) => { void book(FAST, text.length, bytes); }).catch((e) => { lastErr = String(e).slice(0, 300); return null; });
    if (st && ck) {
      // a short phrase: its audio is kept for next time while it streams to the person
      const [a, c] = st.tee(); const parts: Uint8Array[] = [];
      wait?.((async () => { const r = c.getReader(); let n = 0; for (;;) { const { value, done } = await r.read(); if (done) break; parts.push(value); n += value.length; if (n > 400_000) return; } const all = new Uint8Array(n); let o = 0; for (const x of parts) { all.set(x, o); o += x.length; } if (n > 2000) await kv!.put(ck, all, { expirationTtl: 60 * 60 * 24 * 90 }); })().catch(() => {}));
      return new Response(a, { headers: { 'Content-Type': 'audio/l16; rate=24000; channels=1', 'Cache-Control': 'no-store', 'X-Tts': `${FAST} first ${Date.now() - t0}ms` } });
    }
    if (st) return new Response(st, { headers: { 'Content-Type': 'audio/l16; rate=24000; channels=1', 'Cache-Control': 'no-store', 'X-Tts': `${FAST} first ${Date.now() - t0}ms` } });
  }
  const streamErr = lastErr;
  const sp = await speakText(key, text, voice);
  if (!sp) {
    await import('./monitor.js').then((m) => m.raise(db, 'gemini_tts_down', 'warn', 'Gemini voice did not answer — the browser voice is used instead', 'Checked again on every phrase; key in HQ settings', 'gemini')).catch(() => {});
    // 09.12 security audit (X9): raw provider errors are no longer sent to anyone who asks («probe»); they stay in the logs.
    if (b.probe) console.error('[tts probe]', streamErr, '||', lastErr);
    await unhold();
    return new Response(null, { status: 502 });
  }
  await import('./monitor.js').then((m) => m.resolve(db, 'gemini_tts_down')).catch(() => {});
  await book(sp.model, text.length, sp.wav.length - 44, sp.inTok, sp.outTok);
  return new Response(sp.wav as unknown as BodyInit, { headers: { 'Content-Type': 'audio/wav', 'Cache-Control': 'private, max-age=600', 'X-Tts': sp.model } });
}
