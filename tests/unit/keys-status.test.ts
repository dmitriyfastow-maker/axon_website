import { describe, expect, it } from 'vitest';
import { keyEnv, keyStatus } from '../../worker/keys';

describe('HQ «Ключи и подключения» (03.12)', () => {
  it('a key in server secrets counts as connected — the owner is not asked to paste it again', () => {
    const rows = keyStatus({}, { GEMINI_API_KEY: 'AIza-secret', ANTHROPIC_KEY_TEST: 'sk-ant-x' });
    const g = rows.find((r) => r.id === 'gemini')!;
    expect(g).toMatchObject({ connected: true, source: 'secret', needed: false });
    expect(rows.find((r) => r.id === 'claude-test')).toMatchObject({ connected: true, source: 'secret' });
  });
  it('a key pasted in the HQ shows its date; a missing needed key is flagged', () => {
    const rows = keyStatus({ anthropic_key: 'sealed', anthropic_key_at: '2026-11-16T10:00:00Z' }, {});
    expect(rows.find((r) => r.id === 'claude')).toMatchObject({ connected: true, source: 'hq', at: '2026-11-16T10:00:00Z', needed: false });
    expect(rows.find((r) => r.id === 'gemini')).toMatchObject({ connected: false, needed: true });
    expect(rows.find((r) => r.id === 'creem')).toMatchObject({ connected: false, needed: false });
  });
  it('never returns key values', () => {
    const rows = keyStatus({ gemini_key: 'SEALED-VALUE' }, { ANTHROPIC_API_KEY: 'sk-ant-SECRET', TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: 'c' });
    const txt = JSON.stringify(rows);
    expect(txt).not.toContain('SECRET');
    expect(txt).not.toContain('SEALED-VALUE');
  });
  it('keyEnv passes only the known names', () => {
    expect(Object.keys(keyEnv({ GEMINI_API_KEY: 'a', LEADS: {}, ADMIN_TOKEN: 'x' }))).not.toContain('ADMIN_TOKEN');
  });
});
