// 14.12: cold vendor pitches to hello@ must not get an automatic Vax reply; real client letters must.
import { describe, it, expect, vi } from 'vitest';
vi.mock('../../worker/deals.js', () => ({ logEvent: async () => {} }));
vi.mock('../../worker/rooms.js', () => ({ addMessage: async () => {}, newRoom: () => 'r' }));
vi.mock('../../worker/autopilot.js', () => ({ settings: async () => ({}) }));
const { isColdPitch } = await import('../../worker/mail');

describe('isColdPitch', () => {
  it('catches extension-promotion pitches', () => {
    for (const t of [
      'Chrome extension promotion suggestions\n\nGreetings. I came across your extension named Vax',
      'We are a team with a proven track record of 150+ promoted extensions and apps',
      'First reviews for Vax — your first weeks on the Chrome Web Store set your ranking',
      'Are you open to getting more users for your extension? I can promote your extension',
      'We offer guest posts and backlinks for vaxogroup.com',
    ]) expect(isColdPitch(t)).toBe(true);
  });
  it('lets real clients through', () => {
    for (const t of [
      'Hi, I need a website for my bakery, can you build it?',
      'Please refund my order from yesterday',
      'Hello, I came across your website and I want my shop on Vaxo — I need help',
      'Привет, хочу сайт для салона красоты',
    ]) expect(isColdPitch(t)).toBe(false);
  });
});
