import { describe, expect, it } from 'vitest';
import { RES } from '../../worker/usage';
describe('Cloudflare resources', () => {
  it('included amounts and prices match the Cloudflare docs checked 27.11', () => {
    expect(RES.wf_steps.included).toBe(500000);
    expect(RES.wf_steps.usdPer / RES.wf_steps.per * 100000).toBeCloseTo(0.8);
    expect(RES.browser_ms.included).toBe(10 * 3600e3);
    expect(RES.browser_ms.usdPer).toBe(0.09);
  });
});
