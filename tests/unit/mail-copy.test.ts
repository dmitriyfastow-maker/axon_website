// 16.12: a letter from a no-reply sender is not kept in the HQ — its copy must reach the team's Gmail instead of vanishing.
import { describe, it, expect, vi } from 'vitest';
import { handleEmail, keepCopy, TEAM_INBOX } from '../../worker/mail';
const letter = (from: string, headers: Record<string, string> = {}) => ({ from, to: 'hello@vaxogroup.com', raw: new ReadableStream(), headers: new Headers(headers), setReject() {}, forward: vi.fn(async () => ({})) });
describe('copies of letters the HQ does not keep', () => {
  it('no-reply, auto-generated and list letters are forwarded', async () => {
    for (const l of [letter('noreply@payproglobal.com'), letter('a@freemius.com', { 'Auto-Submitted': 'auto-generated' }), letter('a@b.com', { Precedence: 'bulk' })]) {
      await handleEmail({} as never, l as never, async () => {}, () => {});
      expect(l.forward).toHaveBeenCalledWith(TEAM_INBOX);
    }
  });
  it('bounces are not, and a failed forward does not break the mail', async () => {
    const b = letter('mailer-daemon@x.com'); expect(await keepCopy(b as never)).toBe(false); expect(b.forward).not.toHaveBeenCalled();
    const f = letter('noreply@x.com'); f.forward = vi.fn(async () => { throw new Error('no'); }); expect(await keepCopy(f as never)).toBe(false);
  });
});
