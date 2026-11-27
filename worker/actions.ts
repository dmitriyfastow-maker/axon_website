// VAX Core-2 (27.11): the action journal. Every real change VAX makes for a person is written down — who started it
// (the person, VAX, a background run), what kind of change, on what, the state before and after, whether its check passed,
// which task it belongs to — and most of them can be undone with one tap. Undo writes the old state back and is itself
// journaled, so «undo the undo» works too.
import type { DB } from './partner.js';
import { cleanSite, updateLiveSite } from './modules.js';

export type ActionKind = 'site.edit' | 'setting' | 'review.set' | 'partner.add' | 'lead.edit';
export type Action = { id: number; at: string; actor: string; kind: ActionKind; target: string; label: string; before: unknown; after: unknown; ok: number; task: number | null; undone: string | null; undoable: boolean };

let ready = false;
async function ensure(db: DB) {
  if (ready) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS actions (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL DEFAULT (datetime('now')), client_id INTEGER NOT NULL,
    actor TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, label TEXT NOT NULL, before TEXT, after TEXT, ok INTEGER NOT NULL DEFAULT 1, task_id INTEGER, undone_at TEXT)`).run();
  await db.prepare('CREATE INDEX IF NOT EXISTS actions_client ON actions (client_id, id)').run();
  ready = true;
}

export async function logAction(db: DB, a: { client: number; actor: 'person' | 'vax' | 'background' | 'staff'; kind: ActionKind; target: string; label: string; before: unknown; after: unknown; ok?: boolean; task?: number | null }): Promise<number> {
  try {
    await ensure(db);
    const r = await db.prepare('INSERT INTO actions (client_id, actor, kind, target, label, before, after, ok, task_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id')
      .bind(a.client, a.actor, a.kind, a.target.slice(0, 120), a.label.slice(0, 200), JSON.stringify(a.before ?? null), JSON.stringify(a.after ?? null), a.ok === false ? 0 : 1, a.task ?? null).first<{ id: number }>();
    return r?.id ?? 0;
  } catch (e) { console.error('[action log]', e); return 0; }
}

/** A setting changed by VAX, journaled with its old value. */
export async function setSetting(db: DB, client: number, key: string, value: string, label: string, task?: number | null) {
  const was = (await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first<{ value: string }>().catch(() => null))?.value ?? null;
  if (was === value) return;
  await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, value).run();
  await logAction(db, { client, actor: 'vax', kind: 'setting', target: key, label, before: was, after: value, task });
}

const UNDOABLE: ActionKind[] = ['site.edit', 'setting', 'review.set', 'partner.add', 'lead.edit'];
const SETTING_OK = /^(ws_trust_|biz_partner_public_|biz_ref_rate_)\d+$/; // only settings VAX itself changes for this person

export async function listActions(db: DB, client: number, limit = 50): Promise<Action[]> {
  await ensure(db);
  const rows = (await db.prepare('SELECT * FROM actions WHERE client_id = ? ORDER BY id DESC LIMIT ?').bind(client, Math.min(limit, 200)).all<Record<string, any>>()).results || [];
  return rows.map((r) => ({ id: r.id, at: r.at, actor: r.actor, kind: r.kind, target: r.target, label: r.label, before: JSON.parse(r.before || 'null'), after: JSON.parse(r.after || 'null'), ok: r.ok, task: r.task_id, undone: r.undone_at, undoable: !r.undone_at && UNDOABLE.includes(r.kind) }));
}

/** Writes the old state back. Only the person's own actions, only kinds that can be reversed safely. */
export async function undoAction(db: DB, client: number, id: number): Promise<{ ok: boolean; error?: string }> {
  await ensure(db);
  const a = await db.prepare('SELECT * FROM actions WHERE id = ? AND client_id = ?').bind(id, client).first<Record<string, any>>();
  if (!a) return { ok: false, error: 'not found' };
  if (a.undone_at) return { ok: false, error: 'already undone' };
  const before = JSON.parse(a.before || 'null'), after = JSON.parse(a.after || 'null');
  if (a.kind === 'site.edit') {
    if (!before || !(await updateLiveSite(db, client, a.target, before, String(before.lang || 'ru')))) return { ok: false, error: 'site' };
  } else if (a.kind === 'setting') {
    if (!SETTING_OK.test(a.target)) return { ok: false, error: 'not allowed' };
    // the setting must belong to this person (their id, or a business they own)
    const n = Number(a.target.match(/(\d+)$/)?.[1]);
    const mine = a.target.startsWith('ws_trust_') ? n === client : !!(await db.prepare('SELECT 1 FROM biz WHERE id = ? AND owner_id = ?').bind(n, client).first());
    if (!mine) return { ok: false, error: 'not yours' };
    if (before === null) await db.prepare('DELETE FROM settings WHERE key = ?').bind(a.target).run();
    else await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(a.target, String(before)).run();
  } else if (a.kind === 'review.set') {
    const [biz, rid] = String(a.target).split(':').map(Number);
    if (!(await db.prepare('SELECT 1 FROM biz WHERE id = ? AND owner_id = ?').bind(biz, client).first())) return { ok: false, error: 'not yours' };
    await db.prepare('UPDATE biz_reviews SET status = ? WHERE id = ? AND biz_id = ?').bind(String(before || 'new'), rid, biz).run();
  } else if (a.kind === 'partner.add') {
    const [biz, ref] = String(a.target).split(':').map(Number);
    if (!(await db.prepare('SELECT 1 FROM biz WHERE id = ? AND owner_id = ?').bind(biz, client).first())) return { ok: false, error: 'not yours' };
    // a partner link that already brought requests stays: removing it would lose their history
    const used = await db.prepare("SELECT 1 FROM biz_leads l JOIN biz_refs r ON l.source = 'ref_' || r.code WHERE r.id = ? LIMIT 1").bind(ref).first();
    if (used) return { ok: false, error: 'used' };
    await db.prepare('DELETE FROM biz_refs WHERE id = ? AND biz_id = ?').bind(ref, biz).run();
  } else if (a.kind === 'lead.edit') {
    const [biz, lead] = String(a.target).split(':').map(Number);
    if (!(await db.prepare('SELECT 1 FROM biz WHERE id = ? AND owner_id = ?').bind(biz, client).first())) return { ok: false, error: 'not yours' };
    if (!before) return { ok: false, error: 'no state' };
    await db.prepare('UPDATE biz_leads SET status = ?, note = ?, assignee = ? WHERE id = ? AND biz_id = ?').bind(before.status, before.note ?? null, before.assignee ?? null, lead, biz).run();
  } else return { ok: false, error: 'cannot undo' };
  await db.prepare("UPDATE actions SET undone_at = datetime('now') WHERE id = ?").bind(id).run();
  await logAction(db, { client, actor: 'person', kind: a.kind, target: a.target, label: 'Отмена: ' + a.label, before: after, after: before, task: a.task_id });
  return { ok: true };
}

export { cleanSite };
