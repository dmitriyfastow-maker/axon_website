// AI video clips made right inside Vaxo (Dmitry 06.12.2026: «any task, videos too, working now»).
// Google Veo 3.1 Fast through the Gemini API (the same GEMINI_API_KEY as the live voice): a clip of up to 8 seconds with
// sound, vertical (9:16) or horizontal (16:9). It takes 1–3 minutes, so it runs in a Cloudflare Workflow: start → ask
// Google every 20 s → save the mp4 in KV → charge the exact price through the money gate → put the clip into the chat
// (or onto the gift page). The person's tab may be closed meanwhile; the clip appears when it is ready.
// Price (ai.google.dev pricing, read 13.10.2026; re-check in the HQ): Veo 3.1 Fast 720p with sound ≈ $0.10 a second,
// so an 8-second clip ≈ $0.80 — inside the 40% AI ceiling of every paid plan. Setting `veo_usd_per_sec` overrides it.
import type { DB } from './partner.js';

const API = 'https://generativelanguage.googleapis.com/v1beta';
/** Tried in order until Google knows one; the one that worked is remembered in the setting `veo_model`. */
export const VEO_MODELS = ['veo-3.1-fast-generate-preview', 'veo-3.1-fast-generate-001', 'veo-3.0-fast-generate-001', 'veo-3.1-generate-preview'];
export const VEO_USD_PER_SEC = 0.07;
/** 06.12: Google shut the Veo preview in the Gemini API on 22.10.2026 (aistudio.google.com/docs/video). The same key now
 *  films with Gemini Omni 1.2 Flash (Interactions API, native sound, 3–15 s, ≈ $0.07 a second at 720p). */
export const OMNI_MODEL = 'gemini-omni-1.2-flash';
export const POLL_S = 20;
export const POLL_MAX = 45; // 15 minutes

export type VideoRow = { id: string; client_id: number; chat_id: number | null; msg_id: number | null; task_id: number | null; kind: 'ws' | 'gift'; title: string; prompt: string; aspect: string; seconds: number; status: 'unpaid' | 'paid' | 'making' | 'ready' | 'failed'; op: string | null; model: string | null; err: string | null; usd: number; hold_id: number | null; hold_est: number; gift: string | null; image: string | null; inv?: string | null; lang?: string | null; price?: number | null };
export type VidKV = {
  put(key: string, value: ArrayBuffer, opts?: { metadata?: unknown }): Promise<void>;
  get(key: string, type: 'arrayBuffer'): Promise<ArrayBuffer | null>;
};

const hex = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');

let ready = false;
export async function ensureVideos(db: DB) {
  if (ready) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS videos (id TEXT PRIMARY KEY, client_id INTEGER NOT NULL DEFAULT 0, chat_id INTEGER, msg_id INTEGER, task_id INTEGER,
    kind TEXT NOT NULL DEFAULT 'ws', title TEXT NOT NULL DEFAULT '', prompt TEXT NOT NULL, aspect TEXT NOT NULL DEFAULT '9:16', seconds INTEGER NOT NULL DEFAULT 8,
    status TEXT NOT NULL DEFAULT 'making', op TEXT, model TEXT, err TEXT, usd REAL NOT NULL DEFAULT 0, hold_id INTEGER, hold_est REAL NOT NULL DEFAULT 0,
    gift TEXT, image TEXT, at TEXT NOT NULL DEFAULT (datetime('now')), upd TEXT NOT NULL DEFAULT (datetime('now')))`).run();
  await db.prepare('CREATE INDEX IF NOT EXISTS videos_client ON videos (client_id, at)').run();
  await db.prepare('ALTER TABLE ws_msgs ADD COLUMN video TEXT').run().catch(() => {});
  // 06.12 (Dmitry): a clip is its own product, paid apart from the plan: its invoice, language and price live on the row.
  for (const c of ['inv TEXT', 'lang TEXT', 'price REAL']) await db.prepare(`ALTER TABLE videos ADD COLUMN ${c}`).run().catch(() => {});
  ready = true;
}

export async function newVideo(db: DB, v: Partial<VideoRow> & { prompt: string }): Promise<string> {
  await ensureVideos(db);
  const id = hex(12);
  await db.prepare(`INSERT INTO videos (id, client_id, chat_id, msg_id, task_id, kind, title, prompt, aspect, seconds, hold_id, hold_est, gift, image, inv, lang, price, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, v.client_id ?? 0, v.chat_id ?? null, v.msg_id ?? null, v.task_id ?? null, v.kind ?? 'ws', (v.title || '').slice(0, 120), v.prompt.slice(0, 2000), v.aspect ?? '9:16', v.seconds ?? 8, v.hold_id ?? null, v.hold_est ?? 0, v.gift ?? null, v.image ?? null, v.inv ?? null, v.lang ?? null, v.price ?? null, v.status ?? 'making').run();
  return id;
}

export async function getVideo(db: DB, id: string): Promise<VideoRow | null> {
  if (!/^[a-f0-9]{24}$/.test(id)) return null;
  await ensureVideos(db);
  return db.prepare('SELECT * FROM videos WHERE id = ?').bind(id).first<VideoRow>();
}

/** What the screen shows for a clip (never the prompt internals or money). */
export const publicVideo = (v: VideoRow) => ({ id: v.id, status: v.status, title: v.title, aspect: v.aspect, seconds: v.seconds, url: v.status === 'ready' ? `/v/${v.id}.mp4` : null, price: v.price ?? null, pay: v.status === 'unpaid' && v.inv ? `/invoice/?t=${v.inv}` : null });

/** Google really films for our key: the hourly check found a Veo model, or a clip has already started once. Until then
 *  nobody is asked to pay for a clip (06.12: the key answered «model not found» — Veo needs a paid Google project). */
export async function videoReady(db: DB): Promise<boolean> {
  const rows = (await db.prepare(`SELECT key, value FROM settings WHERE key IN ('veo_model', 'veo_check', 'video_force')`).all<{ key: string; value: string }>().catch(() => null))?.results || [];
  const get = (k: string) => rows.find((r) => r.key === k)?.value;
  if (get('video_force') === '0') return false;
  if (get('veo_model') || get('video_force') === '1') return true;
  try { return ((JSON.parse(get('veo_check') || '{}').models as string[]) || []).length > 0; } catch { return false; }
}

export async function usdPerSec(db: DB): Promise<number> {
  const v = Number((await db.prepare(`SELECT value FROM settings WHERE key = 'veo_usd_per_sec'`).first<{ value: string }>().catch(() => null))?.value);
  return Number.isFinite(v) && v > 0 ? v : VEO_USD_PER_SEC;
}

/** Vertical unless the person asks for a wide one (YouTube, horizontal, 16:9). */
export function aspectOf(said: string): '9:16' | '16:9' {
  return /(горизонт|широк|16\s*[:x×]\s*9|youtube|ютуб|landscape|horizontal|wide)/i.test(said) ? '16:9' : '9:16';
}

/** A wish to GET a generated clip (not a script, a plan or editing their own footage). */
export const WANTS_VIDEO = /(сделай|создай|сгенерируй|сними|сделать|создать|нарисуй|оживи|анимируй|хочу|нужен|нужно|зроби|створи|згенеруй|зніми|оживи|make|create|generate|animate|film|i want|i need)[^.!?\n]{0,60}(ролик|видео|відео|видос|клип|кліп|мультик|анимаци|анімаці|рилс|reels?|shorts|video|clip|cartoon|animation)/i;
export const NOT_VIDEO = /(сценари|сценарі|script|бриф|brief|план |plan for|иде[ия]|ідеї|ideas|монтаж|змонтуй|смонтир|из моих|з моїх|моё видео|мое видео|моє відео|my footage|my video|edit (my|the|this)|субтитр|subtitles|транскрип|transcri|расшифр)/i;

const NO_KEY = 'no_key';
async function veo(key: string, path: string, init?: RequestInit) {
  const r = await fetch(`${API}/${path}`, { ...init, headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const j = (await r.json().catch(() => ({}))) as Record<string, any>;
  return { status: r.status, j };
}

/** Starts the clip at Google. Returns the long-running operation name, or a short error. */
export async function startVeo(db: DB, key: string | null, v: Pick<VideoRow, 'prompt' | 'aspect' | 'seconds' | 'image'>): Promise<{ op: string; model: string } | { error: string }> {
  if (!key) return { error: NO_KEY };
  const saved = (await db.prepare(`SELECT value FROM settings WHERE key = 'veo_model'`).first<{ value: string }>().catch(() => null))?.value;
  const models = [...new Set([saved, ...VEO_MODELS].filter((x): x is string => !!x))];
  const inst: Record<string, unknown> = { prompt: v.prompt };
  if (v.image) { const [mime, b64] = v.image.split(','); inst.image = { bytesBase64Encoded: b64, mimeType: mime || 'image/jpeg' }; }
  let last = 'model';
  for (const m of models) {
    const { status, j } = await veo(key, `models/${m}:predictLongRunning`, { method: 'POST', body: JSON.stringify({ instances: [inst], parameters: { aspectRatio: v.aspect, durationSeconds: v.seconds, resolution: '720p' } }) });
    if (status === 200 && j.name) {
      if (m !== saved) await db.prepare(`INSERT INTO settings (key, value) VALUES ('veo_model', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(m).run().catch(() => {});
      return { op: String(j.name), model: m };
    }
    last = `${status} ${String(j.error?.message || '').slice(0, 160)}`;
    // Only an unknown model is worth trying the next one; a bad prompt, the quota or the key fail the same everywhere.
    if (status !== 404 && !(status === 400 && /not (found|supported)|unsupported|duration|resolution/i.test(last))) break;
  }
  return { error: last };
}

/** Finds the video in an Interactions answer: inline base64 or a file uri, wherever Google nests it. */
export function omniVideo(j: unknown): { data?: string; uri?: string } | null {
  let found: { data?: string; uri?: string } | null = null;
  const walk = (o: unknown, d: number) => {
    if (found || !o || typeof o !== 'object' || d > 8) return;
    const r = o as Record<string, unknown>;
    const mt = String(r.mime_type || r.mimeType || '');
    if ((r.type === 'video' || mt.startsWith('video/')) && (typeof r.data === 'string' || typeof r.uri === 'string')) { found = { data: r.data as string | undefined, uri: r.uri as string | undefined }; return; }
    for (const v of Object.values(r)) walk(v, d + 1);
  };
  walk(j, 0);
  return found;
}

/** Films one clip with Gemini Omni and keeps the mp4 in KV. Throws on a passing trouble (the Workflow tries again);
 *  returns an error word when trying again cannot help (a blocked scene, no key, no money on the Google account). */
export async function filmOmni(kv: VidKV, key: string | null, id: string, v: Pick<VideoRow, 'prompt' | 'aspect' | 'seconds' | 'image'>): Promise<{ ok: true; bytes: number } | { ok: false; err: string }> {
  if (!key) return { ok: false, err: NO_KEY };
  const input: unknown = v.image
    ? [{ type: 'image', mime_type: v.image.split(',')[0] || 'image/jpeg', data: v.image.split(',')[1] || '' }, { type: 'text', text: v.prompt }]
    : v.prompt;
  const r = await fetch(`${API}/interactions`, { method: 'POST', headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: OMNI_MODEL, input, response_format: { type: 'video', aspect_ratio: v.aspect, resolution: '720p', duration: `${Math.min(15, Math.max(3, v.seconds))}s` } }) });
  const j = (await r.json().catch(() => ({}))) as Record<string, any>;
  const msg = `${r.status} ${String(j.error?.message || '').slice(0, 160)}`;
  if (r.status === 429 || r.status >= 500) throw new Error(msg);
  if (r.status === 402) return { ok: false, err: 'no_money ' + msg };
  if (r.status !== 200) return { ok: false, err: /safety|block|policy|prohibit/i.test(msg) ? 'filtered' : msg };
  const out = omniVideo(j);
  if (!out) return { ok: false, err: /safety|block|filter/i.test(JSON.stringify(j).slice(0, 4000)) ? 'filtered' : 'empty' };
  let buf: ArrayBuffer;
  if (out.data) { const bin = atob(out.data); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); buf = u.buffer; }
  else {
    const d = await fetch(out.uri!.includes('://') ? out.uri! : `${API}/${out.uri}`, { headers: { 'x-goog-api-key': key }, redirect: 'follow' });
    if (!d.ok) throw new Error('download ' + d.status);
    buf = await d.arrayBuffer();
  }
  if (buf.byteLength < 1000) throw new Error('tiny');
  await kv.put('vid/' + id, buf, { metadata: { type: 'video/mp4' } });
  return { ok: true, bytes: buf.byteLength };
}

/** Hourly, free: which Veo models this key may use (models.list). Saved as `veo_check` for the HQ and the next clip;
 *  the best fast one becomes `veo_model`, so the first real clip does not have to guess. */
export async function veoCheck(db: DB, key: string | null): Promise<string[]> {
  if (!key) { await db.prepare(`INSERT INTO settings (key, value) VALUES ('veo_check', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(JSON.stringify({ at: new Date().toISOString(), key: false })).run().catch(() => {}); return []; }
  const { status, j } = await veo(key, 'models?pageSize=1000');
  const names: string[] = (j.models || []).map((m: { name: string; supportedGenerationMethods?: string[] }) => String(m.name).replace(/^models\//, '')).filter((n: string) => /^(veo|gemini-omni)/.test(n));
  await db.prepare(`INSERT INTO settings (key, value) VALUES ('veo_check', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(JSON.stringify({ at: new Date().toISOString(), status, models: names, err: status === 200 ? null : String(j.error?.message || '').slice(0, 200) })).run().catch(() => {});
  const best = names.includes(OMNI_MODEL) ? OMNI_MODEL : null;
  if (best) await db.prepare(`INSERT INTO settings (key, value) VALUES ('veo_model', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(best).run().catch(() => {});
  return names;
}

/** One look at the operation. */
export async function pollVeo(key: string, op: string): Promise<{ done: false } | { done: true; uri?: string; error?: string }> {
  const { status, j } = await veo(key, op);
  if (status !== 200) return status >= 500 ? { done: false } : { done: true, error: `${status} ${String(j.error?.message || '').slice(0, 160)}` };
  if (!j.done) return { done: false };
  if (j.error) return { done: true, error: String(j.error.message || 'error').slice(0, 200) };
  const r = j.response?.generateVideoResponse || j.response || {};
  const uri = r.generatedSamples?.[0]?.video?.uri || r.generatedVideos?.[0]?.video?.uri;
  if (uri) return { done: true, uri };
  return { done: true, error: r.raiMediaFilteredCount ? 'filtered' : 'empty' };
}

/** Downloads the finished mp4 from Google and keeps it in KV for two years. */
export async function keepVideo(kv: VidKV, key: string, id: string, uri: string): Promise<number> {
  const r = await fetch(uri, { headers: { 'x-goog-api-key': key }, redirect: 'follow' });
  if (!r.ok) throw new Error('download ' + r.status);
  const buf = await r.arrayBuffer();
  if (buf.byteLength < 1000) throw new Error('tiny');
  await kv.put('vid/' + id, buf, { metadata: { type: 'video/mp4' } });
  return buf.byteLength;
}

/** GET /v/<id>.mp4 — with Range, because Safari on iPhone plays nothing without 206 answers. */
export async function serveVideo(kv: VidKV | undefined, db: DB, id: string, request: Request): Promise<Response> {
  const v = kv ? await getVideo(db, id) : null;
  if (!v || v.status !== 'ready') return new Response('Not found', { status: 404 });
  const buf = await kv!.get('vid/' + id, 'arrayBuffer');
  if (!buf) return new Response('Not found', { status: 404 });
  const size = buf.byteLength;
  const base: Record<string, string> = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=31536000, immutable', 'X-AI-Generated': 'true', 'X-Robots-Tag': 'noindex' };
  if (new URL(request.url).searchParams.has('dl')) base['Content-Disposition'] = `attachment; filename="vaxo-${id.slice(0, 8)}.mp4"`;
  const m = (request.headers.get('Range') || '').match(/^bytes=(\d*)-(\d*)$/);
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    let end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start >= size || start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    return new Response(buf.slice(start, end + 1), { status: 206, headers: { ...base, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) } });
  }
  return new Response(buf, { headers: { ...base, 'Content-Length': String(size) } });
}

/** Human words for a failed clip, by language. */
export function failText(err: string, lang: string): string {
  const i = lang === 'ru' ? 0 : lang === 'ua' ? 1 : 2;
  if (err === 'filtered') return ['Google не стал снимать этот ролик: в описании нашлось то, что нельзя показывать (реальные люди, бренды, насилие и т.п.). Опишите сцену иначе — например, с вымышленными героями.', 'Google не став знімати цей ролик: в описі знайшлося те, що не можна показувати (реальні люди, бренди, насильство тощо). Опишіть сцену інакше — наприклад, з вигаданими героями.', 'Google would not make this clip: the description has something it cannot show (real people, brands, violence and so on). Describe the scene differently, for example with made-up characters.'][i];
  if (err === NO_KEY) return ['Создание роликов сейчас не подключено. Мы уже знаем и чиним; деньги не списаны.', 'Створення роликів зараз не підключено. Ми вже знаємо й лагодимо; гроші не списано.', 'Video making is not connected right now. We know and are fixing it; nothing was charged.'][i];
  return ['Ролик не получился с первого раза. Деньги не списаны — напишите ещё раз «Сделай ролик: …», можно описать сцену чуть проще.', 'Ролик не вийшов з першого разу. Гроші не списано — напишіть ще раз «Зроби ролик: …», можна описати сцену трохи простіше.', 'The clip did not come out this time. Nothing was charged: write «Make a video: …» again, maybe with a simpler scene.'][i];
}

