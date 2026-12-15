import { describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { logAgentStep } from '../../worker/agentlog';

function mkDb() {
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE ws_chats (id INTEGER PRIMARY KEY, client_id INTEGER, title TEXT, updated_at TEXT);
    CREATE TABLE ws_msgs (id INTEGER PRIMARY KEY, chat_id INTEGER, role TEXT, text TEXT);`);
  const stmt = (sql: string, a: unknown[] = []): any => ({ bind: (...x: unknown[]) => stmt(sql, x), first: async () => raw.prepare(sql).get(...(a as never[])) ?? null, run: async () => raw.prepare(sql).run(...(a as never[])) });
  return { raw, prepare: (s: string) => stmt(s) } as any;
}
const msgs = (db: any) => db.raw.prepare('SELECT chat_id, role, text FROM ws_msgs ORDER BY id').all().map((r: any) => ({ ...r }));
const st = [{ did: 'click', result: 'clicked' }];

describe('Vax for Chrome history (15.12)', () => {
  it('one task = one chat: the task, the steps, the answer; page text is never kept', async () => {
    const db = mkDb();
    const c = await logAgentStep(db, 7, { goal: 'Цена?', steps: [], text: 'СЕКРЕТ СТРАНИЦЫ' }, { say: 'Открываю тарифы', act: { t: 'click' } });
    await logAgentStep(db, 7, { goal: 'Цена?', steps: st, text: 'СЕКРЕТ СТРАНИЦЫ' }, { say: '$8', act: { t: 'done' } });
    expect(msgs(db)).toEqual([{ chat_id: c, role: 'user', text: 'Цена?' }, { chat_id: c, role: 'assistant', text: '- Открываю тарифы\n\n$8' }]);
    expect(JSON.stringify(db.raw.prepare('SELECT * FROM settings').all())).not.toContain('СЕКРЕТ');
  });
  it('an answer to a question stays in the same chat, a new task opens a new one', async () => {
    const db = mkDb();
    const a = await logAgentStep(db, 7, { goal: 'Билет', steps: [] }, { say: 'На какое число?', act: { t: 'ask' } });
    const b = await logAgentStep(db, 7, { goal: 'Билет\nThe person answered: 12', steps: [] }, { say: 'Нашёл', act: { t: 'done' } });
    const c = await logAgentStep(db, 7, { goal: 'Билет', steps: [] }, { say: 'Ищу', act: { t: 'click' } });
    expect(b).toBe(a); expect(c).not.toBe(a);
    expect(msgs(db).filter((m: any) => m.chat_id === a).map((m: any) => m.text)).toEqual(['Билет', 'На какое число?', '12', 'Нашёл']);
  });
  it('two accounts never share a chat; a deleted chat is not written to', async () => {
    const db = mkDb();
    const a = await logAgentStep(db, 7, { goal: 'X', steps: [] }, { say: 's', act: { t: 'click' } });
    const b = await logAgentStep(db, 8, { goal: 'X', steps: st }, { say: 's', act: { t: 'click' } });
    expect(b).not.toBe(a);
    db.raw.exec(`DELETE FROM ws_msgs WHERE chat_id = ${a}; UPDATE ws_chats SET client_id = 99 WHERE id = ${a}`);
    expect(await logAgentStep(db, 7, { goal: 'X', steps: st }, { say: 's2', act: { t: 'click' } })).not.toBe(a);
  });
});
