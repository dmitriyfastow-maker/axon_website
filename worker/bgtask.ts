// VAX Core-4 (27.11): long tasks (games, apps, research) run in a Cloudflare Workflow, not inside the person's request.
// Closing the tab or losing the connection no longer kills the work: the Workflow runs the same ask() pipeline, saves the
// answer into the chat, closes the task card, and retries once if the run itself crashed. The person's own session token
// never leaves the request: the Workflow gets a separate one-off session that is deleted when the run ends.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import type { DB } from './partner.js';
import type { AiBinding } from './chat.js';

export type BgParams = { token: string; url: string; ip: string; body: Record<string, unknown>; task: number; client: number };
type BgEnv = { LEADS: DB; AI?: AiBinding; [k: string]: unknown };

const hex = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => x.toString(16).padStart(2, '0')).join('');

/** A one-off session for the background run (deleted at the end). */
export async function bgSession(db: DB, clientId: number): Promise<string> {
  const token = hex(32);
  await db.prepare("INSERT INTO client_sessions (token, client_id) VALUES (?, ?)").bind(token, clientId).run();
  return token;
}

export class VaxTask extends WorkflowEntrypoint<BgEnv, BgParams> {
  async run(event: WorkflowEvent<BgParams>, step: WorkflowStep) {
    const p = event.payload;
    const res = await step.do('work', { retries: { limit: 1, delay: '15 seconds', backoff: 'constant' }, timeout: '20 minutes' }, async () => {
      const { runBackground } = await import('./index.js');
      return await runBackground(this.env as never, p);
    });
    await step.do('finish', async () => {
      await this.env.LEADS.prepare('DELETE FROM client_sessions WHERE token = ?').bind(p.token).run();
      // ask() closes the card itself (done, or failed with its reason); only a run that ended without closing it is marked here.
      const still = await this.env.LEADS.prepare("SELECT 1 FROM tasks WHERE id = ? AND status = 'running'").bind(p.task).first();
      if (still) {
        const { closeTask } = await import('./tasks.js');
        await closeTask(this.env.LEADS, p.task, { ok: false, note: 'background failed' });
      }
      return true;
    });
  }
}
