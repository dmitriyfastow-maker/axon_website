// Vax for Chrome → the account's history (Dmitry 15.12: «как в Claude»): every task is a normal chat in /app/.
// What is kept: the task, the steps in short (what Vax said it does) and the answer. Never the page text or screenshots.
// The extension sends no chat id, so a run is recognised by its goal: an answer to Vax's question makes
// «old goal + \nThe person answered: …», a fresh run comes with no steps.
import type { DB } from './partner.js';

export type Run = { chat: number; mid: number; goal: string; steps: string[]; at: number };
const ANS = '\nThe person answered: ';
const KEEP = 5; // tasks in several windows at once
const MAX_AGE = 6 * 3600e3;

/** Which saved run this step belongs to, and what the person wrote that is not in the chat yet. */
export function matchRun(runs: Run[], goal: string, hasSteps: boolean, now: number): { run: Run | null; said: string | null } {
  const live = runs.filter((r) => now - r.at < MAX_AGE);
  const cont = live.find((r) => goal.startsWith(r.goal + ANS));
  if (cont) return { run: cont, said: goal.slice(cont.goal.length + ANS.length) };
  const same = hasSteps ? live.find((r) => r.goal === goal) : null;
  return same ? { run: same, said: null } : { run: null, said: goal };
}

export async function logAgentStep(db: DB, clientId: number, b: Record<string, unknown>, res: { say?: string; why?: string; act?: { t?: string } }): Promise<number> {
  const goal = String(b.goal || '').slice(0, 6000).trim();
  if (!goal) return 0;
  const key = `agentrun_${clientId}`, now = Date.now();
  let runs: Run[] = [];
  try { runs = JSON.parse((await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>())?.value || '[]'); } catch { /* start clean */ }
  let { run, said } = matchRun(runs, goal, Array.isArray(b.steps) && b.steps.length > 0, now);
  // The person may have deleted the chat in the meantime: then this step opens a new one.
  if (run && !(await db.prepare('SELECT id FROM ws_chats WHERE id = ? AND client_id = ?').bind(run.chat, clientId).first())) { run = null; said = goal.split(ANS)[0]; }
  if (!run) {
    const c = await db.prepare('INSERT INTO ws_chats (client_id, title) VALUES (?, ?) RETURNING id').bind(clientId, ('🌐 ' + goal).replace(/\s+/g, ' ').slice(0, 60)).first<{ id: number }>();
    if (!c) return 0;
    run = { chat: c.id, mid: 0, goal, steps: [], at: now };
  }
  if (said !== null) {
    await db.prepare(`INSERT INTO ws_msgs (chat_id, role, text) VALUES (?, 'user', ?)`).bind(run.chat, said.slice(0, 4000)).run();
    run.mid = 0; run.steps = [];
  }
  const say = String(res.say || '').trim().slice(0, 4000), end = res.act?.t === 'done' || res.act?.t === 'ask';
  if (!end && say && run.steps.at(-1) !== say) run.steps = [...run.steps, say.slice(0, 200)].slice(-60);
  const text = [run.steps.map((s) => '- ' + s.replace(/\s+/g, ' ')).join('\n'), end ? say || '✓' : String(res.why || '')].filter(Boolean).join('\n\n');
  if (text) {
    if (run.mid) await db.prepare('UPDATE ws_msgs SET text = ? WHERE id = ? AND chat_id = ?').bind(text, run.mid, run.chat).run();
    else run.mid = (await db.prepare(`INSERT INTO ws_msgs (chat_id, role, text) VALUES (?, 'assistant', ?) RETURNING id`).bind(run.chat, text).first<{ id: number }>())?.id ?? 0;
  }
  await db.prepare(`UPDATE ws_chats SET updated_at = datetime('now') WHERE id = ?`).bind(run.chat).run();
  run.goal = goal; run.at = now;
  const cur = run;
  await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, JSON.stringify([cur, ...runs.filter((r) => r.chat !== cur.chat)].slice(0, KEEP))).run();
  return run.chat;
}
