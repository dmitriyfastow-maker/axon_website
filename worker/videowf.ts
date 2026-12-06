// The background run of one AI clip (worker/video.ts). Kept apart so tests can import video.ts without the Workflows runtime.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import type { DB } from './partner.js';
import { filmOmni, getVideo, OMNI_MODEL, type VidKV } from './video.js';

export type VidParams = { id: string; lang: string };
type VidEnv = { LEADS: DB; FILES?: VidKV; GEMINI_API_KEY?: string; ADMIN_TOKEN?: string; [k: string]: unknown };

/** The background run of one clip. Every step is idempotent: a retry never starts a second paid clip. */
export class VaxVideo extends WorkflowEntrypoint<VidEnv, VidParams> {
  async run(event: WorkflowEvent<VidParams>, step: WorkflowStep) {
    const { id, lang } = event.payload;
    const db = this.env.LEADS;
    const key = async () => { const { geminiKey } = await import('./tts.js'); return geminiKey(db, this.env.ADMIN_TOKEN, this.env.GEMINI_API_KEY); };
    // Gemini Omni answers with the finished clip in one call (1–3 minutes). Passing troubles (busy, 5xx) are tried again
    // four times over ~4 minutes; the step keeps the mp4 itself, so a retry never films twice what was already kept.
    let err = '';
    const r = await step.do('film', { retries: { limit: 4, delay: '30 seconds', backoff: 'exponential' }, timeout: '6 minutes' }, async () => {
      const v = await getVideo(db, id);
      if (!v || v.status !== 'making') return { ok: false, err: 'gone' };
      if (!this.env.FILES) throw new Error('no KV');
      if (await this.env.FILES.get('vid/' + id, 'arrayBuffer')) return { ok: true, err: '' };
      const f = await filmOmni(this.env.FILES, await key(), id, v);
      await db.prepare(`UPDATE videos SET model = ?, upd = datetime('now') WHERE id = ?`).bind(OMNI_MODEL, id).run();
      return f.ok ? { ok: true, err: '' } : { ok: false, err: f.err };
    }).catch((e) => ({ ok: false, err: 'film ' + String(e).slice(0, 120) }));
    if (!r.ok) err = r.err || 'failed';
    await step.do('finish', async () => {
      const { finishVideo } = await import('./videoflow.js');
      await finishVideo(this.env as never, id, err ? { ok: false, err: err.slice(0, 200) } : { ok: true }, lang);
      return true;
    });
  }
}
