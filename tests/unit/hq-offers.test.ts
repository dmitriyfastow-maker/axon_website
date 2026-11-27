import { describe, it, expect } from 'vitest';
import { hqOffers } from '../../worker/admin';

describe('HQ block 3: offers', () => {
  it('offers only switched-off safe settings, at most 3', () => {
    expect(hqOffers({ digest: '0', auto_qc: '0', vax_learn: '0' }).map((o) => o.id)).toEqual(['digest', 'auto_qc', 'vax_learn']);
    expect(hqOffers({ digest: '1' })).toEqual([]);
  });
  it('«Нет» hides an offer for 14 days', () => {
    const now = new Date().toISOString();
    const old = new Date(Date.now() - 15 * 864e5).toISOString();
    expect(hqOffers({ digest: '0', hq_offer_no: JSON.stringify({ digest: now }) })).toEqual([]);
    expect(hqOffers({ digest: '0', hq_offer_no: JSON.stringify({ digest: old }) }).length).toBe(1);
  });
  it('never offers money, prices or messages to people', () => {
    expect(hqOffers({ digest: '0', auto_qc: '0', vax_learn: '0', ai_manager: '0', email_replies: '0', auto_publish: '0' }).map((o) => o.id)).not.toContain('ai_manager');
  });
});
