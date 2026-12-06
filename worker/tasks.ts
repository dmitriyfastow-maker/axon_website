// VAX Core-1 (Decision 73, 27.11): the task card is one server-side thing that Workspace, Voice and The Eye all read.
// A task has a goal (the person's words), a kind, steps with their own status, the result it produced, whether the
// check passed, and what it cost. ask() opens it, moves it step by step and closes it; a task that stays «running»
// past its time is shown as interrupted, with «Continue» that sends the same goal again.
import type { DB } from './partner.js';

export type TaskKind = 'site' | 'site_edit' | 'app' | 'doc' | 'tool' | 'image' | 'order' | 'video';
export type StepState = 'todo' | 'doing' | 'done' | 'failed';
export type TaskStatus = 'running' | 'done' | 'failed' | 'waiting';
export type Task = { id: number; chat: number | null; project: number | null; kind: TaskKind; title: string; goal: string; status: TaskStatus; steps: { k: string; s: StepState }[]; result: { msg?: number; url?: string; what?: string } | null; ok: number | null; note: string | null; at: string; upd: string; usd?: number };

/** The steps of each kind, as keys (the screen translates them). The last one is always the check. */
export const STEPS: Record<TaskKind, string[]> = {
  site: ['understand', 'write', 'photos', 'publish', 'check'],
  site_edit: ['understand', 'change', 'save', 'check'],
  app: ['understand', 'code', 'assemble', 'check'],
  doc: ['understand', 'write', 'check'],
  tool: ['understand', 'build', 'check'],
  image: ['understand', 'draw', 'check'],
  order: ['understand', 'brief', 'handoff'],
  video: ['understand', 'film', 'check'],
};
/** A task running longer than this lost its connection or its worker: show it as interrupted. */
export const STALE_MIN = 25; // background runs (a long game) may stay in one step for several minutes

let ready = false;
async function ensure(db: DB) {
  if (ready) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, client_id INTEGER NOT NULL, chat_id INTEGER, project_id INTEGER,
    kind TEXT NOT NULL, title TEXT NOT NULL, goal TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'running', steps TEXT NOT NULL, result TEXT, ok INTEGER, note TEXT, usd REAL NOT NULL DEFAULT 0,
    at TEXT NOT NULL DEFAULT (datetime('now')), upd TEXT NOT NULL DEFAULT (datetime('now')))`).run();
  await db.prepare('CREATE INDEX IF NOT EXISTS tasks_client ON tasks (client_id, upd)').run();
  ready = true;
}

const titleOf = (goal: string) => goal.replace(/\[\[[^\]]*\]\]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) || '…';

/** Opens a task: the first step is already being done. Returns its id (0 if the table is not there: the answer still goes). */
export async function openTask(db: DB, clientId: number, chatId: number | null, projectId: number | null, kind: TaskKind, goal: string): Promise<number> {
  try {
    await ensure(db);
    const steps = STEPS[kind].map((k, i) => ({ k, s: i === 0 ? 'doing' : 'todo' }));
    const r = await db.prepare('INSERT INTO tasks (client_id, chat_id, project_id, kind, title, goal, steps) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id')
      .bind(clientId, chatId, projectId, kind, titleOf(goal), goal.slice(0, 2000), JSON.stringify(steps)).first<{ id: number }>();
    return r?.id ?? 0;
  } catch (e) { console.error('[task open]', e); return 0; }
}

/** Marks every step before `key` done and `key` itself as being done now. */
export async function stepTask(db: DB, id: number, key: string) {
  if (!id) return;
  try {
    const row = await db.prepare('SELECT steps FROM tasks WHERE id = ?').bind(id).first<{ steps: string }>();
    if (!row) return;
    const steps = JSON.parse(row.steps) as Task['steps'];
    const at = steps.findIndex((x) => x.k === key);
    if (at < 0) return;
    steps.forEach((x, i) => { if (i < at) x.s = 'done'; else if (i === at) x.s = 'doing'; });
    await db.prepare("UPDATE tasks SET steps = ?, upd = datetime('now') WHERE id = ?").bind(JSON.stringify(steps), id).run();
  } catch (e) { console.error('[task step]', e); }
}

/** Closes a task: all steps done (or the current one failed), the result, the check, the cost. */
export async function closeTask(db: DB, id: number, o: { ok: boolean; msg?: number | null; url?: string; what?: string; note?: string; usd?: number; kind?: TaskKind; waiting?: boolean }) {
  if (!id) return;
  try {
    const row = await db.prepare('SELECT steps, note FROM tasks WHERE id = ?').bind(id).first<{ steps: string; note: string | null }>();
    if (!row || row.note === 'cancelled') return; // the person cancelled it: keep that
    let steps = JSON.parse(row.steps) as Task['steps'];
    // The kind may turn out different from the first guess (a «site» wish that became a document): steps follow the result.
    if (o.kind) steps = STEPS[o.kind].map((k) => ({ k, s: 'todo' as StepState }));
    const cur = Math.max(0, steps.findIndex((x) => x.s === 'doing'));
    steps.forEach((x, i) => { x.s = o.ok ? 'done' : i < cur ? 'done' : i === cur ? 'failed' : 'todo'; });
    const status: TaskStatus = o.waiting ? 'waiting' : o.ok ? 'done' : 'failed';
    await db.prepare(`UPDATE tasks SET status = ?, steps = ?, result = ?, ok = ?, note = ?, usd = usd + ?, ${o.kind ? 'kind = ?,' : ''} upd = datetime('now') WHERE id = ?`)
      .bind(status, JSON.stringify(steps), JSON.stringify({ msg: o.msg ?? undefined, url: o.url, what: o.what }), o.ok ? 1 : 0, o.note?.slice(0, 200) || null, o.usd ?? 0, ...(o.kind ? [o.kind] : []), id).run();
  } catch (e) { console.error('[task close]', e); }
}

const shape = (r: Record<string, any>, now = Date.now()): Task => {
  const t: Task = { id: r.id, chat: r.chat_id, project: r.project_id, kind: r.kind, title: r.title, goal: r.goal, status: r.status, steps: JSON.parse(r.steps || '[]'), result: r.result ? JSON.parse(r.result) : null, ok: r.ok, note: r.note, at: r.at, upd: r.upd };
  // Running for too long: the connection or the worker dropped. Not a lie of «still working»: it is interrupted.
  // A queued task (waiting for quota) is not interrupted: it starts by itself.
  if (t.status === 'running' && !String(t.note || '').startsWith('queued') && now - Date.parse(r.upd.replace(' ', 'T') + 'Z') > STALE_MIN * 60e3) { t.status = 'failed'; t.note = 'interrupted'; }
  return t;
};

/** The person's tasks: a chat's, a project's, the running ones, or the latest — the same list for chat, voice and city. */
export async function listTasks(db: DB, clientId: number, o: { chat?: number; project?: number; active?: boolean; limit?: number } = {}): Promise<Task[]> {
  try {
    await ensure(db);
    const where = ['client_id = ?'], args: unknown[] = [clientId];
    if (o.chat) { where.push('chat_id = ?'); args.push(o.chat); }
    if (o.project) { where.push('project_id = ?'); args.push(o.project); }
    if (o.active) where.push("status = 'running'");
    const rows = (await db.prepare(`SELECT * FROM tasks WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT ?`).bind(...args, Math.min(o.limit ?? 30, 200)).all<Record<string, any>>()).results || [];
    return rows.map((r) => shape(r));
  } catch (e) { console.error('[task list]', e); return []; }
}

export async function getTask(db: DB, clientId: number, id: number): Promise<Task | null> {
  try { await ensure(db); const r = await db.prepare('SELECT * FROM tasks WHERE id = ? AND client_id = ?').bind(id, clientId).first<Record<string, any>>(); return r ? shape(r) : null; }
  catch { return null; }
}
