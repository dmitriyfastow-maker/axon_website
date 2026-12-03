import { describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { buildMind, editMind, listMind, mindBrief } from '../../worker/mind';

function mkDb() {
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE ws_projects (id INTEGER PRIMARY KEY, client_id INTEGER, name TEXT, biz_id INTEGER);
    CREATE TABLE biz_pages (biz_id INTEGER, slug TEXT, kind TEXT, data TEXT);
    CREATE TABLE ws_chats (id INTEGER PRIMARY KEY, client_id INTEGER, title TEXT, project_id INTEGER, updated_at TEXT);
    CREATE TABLE ws_msgs (id INTEGER PRIMARY KEY, chat_id INTEGER, role TEXT, text TEXT, doc TEXT);
    CREATE TABLE ws_memory (client_id INTEGER PRIMARY KEY, niche TEXT, goals TEXT, project TEXT, limits TEXT);
    INSERT INTO ws_projects VALUES (1, 7, 'Кофейня Зерно', 3);
    INSERT INTO biz_pages VALUES (3, 'zerno-1', 'site', '{"title":"Кофейня Зерно"}');
    INSERT INTO ws_chats VALUES (10, 7, 'Сайт кофейни', 1, '2026-12-03'), (11, 7, 'Договор', NULL, '2026-12-03');
    INSERT INTO ws_msgs VALUES (1, 10, 'user', 'Сделай сайт для кофейни Зерно, Днепр, Яворницкого 45, работаем 8–20', NULL),
      (2, 11, 'user', 'Договор с дизайнером Иваном на логотип', NULL),
      (3, 11, 'assistant', 'Готово', '{"title":"Договор на логотип","body":"..."}');
    INSERT INTO ws_memory VALUES (7, 'кофейня', 'открыть вторую точку', '', 'бюджет $300');`);
  const stmt = (sql: string, a: unknown[] = []): any => ({ bind: (...x: unknown[]) => stmt(sql, x), first: async () => raw.prepare(sql).get(...(a as never[])) ?? null,
    all: async () => ({ results: raw.prepare(sql).all(...(a as never[])) }), run: async () => { const r = raw.prepare(sql).run(...(a as never[])); return { meta: { changes: Number(r.changes) } }; } });
  return { raw, prepare: (s: string) => stmt(s) } as any;
}
const aiSays = (text: string) => ({ run: async () => ({ response: text }) }) as any;

describe('Memory tree (03.12)', () => {
  it('builds projects, sites, documents and AI facts tied to their source chat', async () => {
    const db = mkDb();
    const ai = aiSays('{"items":[{"k":"fact","t":"Адрес кофейни","d":"Днепр, Яворницкого 45","src":1,"under":"Кофейня Зерно","rel":[]},{"k":"person","t":"Дизайнер Иван","d":"делает логотип","src":0,"under":"","rel":["Адрес кофейни"]}]}');
    const n = await buildMind(db, ai, 7, 'ru');
    const proj = n.find((x) => x.kind === 'project')!;
    expect(proj.label).toBe('Кофейня Зерно');
    expect(n.find((x) => x.label.startsWith('🌐'))!.parent).toBe(proj.id);
    expect(n.find((x) => x.label === '📄 Договор на логотип')!.chat).toBe(11);
    const addr = n.find((x) => x.label === 'Адрес кофейни')!;
    expect(addr.parent).toBe(proj.id);
    expect(addr.chat).toBe(10);
    const ivan = n.find((x) => x.kind === 'person')!;
    expect(ivan.chat).toBe(11);
    expect(ivan.links).toEqual([addr.id]);
    expect(await mindBrief(db, 7)).toContain('Дизайнер Иван');
  });
  it('keeps the person’s own nodes, and a deleted auto node does not come back', async () => {
    const db = mkDb();
    const ai = aiSays('{"items":[{"k":"goal","t":"Вторая точка","d":"","src":0,"under":"","rel":[]}]}');
    let n = await buildMind(db, ai, 7, 'ru');
    const g = n.find((x) => x.label === 'Вторая точка')!;
    expect(await editMind(db, 7, { op: 'del', id: g.id })).toBe(true);
    const mine = await editMind(db, 7, { op: 'add', kind: 'pref', label: 'Пишите коротко' }) as any;
    expect(mine.src).toBe('you');
    n = await buildMind(db, ai, 7, 'ru');
    expect(n.some((x) => x.label === 'Вторая точка')).toBe(false);
    expect(n.some((x) => x.label === 'Пишите коротко')).toBe(true);
    // Another person cannot touch it.
    expect(await editMind(db, 8, { op: 'edit', id: mine.id, label: 'x' })).toBe(null);
  });
  it('a cut-off AI answer still gives the complete items; no AI → the notes become nodes', async () => {
    const db = mkDb();
    const cutOff = '{"items":[{"k":"goal","t":"Вторая точка","d":"к лету","src":0,"under":"","rel":[]},{"k":"fact","t":"Сред';
    let n = await buildMind(db, aiSays(cutOff), 7, 'ru');
    expect(n.some((x) => x.label === 'Вторая точка')).toBe(true);
    const db2 = mkDb();
    n = await buildMind(db2, undefined, 7, 'ru');
    expect(n.some((x) => x.kind === 'goal' && x.label === 'открыть вторую точку')).toBe(true);
    expect(n.some((x) => x.kind === 'limit')).toBe(true);
    expect((await listMind(db2, 7)).length).toBe(n.length);
  });
  it('generic repeated labels take the detail as the name', async () => {
    const db = mkDb();
    const n = await buildMind(db, aiSays('{"items":[{"k":"goal","t":"Цели бизнеса","d":"Вторая точка","src":0},{"k":"goal","t":"Цели бизнеса","d":"Доставка","src":0}]}'), 7, 'ru');
    expect(n.filter((x) => x.kind === 'goal').map((x) => x.label).sort()).toEqual(['Вторая точка', 'Доставка']);
  });
});

import { sayMind } from '../../worker/mind';
describe('Memory: say it and insights', () => {
  it('a typed sentence becomes the person’s own nodes; insights carry a task', async () => {
    const db = mkDb();
    const ai = aiSays('{"items":[{"k":"pref","t":"Коротко и по делу","d":"","src":0}],"insights":[{"t":"Бюджет под вторую точку","d":"$300 хватит на рекламу открытия","q":"Сделай план открытия второй точки на $300","rel":["Коротко и по делу"]}]}');
    const said = await sayMind(db, ai, 7, 'ru', 'Пиши мне коротко и по делу');
    expect(said.map((n) => [n.kind, n.label, n.src])).toEqual([['pref', 'Коротко и по делу', 'you']]);
    const n = await buildMind(db, ai, 7, 'ru');
    const ins = n.find((x) => x.ins)!;
    expect(ins.detail).toContain('→ Сделай план открытия');
    expect(await sayMind(db, undefined, 7, 'ru', 'Мой город — Днепр')).toHaveLength(1);
  });
});

describe('Memory does not forget by accident', () => {
  it('a learned fact stays when a later pass misses it; a generic label takes its detail', async () => {
    const db = mkDb();
    await buildMind(db, aiSays('{"items":[{"k":"fact","t":"Адрес кофейни","d":"Днепр","src":0}]}'), 7, 'ru');
    const n = await buildMind(db, aiSays('{"items":[{"k":"goal","t":"Цели бизнеса","d":"Открыть вторую точку","src":0}]}'), 7, 'ru');
    expect(n.some((x) => x.label === 'Адрес кофейни')).toBe(true);
    expect(n.some((x) => x.kind === 'goal' && x.label === 'Открыть вторую точку')).toBe(true);
  });
});
