import { describe, expect, it } from 'vitest';
import { usageUsd, livePrompt } from '../../worker/live';

describe('live mode', () => {
  it('prices a turn by modality', () => {
    const usd = usageUsd({ promptTokensDetails: [{ modality: 'AUDIO', tokenCount: 1_000_000 }, { modality: 'TEXT', tokenCount: 1_000_000 }], responseTokensDetails: [{ modality: 'AUDIO', tokenCount: 1_000_000 }] });
    expect(usd).toBeCloseTo(3 + 0.5 + 12, 5);
  });
  it('unknown details fall back to the dearer audio rate', () => {
    expect(usageUsd({ promptTokenCount: 1_000_000, responseTokenCount: 0 })).toBeCloseTo(3, 5);
  });
  it('a minute of talk costs cents, not dollars', () => {
    // ~25 audio tokens/s each way + 258 tokens per camera frame each second
    const usd = usageUsd({ promptTokensDetails: [{ modality: 'AUDIO', tokenCount: 1500 }, { modality: 'IMAGE', tokenCount: 15480 }], responseTokensDetails: [{ modality: 'AUDIO', tokenCount: 1500 }] });
    expect(usd).toBeLessThan(0.1);
  });
  it('the prompt keeps the safety lines', () => {
    const p = livePrompt('ru', 'Ann', '', true);
    expect(p).toMatch(/Russian/);
    expect(p).toMatch(/never identify who a real person is/);
    expect(p).toMatch(/masculine form/);
    expect(livePrompt('ru', '', '', false, true)).toMatch(/feminine form \(готова/);
    expect(livePrompt('en', '', '', false)).not.toMatch(/masculine/);
  });
});
