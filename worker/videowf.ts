// The background run of one AI clip (worker/video.ts). Kept apart so tests can import video.ts without the Workflows runtime.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import type { DB } from './partner.js';
import { getVideo, keepVideo, pollVeo, startVeo, POLL_MAX, POLL_S, type VidKV } from './video.js';

export type VidParams = { id: string; lang: string };
type VidEnv = { LEADS: DB; FILES?: VidKV; GEMINI_API_KEY?: string; ADMIN_TOKEN?: string; [k: string]: unknown };

/** The background run of one clip. Every step is idempotent: a retry never starts a second paid clip. */
export class VaxVideo extends WorkflowEntrypoint<VidEnv, VidParams> {
  async run(event: WorkflowEvent<VidParams>, step: WorkflowStep) {
    const { id, lang } = event.payload;
    const db = this.env.LEADS;
    const key = async () => { const { geminiKey } = await import('./tts.js'); return geminiKey(db, this.env.ADMIN_TOKEN, this.env.GEMINI_API_KEY); };
    const started = await step.do('start', { retries: { limit: 2, delay: '10 seconds', backoff: 'constant' }, timeout: '2 minutes' }, async () => {
      const v = await getVideo(db, id);
      if (!v || v.status !== 'making') return { op: '', err: 'gone' };
      if (v.op) return { op: v.op, err: '' };
      const r = await startVeo(db, await key(), v);
      if ('error' in r) return { op: '', err: r.error };
      await db.prepare(`UPDATE videos SET op = ?, model = ?, upd = datetime('now') WHERE id = ?`).bind(r.op, r.model, id).run();
      return { op: r.op, err: '' };
    });
    let uri = '', err = started.err;
    if (started.op) {
      for (let i = 0; i < POLL_MAX && !uri && !err; i++) {
        await step.sleep(`wait-${i}`, `${POLL_S} seconds`);
        const p = await step.do(`poll-${i}`, { retries: { limit: 2, delay: '5 seconds', backoff: 'constant' }, timeout: '1 minute' }, async () => pollVeo((await key()) || '', started.op));
        if (p.done) { if (p.uri) uri = p.uri; else err = p.error || 'empty'; }
      }
      if (!uri && !err) err = 'timeout';
    }
    if (uri) {
      await step.do('keep', { retries: { limit: 2, delay: '10 seconds', backoff: 'constant' }, timeout: '3 minutes' }, async () => {
        if (!this.env.FILES) throw new Error('no KV');
        await keepVideo(this.env.FILES, (await key()) || '', id, uri);
        return true;
      }).catch((e) => { err = 'keep ' + String(e).slice(0, 80); });
    }
    await step.do('finish', async () => {
      const { finishVideo } = await import('./videoflow.js');
      await finishVideo(this.env as never, id, err ? { ok: false, err: err.slice(0, 200) } : { ok: true }, lang);
      return true;
    });
  }
}
