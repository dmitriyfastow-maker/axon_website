// VAX Core-4 (27.11): long tasks (games, apps, research) run in a Cloudflare Workflow, not inside the person's request.
// Closing the tab or losing the connection no longer kills the work: the Workflow runs the same ask() pipeline, saves the
// answer into the chat, closes the task card, and retries once if the run itself crashed.
//
// Security (Dmitry 27.11): the person's session never leaves their request. The run gets its own key that
//  • lives in its own table (not a session: it cannot open the workspace, the cabinet or anything else),
//  • is stored only as a SHA-256 hash (the raw key exists only in the Workflow's event),
//  • works only for this one task's background answer, and only for 30 minutes,
//  • is deleted when the run ends; expired keys are swept every hour.
// Retries are idempotent: a task that already has its answer saved is never run again.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import type { DB } from './partner.js';
import type { AiBinding } from './chat.js';

export type BgParams = { token: string; url: string; ip: string; body: Record<string, unknown>; task: number; client: number };
type BgEnv = { LEADS: DB; AI?: AiBinding; [k: string]: unknown };
export const BG_KEY_MIN = 30;

const hex = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => x.toString(16).padStart(2, '0')).join('');
const sha = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))), (x) => x.toString(16).padStart(2, '0')).join('');

async function ensure(db: DB) {
  await db.prepare('CREATE TABLE IF NOT EXISTS bg_keys (hash TEXT PRIMARY KEY, client_id INTEGER NOT NULL, task_id INTEGER NOT NULL, exp INTEGER NOT NULL)').run();
}

/** A one-off key for one background task (30 minutes, this task only). */
export async function bgKey(db: DB, clientId: number, taskId: number): Promise<string> {
  await ensure(db);
  const token = hex(32);
  await db.prepare('INSERT INTO bg_keys (hash, client_id, task_id, exp) VALUES (?, ?, ?, ?)').bind(await sha(token), clientId, taskId, Date.now() + BG_KEY_MIN * 60e3).run();
  return token;
}

/** The person a background request runs for — only with a live key, only for the task it was made for. */
export async function bgClient(db: DB, request: Request, taskId: number): Promise<{ id: number; email: string | null; name: string | null; profile: string | null; marketing: number; email_verified_at: string | null } | null> {
  const t = request.headers.get('X-VX-BG') || '';
  if (!/^[a-f0-9]{64}$/.test(t) || !taskId) return null;
  try {
    await ensure(db);
    const k = await db.prepare('SELECT client_id FROM bg_keys WHERE hash = ? AND task_id = ? AND exp > ?').bind(await sha(t), taskId, Date.now()).first<{ client_id: number }>();
    if (!k) return null;
    return await db.prepare('SELECT id, email, name, profile, marketing, email_verified_at FROM clients WHERE id = ?').bind(k.client_id).first();
  } catch { return null; }
}

export async function dropBgKey(db: DB, token: string) { await ensure(db); await db.prepare('DELETE FROM bg_keys WHERE hash = ?').bind(await sha(token)).run(); }
/** Hourly: keys past their time are removed. */
export async function sweepBgKeys(db: DB) { await ensure(db); await db.prepare('DELETE FROM bg_keys WHERE exp < ?').bind(Date.now()).run(); }

export class VaxTask extends WorkflowEntrypoint<BgEnv, BgParams> {
  async run(event: WorkflowEvent<BgParams>, step: WorkflowStep) {
    const p = event.payload;
    await step.do('work', { retries: { limit: 1, delay: '15 seconds', backoff: 'constant' }, timeout: '20 minutes' }, async () => {
      // Idempotent: a retry after the answer was already saved does nothing (no second answer, no repeated actions).
      const t = await this.env.LEADS.prepare('SELECT status, result FROM tasks WHERE id = ?').bind(p.task).first<{ status: string; result: string | null }>();
      if (!t || t.status !== 'running' || (t.result && JSON.parse(t.result).msg)) return { status: 200, skipped: true }; // cancelled, done, or answered
      const { runBackground } = await import('./index.js');
      return await runBackground(this.env as never, p);
    });
    // The app really runs in a browser on the server before it counts as done (worker/apprun.ts).
    await step.do('check', { retries: { limit: 1, delay: '10 seconds', backoff: 'constant' }, timeout: '3 minutes' }, async () => {
      const { checkTaskApp } = await import('./apprun.js');
      return await checkTaskApp(this.env as never, p.task);
    });
    await step.do('finish', async () => {
      await dropBgKey(this.env.LEADS, p.token);
      const still = await this.env.LEADS.prepare("SELECT 1 FROM tasks WHERE id = ? AND status = 'running'").bind(p.task).first();
      if (still) {
        const { closeTask } = await import('./tasks.js');
        await closeTask(this.env.LEADS, p.task, { ok: false, note: 'background failed' });
      }
      return true;
    });
  }
}
