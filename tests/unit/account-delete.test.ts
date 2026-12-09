// 10.12: «delete my account» erases the person's data everywhere, keeps only nameless money records, deletes uploads.
import { describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { handleCabinet } from '../../worker/cabinet';
import { tokKey } from '../../worker/sesstok';

function d1() {
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE clients (id INTEGER PRIMARY KEY, email TEXT, name TEXT, profile TEXT, marketing INT, email_verified_at TEXT);
    CREATE TABLE client_sessions (token TEXT PRIMARY KEY, client_id INT, created_at TEXT DEFAULT (datetime('now')));
    CREATE TABLE leads (id INTEGER PRIMARY KEY, name TEXT, contact TEXT, email_addr TEXT, message TEXT, interest TEXT, brief TEXT, ai_summary TEXT, profile TEXT, tg_chat TEXT, plan_note TEXT, strategy_url TEXT, offer TEXT, budget TEXT, room TEXT, status TEXT, client_id INT);
    CREATE TABLE messages (id INTEGER PRIMARY KEY, lead_id INT, text TEXT);
    CREATE TABLE lead_events (id INTEGER PRIMARY KEY, lead_id INT);
    CREATE TABLE payments (id INTEGER PRIMARY KEY, lead_id INT, amount REAL);
    CREATE TABLE bonuses (client_id INT); CREATE TABLE reviews (client_id INT);
    CREATE TABLE ws_chats (id INTEGER PRIMARY KEY, client_id INT); CREATE TABLE ws_msgs (id INTEGER PRIMARY KEY, chat_id INT, text TEXT, image TEXT);
    CREATE TABLE biz (id INTEGER PRIMARY KEY, owner_id INT); CREATE TABLE biz_bookings (id INTEGER PRIMARY KEY, biz_id INT, ct TEXT);`);
  const stmt = (sql: string, a: unknown[] = []): any => ({
    bind: (...x: unknown[]) => stmt(sql, x),
    first: async () => raw.prepare(sql).get(...(a as never[])) ?? null,
    all: async () => ({ results: raw.prepare(sql).all(...(a as never[])) }),
    run: async () => { const r = raw.prepare(sql).run(...(a as never[])); return { meta: { changes: Number(r.changes) } }; },
  });
  return { db: { prepare: (s: string) => stmt(s) } as never, raw };
}

describe('account deletion (GDPR art. 17, 10.12)', () => {
  it('erases texts, contacts, conversations, bookings and uploaded files; keeps nameless payments', async () => {
    const { db, raw } = d1();
    const T = 'b'.repeat(64);
    raw.exec(`INSERT INTO clients VALUES (5, 'ann@shop.com', 'Ann', NULL, 0, '2026-12-01');
      INSERT INTO leads (id, name, contact, email_addr, message, client_id) VALUES (9, 'Ann', '+380000', 'ann@shop.com', 'my secret plan', 5);
      INSERT INTO messages (lead_id, text) VALUES (9, 'see https://vaxogroup.com/f/aaaaaaaaaaaaaaaaaaaa/x.pdf');
      INSERT INTO payments (lead_id, amount) VALUES (9, 39);
      INSERT INTO ws_chats VALUES (1, 5); INSERT INTO ws_msgs (chat_id, text) VALUES (1, 'file https://vaxogroup.com/f/bbbbbbbbbbbbbbbbbbbb/a.csv');
      INSERT INTO biz VALUES (3, 5); INSERT INTO biz_bookings (biz_id, ct) VALUES (3, 'visitor@mail.com');`);
    raw.prepare('INSERT INTO client_sessions (token, client_id) VALUES (?, 5)').run(await tokKey(T));
    const deleted: string[] = [];
    const env = { FILES: { delete: async (k: string) => { deleted.push(k); } } };
    const req = new Request('https://vaxogroup.com/api/me/delete', { method: 'POST', headers: { Cookie: `vaxo_me=${T}`, 'Content-Type': 'application/json' }, body: '{}' });
    const r = await handleCabinet(db, env as never, req, 'delete', async () => {});
    expect(r.status).toBe(200);
    expect(raw.prepare('SELECT count(*) n FROM clients').get()).toEqual({ n: 0 });
    const l = raw.prepare('SELECT name, contact, email_addr, message, client_id FROM leads WHERE id = 9').get() as Record<string, unknown>;
    expect(l).toEqual({ name: '[deleted]', contact: null, email_addr: null, message: null, client_id: null });
    expect(raw.prepare('SELECT count(*) n FROM messages').get()).toEqual({ n: 0 });
    expect(raw.prepare('SELECT count(*) n FROM biz_bookings').get()).toEqual({ n: 0 });
    expect(raw.prepare('SELECT count(*) n FROM payments').get()).toEqual({ n: 1 }); // tax record stays, without a name
    expect(deleted.sort()).toEqual(['aaaaaaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbbbbbb']);
  });
});
