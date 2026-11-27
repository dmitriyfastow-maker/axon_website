// Audit A11/Э6 (27.11): one row per task Vax did — type, model, real cost, did the check pass, what went wrong.
// Gives the real success rate by type and the real cost per task (for the plan economics), without reading chats.
import type { DB } from './partner.js';
import type { Site } from './modules.js';

let ready = false;
async function ensure(db: DB) {
  if (ready) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS ws_tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL DEFAULT (datetime('now')),
    client_id INTEGER, chat_id INTEGER, kind TEXT NOT NULL, model TEXT, usd REAL NOT NULL DEFAULT 0, ok INTEGER NOT NULL DEFAULT 1, note TEXT)`).run();
  ready = true;
}

export async function logTask(db: DB, clientId: number | null, chatId: number | null, kind: string, model: string, usd: number, ok: boolean, note = '') {
  try {
    await ensure(db);
    await db.prepare('INSERT INTO ws_tasks (client_id, chat_id, kind, model, usd, ok, note) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(clientId, chatId, kind.slice(0, 20), model.slice(0, 40), Math.round(usd * 1e6) / 1e6, ok ? 1 : 0, note.slice(0, 200) || null).run();
  } catch (e) { console.error('[task log]', e); }
}

/** Success rate and cost by task type for the last N days (CRM → quality). */
export async function taskStats(db: DB, days = 7) {
  await ensure(db);
  const rows = (await db.prepare(`SELECT kind, COUNT(*) AS n, SUM(ok) AS ok, ROUND(SUM(usd), 4) AS usd, ROUND(AVG(usd), 5) AS avg FROM ws_tasks WHERE at > datetime('now', ?) GROUP BY kind ORDER BY n DESC`)
    .bind(`-${days} day`).all<{ kind: string; n: number; ok: number; usd: number; avg: number }>()).results || [];
  const fails = (await db.prepare(`SELECT at, kind, model, note FROM ws_tasks WHERE ok = 0 AND at > datetime('now', ?) ORDER BY id DESC LIMIT 30`).bind(`-${days} day`).all()).results || [];
  return { days, kinds: rows.map((r) => ({ ...r, rate: r.n ? Math.round((r.ok / r.n) * 100) : 0 })), fails };
}

/** The page a chat works on: the newest live page shown in this chat, else the main page of the chat's project. */
export async function editablePage(db: DB, clientId: number, chatId: number): Promise<{ slug: string; site: Site } | null> {
  const own = async (slug: string) => (await db.prepare('SELECT p.data FROM biz_pages p JOIN biz b ON b.id = p.biz_id WHERE p.slug = ? AND b.owner_id = ? AND p.kind = ?').bind(slug, clientId, 'site').first<{ data: string }>().catch(() => null))
    ?? (await db.prepare('SELECT data FROM ws_sites WHERE slug = ? AND client_id = ?').bind(slug, clientId).first<{ data: string }>().catch(() => null));
  const m = await db.prepare('SELECT site FROM ws_msgs WHERE chat_id = ? AND site IS NOT NULL ORDER BY id DESC LIMIT 5').bind(chatId).all<{ site: string }>().catch(() => ({ results: [] as { site: string }[] }));
  for (const r of m.results || []) {
    let slug = ''; try { slug = String(JSON.parse(r.site)?.slug || ''); } catch { /* a draft */ }
    if (!slug) continue;
    const row = await own(slug);
    if (row) return { slug, site: JSON.parse(row.data) as Site };
  }
  const p = await db.prepare(`SELECT pg.slug, pg.data FROM ws_chats c JOIN ws_projects pr ON pr.id = c.project_id JOIN biz b ON b.id = pr.biz_id AND b.owner_id = ? JOIN biz_pages pg ON pg.biz_id = b.id AND pg.kind = 'site' WHERE c.id = ? AND c.client_id = ? LIMIT 1`)
    .bind(clientId, chatId, clientId).first<{ slug: string; data: string }>().catch(() => null);
  return p ? { slug: p.slug, site: JSON.parse(p.data) as Site } : null;
}
