// Live voices for «Привет, VAXO» (Decision 69, 20.11): text → natural speech with Google Gemini TTS.
// The key is pasted once in the HQ (settings gemini_key, sealed with ADMIN_TOKEN). Without a key the endpoint answers
// 501 and the browser falls back to its own voice. Only signed-in people; short pieces (the client sends sentence by sentence).
import type { DB } from './partner.js';
import { open as openSealed } from './sitepay.js';

export const VOICES: Record<string, string> = { warm: 'Sulafat', calm: 'Charon', bright: 'Puck', soft: 'Achernar', bold: 'Fenrir' };
const MODELS = ['gemini-2.5-flash-preview-tts', 'gemini-2.5-flash-tts'];
let cached: { key: string; at: number } | null = null;

export async function geminiKey(db: DB, adminToken?: string, envKey?: string): Promise<string | null> {
  if (envKey) return envKey;
  if (cached && Date.now() - cached.at < 300_000) return cached.key || null;
  const v = (await db.prepare("SELECT value FROM settings WHERE key = 'gemini_key'").first<{ value: string }>().catch(() => null))?.value;
  const key = v && adminToken ? await openSealed(adminToken, v).catch(() => '') : '';
  cached = { key: key || '', at: Date.now() };
  return key || null;
}
export function forgetGeminiKey() { cached = null; }
/** Gemini 2.5 Flash TTS (ai.google.dev pricing, checked 30.11.2026): $0.50 per 1M text tokens in, $10 per 1M audio tokens
 *  out, 25 audio tokens per second. 16-bit mono PCM at 24 kHz = 48,000 bytes per second. Text: ≥ 1 token per 2 chars. */
export const ttsUsd = (chars: number, pcmBytes: number, rate = 24000) => (Math.ceil(chars / 2) * 0.5 + (pcmBytes / (rate * 2)) * 25 * 10) / 1e6;

/** 16-bit mono PCM → a WAV file the browser can play. */
function wav(pcm: Uint8Array, rate = 24000): Uint8Array {
  const h = new DataView(new ArrayBuffer(44));
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) h.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); h.setUint32(4, 36 + pcm.length, true); w(8, 'WAVE'); w(12, 'fmt '); h.setUint32(16, 16, true); h.setUint16(20, 1, true);
  h.setUint16(22, 1, true); h.setUint32(24, rate, true); h.setUint32(28, rate * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true);
  w(36, 'data'); h.setUint32(40, pcm.length, true);
  const out = new Uint8Array(44 + pcm.length); out.set(new Uint8Array(h.buffer), 0); out.set(pcm, 44); return out;
}

export type Spoken = { wav: Uint8Array; inTok: number | null; outTok: number | null; model: string };
export async function speakText(key: string, text: string, voice: string, style: string): Promise<Spoken | null> {
  const prompt = `${style}: ${text}`;
  for (const model of MODELS) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } } }),
    }).catch(() => null);
    if (!r) continue;
    if (r.status === 404) continue;
    if (!r.ok) return null;
    const d = (await r.json().catch(() => null)) as { usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number }; candidates?: { content?: { parts?: { inlineData?: { data?: string; mimeType?: string } }[] } }[] } | null;
    const part = d?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
    if (!part?.data) return null;
    const rate = Number(/rate=(\d+)/.exec(part.mimeType || '')?.[1]) || 24000;
    const bin = Uint8Array.from(atob(part.data), (c) => c.charCodeAt(0));
    const u = d?.usageMetadata;
    return { wav: wav(bin, rate), inTok: typeof u?.promptTokenCount === 'number' ? u.promptTokenCount : null, outTok: typeof u?.candidatesTokenCount === 'number' ? u.candidatesTokenCount : null, model };
  }
  return null;
}

export async function handleTts(db: DB, request: Request, adminToken: string | undefined, signedIn: boolean, envKey?: string): Promise<Response> {
  if (request.method !== 'POST') return new Response(null, { status: 405 });
  // 20.11: guests on the home page get a few live phrases a day (the «wow» before sign-up); after that the browser speaks.
  if (!signedIn) {
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    const h = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('vaxo-tts:' + ip)))).slice(0, 8).map((x) => x.toString(16).padStart(2, '0')).join('');
    const k = `tts_g_${new Date().toISOString().slice(0, 10)}_${h}`;
    const n = Number((await db.prepare('SELECT value FROM settings WHERE key = ?').bind(k).first<{ value: string }>().catch(() => null))?.value || 0);
    if (n >= 12) return new Response(null, { status: 429 });
    await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(k, String(n + 1)).run().catch(() => {});
  }
  const key = await geminiKey(db, adminToken, envKey);
  if (!key) return new Response(null, { status: 501 });
  // Owner rule 01.12.2026: client texts never go to the Gemini FREE tier (Google may use free-tier data). Until the daily
  // reading shows a paid tier (ai_balance.mode = prepaid/postpaid), the browser speaks (501 = the client's own fallback).
  const gm = (await db.prepare(`SELECT mode FROM ai_balance WHERE provider = 'gemini'`).first<{ mode: string | null }>().catch(() => null))?.mode;
  if (gm !== 'prepaid' && gm !== 'postpaid') return new Response(null, { status: 501 });
  const b = (await request.json().catch(() => ({}))) as { text?: string; voice?: string; lang?: string };
  const text = String(b.text || '').replace(/\s+/g, ' ').trim().slice(0, 700);
  if (!text) return new Response(null, { status: 400 });
  const voice = VOICES[String(b.voice || 'warm')] || VOICES.warm;
  const tl = /[іїєґ]/i.test(text) ? 'ua' : /[а-яё]/i.test(text) ? 'ru' : 'en';
  const style = ({ ru: 'Скажи тепло, живо и по-дружески, как настоящий человек', ua: 'Скажи тепло, жваво й по-дружньому, як справжня людина', en: 'Say it warmly and naturally, like a real person' } as Record<string, string>)[tl] || 'Say it warmly and naturally';
  const sp = await speakText(key, text, voice, style);
  if (!sp) {
    await import('./monitor.js').then((m) => m.raise(db, 'gemini_tts_down', 'warn', 'Gemini voice did not answer — the browser voice is used instead', 'Checked again on every phrase; key in HQ settings', 'gemini')).catch(() => {});
    return new Response(null, { status: 502 });
  }
  await import('./monitor.js').then((m) => m.resolve(db, 'gemini_tts_down')).catch(() => {});
  const audio = sp.wav;
  // Every phrase goes to the ledger at the cost the RESPONSE reports (usageMetadata tokens); without it, from the audio
  // length. On the free tier (no billing account, ai_balance.mode) the real charge is $0 and the list price is kept in
  // the op name, so a free phrase is never counted as money spent.
  const list = sp.inTok !== null && sp.outTok !== null ? (sp.inTok * 0.5 + sp.outTok * 10) / 1e6 : ttsUsd(text.length, audio.length - 44);
  const free = (await db.prepare(`SELECT mode FROM ai_balance WHERE provider = 'gemini'`).first<{ mode: string | null }>().catch(() => null))?.mode === 'free_tier';
  await import('./gate.js').then((g) => g.record(db, { provider: 'gemini', op: free ? `tts free list $${list.toFixed(6)}` : 'tts', usd: free ? 0 : list, payer: 'platform' })).catch(() => {});
  return new Response(audio, { headers: { 'Content-Type': 'audio/wav', 'Cache-Control': 'private, max-age=600' } });
}
