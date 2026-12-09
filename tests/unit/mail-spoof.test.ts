// 10.12 adversarial tests: inbound mail must never give a sender somebody else's project or conversation.
import { describe, it, expect, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';

const added: { lead: number; text: string }[] = [];
vi.mock('../../worker/deals.js', () => ({ logEvent: async () => {} }));
vi.mock('../../worker/rooms.js', () => ({ addMessage: async (_db: unknown, lead: number, _s: string, _k: string, text: string) => { added.push({ lead, text }); }, newRoom: () => 'r' + Math.random().toString(36).slice(2) }));
vi.mock('../../worker/autopilot.js', () => ({ settings: async () => ({}) }));
const { handleEmail } = await import('../../worker/mail');

function d1() {
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE clients (id INTEGER PRIMARY KEY, email TEXT, email_verified_at TEXT);
    CREATE TABLE leads (id INTEGER PRIMARY KEY, mode TEXT, name TEXT, contact TEXT, interest TEXT, message TEXT, lang TEXT, room TEXT, email_addr TEXT, ai TEXT DEFAULT 'on', client_id INTEGER, updated_at TEXT);
    CREATE TABLE messages (id INTEGER PRIMARY KEY, lead_id INTEGER, sender TEXT, at TEXT DEFAULT (datetime('now')));`);
  const stmt = (sql: string, a: unknown[] = []): any => ({
    bind: (...x: unknown[]) => stmt(sql, x),
    first: async () => raw.prepare(sql).get(...(a as never[])) ?? null,
    all: async () => ({ results: raw.prepare(sql).all(...(a as never[])) }),
    run: async () => { const r = raw.prepare(sql).run(...(a as never[])); return { meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
  });
  return { db: { prepare: (s: string) => stmt(s) } as never, raw };
}
const CF = (s: string) => `i=1; mx.cloudflare.net; ${s}`;
function letter(o: { env: string; hdrFrom?: string; ar?: string; arc?: string; replyTo?: string; body?: string }) {
  const lines = [`From: ${o.hdrFrom ?? o.env}`, 'To: hello@vaxogroup.com', 'Subject: hello', ...(o.replyTo ? [`Reply-To: ${o.replyTo}`] : []), 'Content-Type: text/plain', '', o.body ?? 'please send me my project files'];
  const h = new Headers(); if (o.ar) h.set('Authentication-Results', o.ar); if (o.arc) h.set('ARC-Authentication-Results', o.arc);
  return { from: o.env, to: 'hello@vaxogroup.com', headers: h, setReject() {}, raw: new Response(lines.join('\r\n')).body! } as never;
}
const run = async (db: never, l: never) => { added.length = 0; await handleEmail(db, l, async () => {}, () => {}); return added[0]?.lead; };

function seed() {
  const t = d1();
  t.raw.exec(`INSERT INTO clients VALUES (7, 'ann@shop.com', '2026-12-01');
    INSERT INTO leads (id, mode, name, contact, email_addr, client_id) VALUES (1, 'email', 'Ann', 'ann@shop.com', 'ann@shop.com', NULL);
    INSERT INTO leads (id, mode, name, contact, email_addr, client_id) VALUES (2, 'request', 'Bob form', 'bob@corp.com', 'bob@corp.com', NULL);
    INSERT INTO leads (id, mode, name, contact, email_addr, client_id) VALUES (3, 'request', 'Ann account', 'ann@shop.com', 'ann@shop.com', 7);`);
  return t;
}

describe('inbound mail: spoofing cannot reach another person’s project (10.12)', () => {
  it('verified sender with a confirmed address joins their own latest project', async () => {
    const { db } = seed();
    expect(await run(db, letter({ env: 'ann@shop.com', ar: CF('dkim=pass header.d=shop.com; dmarc=pass header.from=shop.com') }))).toBe(3);
  });
  it('forged From with no pass → new project, never the victim’s', async () => {
    const { db } = seed();
    const id = await run(db, letter({ env: 'ann@shop.com', ar: CF('spf=fail smtp.mailfrom=ann@shop.com; dkim=none; dmarc=fail header.from=shop.com') }));
    expect(id).toBeGreaterThan(3);
  });
  it('envelope of the attacker (passes for evil.com) + visible From of the victim → new project', async () => {
    const { db } = seed();
    expect(await run(db, letter({ env: 'x@evil.com', hdrFrom: 'ann@shop.com', ar: CF('spf=pass smtp.mailfrom=x@evil.com; dkim=pass header.d=evil.com') }))).toBeGreaterThan(3);
  });
  it('visible From differs from a verified envelope sender → not trusted, new project', async () => {
    const { db } = seed();
    expect(await run(db, letter({ env: 'ann@shop.com', hdrFrom: 'boss@shop.com', ar: CF('spf=pass smtp.mailfrom=ann@shop.com') }))).toBeGreaterThan(3);
  });
  it('Reply-To pointing to the attacker does not change where replies go (stored address only)', async () => {
    const { db, raw } = seed();
    const id = await run(db, letter({ env: 'ann@shop.com', replyTo: 'thief@evil.com', ar: CF('dkim=pass header.d=shop.com') }));
    expect(id).toBe(3);
    expect((raw.prepare('SELECT email_addr FROM leads WHERE id = 3').get() as { email_addr: string }).email_addr).toBe('ann@shop.com');
  });
  it('a real, DKIM-verified sender whose address was only TYPED into a form does not get into that form’s project', async () => {
    const { db } = seed();
    expect(await run(db, letter({ env: 'bob@corp.com', ar: CF('dkim=pass header.d=corp.com; dmarc=pass header.from=corp.com') }))).toBeGreaterThan(3);
  });
  it('ARC / Authentication-Results written by the sender inside the letter are ignored', async () => {
    const { db } = seed();
    const fake = 'i=1; mx.cloudflare.net; dkim=pass header.d=shop.com';
    expect(await run(db, letter({ env: 'ann@shop.com', ar: CF('dkim=none; spf=softfail smtp.mailfrom=ann@shop.com') + ', ' + fake, arc: CF('dkim=none') + ', ' + fake }))).toBeGreaterThan(3);
  });
  it('a forwarded letter (SRS envelope of the forwarder) is not bound to the original author', async () => {
    const { db } = seed();
    expect(await run(db, letter({ env: 'srs0=abc=xy=shop.com=ann@forwarder.net', hdrFrom: 'ann@shop.com', ar: CF('spf=pass smtp.mailfrom=srs0=abc=xy=shop.com=ann@forwarder.net') }))).toBeGreaterThan(3);
  });
});
