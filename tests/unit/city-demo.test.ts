import { describe, it, expect } from 'vitest';
import { demoCity, addDemoLead, loadDemoLeads } from '../../src/scripts/city-demo';

const mem = () => { const m: Record<string, string> = {}; return { getItem: (k: string) => m[k] ?? null, setItem: (k: string, v: string) => { m[k] = v; } }; };

describe('live demo leads', () => {
  it('a lead adds an office, turns CRM orange and lights the first-lead sign', () => {
    const s = mem();
    const leads = addDemoLead('shop', 'Аня <b>', 'фикус', s);
    expect(leads[0].name).toBe('Аня  b'.replace('  ', ' '));
    const d = demoCity('ru', 'shop', leads).data;
    expect(d.city.some((c: any) => c.title.includes('Аня') && c.st === 'warn')).toBe(true);
    expect(d.biz[0].objs.find((o: any) => o.kind === 'crm').st).toBe('warn');
    expect(d.biz[0].ach.lead).toBe(true);
    expect(demoCity('ru', 'shop').data.biz[0].ach.lead).toBe(false);
  });
  it('clears on a new day and keeps at most 5', () => {
    const s = mem();
    for (let i = 0; i < 7; i++) addDemoLead('salon', 'n' + i, '', s);
    expect(loadDemoLeads(s)).toHaveLength(5);
    s.setItem('vaxo-demo-leads', JSON.stringify({ day: '2020-01-01', leads: [{ key: 'salon', name: 'x', what: '', at: '' }] }));
    expect(loadDemoLeads(s)).toHaveLength(0);
  });
});

import { ownerNotice } from '../../src/scripts/city-demo';
describe('demo city: lead from inside the district + owner notice', () => {
  it('maps district ids to business keys', () => {
    expect(demoCity('ru').keyOf[9001]).toBe('salon');
    expect(demoCity('en', 'shop').keyOf[9001]).toBe('shop');
  });
  it('builds a Telegram-style owner notice', () => {
    const n = ownerNotice('ru', 'Салон', { name: 'Анна', what: 'стрижка' });
    expect(n.title).toBe('Салон');
    expect(n.text).toContain('Новая заявка: Анна — стрижка');
    expect(ownerNotice('xx', 'Shop', { name: 'Bo', what: '' }).text.startsWith('New request: Bo.')).toBe(true);
  });
});
