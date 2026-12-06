import { afterEach, describe, expect, it, vi } from 'vitest';
import { WANTS_VIDEO, NOT_VIDEO, aspectOf, pollVeo, serveVideo, startVeo, failText } from '../../worker/video';
import { giftPrompt } from '../../worker/videoflow';

const wants = (s: string) => WANTS_VIDEO.test(s) && !NOT_VIDEO.test(s);

describe('AI clips: who asks for one', () => {
  it('a clip wish in three languages', () => {
    expect(wants('Сделай ролик: енот печёт круассаны в уютной пекарне')).toBe(true);
    expect(wants('Створи відео, де кіт грає на гітарі')).toBe(true);
    expect(wants('Make a video of a fox surfing at sunset')).toBe(true);
    expect(wants('Сгенерируй короткий мультик для рилс про кофе')).toBe(true);
  });
  it('a script, a plan or editing own footage is not a clip', () => {
    expect(wants('Напиши сценарий ролика для кофейни')).toBe(false);
    expect(wants('Сделай монтаж моего видео из отпуска')).toBe(false);
    expect(wants('Make a plan for a video campaign')).toBe(false);
    expect(wants('Сделай сайт для кофейни')).toBe(false);
  });
  it('vertical unless asked for a wide one', () => {
    expect(aspectOf('ролик для рилс')).toBe('9:16');
    expect(aspectOf('горизонтальное видео для YouTube')).toBe('16:9');
  });
});

describe('Veo answers', () => {
  afterEach(() => vi.unstubAllGlobals());
  const db = { prepare: () => { const st = { bind: () => st, first: async () => null, run: async () => ({}), all: async () => ({ results: [] }) }; return st; } } as never;
  it('a finished operation gives the video address', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ done: true, response: { generateVideoResponse: { generatedSamples: [{ video: { uri: 'https://g/x:download' } }] } } }))));
    expect(await pollVeo('k', 'models/m/operations/1')).toEqual({ done: true, uri: 'https://g/x:download' });
  });
  it('a filtered clip is said plainly, a running one waits', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ done: true, response: { generateVideoResponse: { raiMediaFilteredCount: 1 } } }))));
    expect(await pollVeo('k', 'op')).toEqual({ done: true, error: 'filtered' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ name: 'op' }))));
    expect(await pollVeo('k', 'op')).toEqual({ done: false });
  });
  it('an unknown model moves on to the next one; no key never calls Google', async () => {
    const f = vi.fn(async (url: string) => (String(url).includes('veo-3.1-fast-generate-preview') ? new Response('{"error":{"message":"not found"}}', { status: 404 }) : new Response(JSON.stringify({ name: 'models/x/operations/9' }))));
    vi.stubGlobal('fetch', f);
    const r = await startVeo(db, 'k', { prompt: 'a fox', aspect: '9:16', seconds: 8, image: null });
    expect(r).toEqual({ op: 'models/x/operations/9', model: 'veo-3.1-fast-generate-001' });
    expect(await startVeo(db, null, { prompt: 'a fox', aspect: '9:16', seconds: 8, image: null })).toEqual({ error: 'no_key' });
    expect(failText('no_key', 'ru')).toMatch(/не списаны/);
  });
});

describe('serving a clip', () => {
  const buf = new Uint8Array(5000).map((_, i) => i % 256).buffer;
  const kv = { put: async () => {}, get: async () => buf } as never;
  const db = { prepare: () => { const st = { bind: () => st, first: async () => ({ id: 'a'.repeat(24), status: 'ready' }), run: async () => ({}) }; return st; } } as never;
  it('answers a Range with 206, as Safari on iPhone needs', async () => {
    const r = await serveVideo(kv, db, 'a'.repeat(24), new Request('https://x/v/a.mp4', { headers: { Range: 'bytes=0-1' } }));
    expect(r.status).toBe(206);
    expect(r.headers.get('Content-Range')).toBe('bytes 0-1/5000');
    expect((await r.arrayBuffer()).byteLength).toBe(2);
    const full = await serveVideo(kv, db, 'a'.repeat(24), new Request('https://x/v/a.mp4'));
    expect(full.status).toBe(200);
    expect(full.headers.get('Accept-Ranges')).toBe('bytes');
  });
});

describe('gift card scene', () => {
  it('Vax says the wish by name in the buyer language, no captions', () => {
    const p = giftPrompt({ to: 'Аня', from: 'Дима', occasion: 'День рождения', wish: 'Аня, с днём рождения!', idea: '', email: 'a@b.c', lang: 'ru' });
    expect(p).toContain('raccoon');
    expect(p).toContain('in Russian');
    expect(p).toContain('Аня, с днём рождения!');
    expect(p).toContain('No text or captions');
  });
});

describe('AI clips: a separate product', () => {
  const dbWith = (rows: { key: string; value: string }[]) => ({ prepare: () => ({ bind: () => ({}), all: async () => ({ results: rows }) }) }) as never;
  it('nobody is asked to pay until Google really films for our key', async () => {
    const { videoReady } = await import('../../worker/video');
    expect(await videoReady(dbWith([]))).toBe(false);
    expect(await videoReady(dbWith([{ key: 'veo_check', value: JSON.stringify({ models: [] }) }]))).toBe(false);
    expect(await videoReady(dbWith([{ key: 'veo_check', value: JSON.stringify({ models: ['veo-3.1-fast-generate-preview'] }) }]))).toBe(true);
    expect(await videoReady(dbWith([{ key: 'veo_model', value: 'veo-3.1-fast-generate-preview' }, { key: 'video_force', value: '0' }]))).toBe(false);
  });
  it('an unpaid clip shows its price and pay link; a paid one does not', async () => {
    const { publicVideo } = await import('../../worker/video');
    const base = { id: 'a'.repeat(24), client_id: 1, chat_id: 1, msg_id: 1, task_id: null, kind: 'ws', title: 't', prompt: 'p', aspect: '9:16', seconds: 8, op: null, model: null, err: null, usd: 0, hold_id: null, hold_est: 0, gift: null, image: null, inv: 'f'.repeat(32), lang: 'ru', price: 2.99 } as const;
    expect(publicVideo({ ...base, status: 'unpaid' })).toMatchObject({ price: 2.99, pay: '/invoice/?t=' + 'f'.repeat(32) });
    expect(publicVideo({ ...base, status: 'making' }).pay).toBeNull();
  });
  it('clip and gift invoices never look like a subscription («Vaxo %»)', async () => {
    const { CLIP_DESC, GIFT_DESC } = await import('../../worker/videoflow');
    for (const d of [CLIP_DESC, GIFT_DESC]) expect(d.startsWith('Vaxo ')).toBe(false);
  });
});

describe('AI clips: Gemini Omni answer', () => {
  it('finds the clip wherever Google nests it', async () => {
    const { omniVideo } = await import('../../worker/video');
    expect(omniVideo({ steps: [{ type: 'model_output', content: [{ type: 'video', mime_type: 'video/mp4', data: 'AAAA' }] }] })).toEqual({ data: 'AAAA', uri: undefined });
    expect(omniVideo({ outputs: [{ type: 'video', uri: 'files/abc' }] })).toEqual({ data: undefined, uri: 'files/abc' });
    expect(omniVideo({ steps: [{ type: 'model_output', content: [{ type: 'text', text: 'no' }] }] })).toBeNull();
  });
});
