// One door for running long tasks (Dmitry 27.11: «архитектура не должна зависеть от одного механизма»). Today one executor
// is configured — Cloudflare Workflows, the main provider. Another one (a queue service, a job runner) plugs in here with
// the same start() shape, only when it is as good and approved; there is no switching between Cloudflare accounts.
// When the executor's quota is used up and no overage budget is left, the job waits in a queue (usage.ts) and the hourly
// job starts it again as soon as the quota allows.
import type { DB } from './partner.js';
import { addUsage, canUse, dropJob, queueJob, queuedJobs } from './usage.js';

export type Job = { task: number; client: number; url: string; ip: string; body: Record<string, unknown> };
type Wf = { create(o: { id?: string; params: unknown }): Promise<unknown> };
export type StartResult = 'started' | 'queued' | 'unavailable';
const STEPS_PER_RUN = 3; // work, check, finish

export interface Executor { name: string; start(db: DB, job: Job): Promise<StartResult> }

export function cloudflareWorkflow(wf: Wf | undefined): Executor {
  return {
    name: 'cloudflare-workflows',
    async start(db, job) {
      if (!wf) return 'unavailable';
      if (!(await canUse(db, 'wf_steps', STEPS_PER_RUN))) { await queueJob(db, job.task, job); return 'queued'; }
      const { bgKey } = await import('./bgtask.js');
      const token = await bgKey(db, job.client, job.task);
      await wf.create({ id: `task-${job.task}-${Date.now()}`, params: { token, url: job.url, ip: job.ip, task: job.task, client: job.client, body: job.body } });
      await addUsage(db, 'wf_steps', STEPS_PER_RUN);
      return 'started';
    },
  };
}

/** Hourly: queued jobs start again when there is quota (in order, a few at a time). */
export async function resumeQueued(db: DB, ex: Executor) {
  for (const q of await queuedJobs(db)) {
    const t = await db.prepare("SELECT status, note FROM tasks WHERE id = ?").bind(q.task).first<{ status: string; note: string | null }>().catch(() => null);
    if (!t || t.status !== 'running' || t.note === 'cancelled') { await dropJob(db, q.task); continue; }
    const r = await ex.start(db, q.job as Job);
    if (r === 'started') { await dropJob(db, q.task); await db.prepare("UPDATE tasks SET note = NULL, upd = datetime('now') WHERE id = ?").bind(q.task).run(); }
    else break; // still no quota: try next hour
  }
}
