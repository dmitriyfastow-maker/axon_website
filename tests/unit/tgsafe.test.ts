import { describe, expect, it } from 'vitest';
import { scrub, tgSafe } from '../../worker/tgsafe';

// 10.12 owner rule: Telegram gets signals only — no names, contacts, message text, payment data, keys.
describe('tgSafe', () => {
  const PII = ['Ivan Petrenko', 'ivan@example.com', '+380 93 625 34 19', 'хочу сайт для салона', 'sk-ant-api03-abcdefghijklmnop'];
  const cases = [
    `🆕 #42 Ivan Petrenko (ivan@example.com) написал на почту: хочу сайт для салона`,
    `💬 #42 Ivan Petrenko (Telegram): хочу сайт для салона, мой номер +380 93 625 34 19`,
    `⭐ Отзыв ★★★★★ от #42 Ivan Petrenko: хочу сайт для салона`,
    `👤 Новый кабинет клиента: Ivan Petrenko ivan@example.com`,
    `🧾 #42 Ivan Petrenko оформил заказ в чате: хочу сайт для салона · цена: $300`,
    `⚠️ #42 Ivan Petrenko: client has been waiting for a reply over 24 h.`,
    `🔥 Demo opened: Ivan Petrenko\n«хочу сайт для салона»`,
    `🛡 Нужно ваше решение: партнёр #7, письмо ivan@example.com. Ключ sk-ant-api03-abcdefghijklmnop`,
    `🎬 Задача в производство из Workspace: «хочу сайт для салона» — ivan@example.com`,
    `Без эмодзи: Ivan Petrenko ivan@example.com +380 93 625 34 19`,
  ];
  for (const c of cases) it(`no personal data: ${c.slice(0, 30)}`, () => {
    const out = tgSafe(c);
    for (const p of PII) expect(out).not.toContain(p);
  });
  it('keeps the lead number and money so the owner knows what to open', () => {
    const out = tgSafe(`🧾 #42 Ivan Petrenko оформил заказ в чате: сайт · цена: $300`);
    expect(out).toContain('#42');
    expect(out).toContain('$300');
    expect(out).toContain('Штаб');
  });
  it('system alerts stay readable, contacts and secrets scrubbed', () => {
    const out = tgSafe('🛡 VAXO сама нашла 1 проблем(ы):\n🔴 Секрет SEAL_KEY отсутствует, письмо от a@b.io, ключ AIzaSyA1234567890abcdefghijk');
    expect(out).toContain('SEAL_KEY отсутствует');
    expect(out).not.toContain('a@b.io');
    expect(out).not.toContain('AIzaSyA1234567890abcdefghijk');
  });
  it('links lose their query (tokens), amounts and dates survive the phone filter', () => {
    expect(scrub('https://vaxogroup.com/fin/?code=abc123 итог 1 234,50 $ за 2026-12-10')).toBe('https://vaxogroup.com/fin/ итог 1 234,50 $ за 2026-12-10');
  });
});

// System messages are kept as written, so the senders themselves must not put a person in them.
import { readFileSync } from 'node:fs';
describe('system senders carry no names', () => {
  it('partner guard sends only the partner number', () => {
    const src = readFileSync('worker/partnerguard.ts', 'utf8');
    expect(src).not.toMatch(/SELECT name, email FROM partners WHERE id = \?'\)\.bind\(id\)/);
    expect(src).toContain('const who = `#${id}`');
  });
  it('the price card sent to Telegram has no brief or client words', () => {
    const src = readFileSync('worker/aimanager.ts', 'utf8');
    expect(src).toMatch(/ownerButtons\(tgCard/);
    expect(src).not.toMatch(/ownerButtons\(card/);
  });
});
