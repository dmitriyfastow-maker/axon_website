import { describe, expect, it } from 'vitest';
import { AI_SOURCE, b64ToBytes, bytesToB64, isAiMarked, markB64, markJpeg } from '../../worker/aimark';

// Minimal JPEG: SOI, APP0 JFIF (16 bytes), EOI.
const jfif = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);

describe('AI mark (AI Act 50(2))', () => {
  it('adds IPTC trainedAlgorithmicMedia after JFIF and keeps the picture intact', () => {
    const out = markJpeg(jfif);
    expect(isAiMarked(out)).toBe(true);
    expect(new TextDecoder('latin1').decode(out)).toContain(AI_SOURCE);
    expect([...out.subarray(0, 20)]).toEqual([...jfif.subarray(0, 20)]); // SOI + APP0 untouched
    expect(out[20]).toBe(0xff); expect(out[21]).toBe(0xe1); // our APP1 XMP next
    const len = (out[22] << 8) | out[23];
    expect(out[20 + 2 + len]).toBe(0xff); expect(out[20 + 3 + len]).toBe(0xfe); // then the comment
    expect([...out.subarray(-2)]).toEqual([0xff, 0xd9]);
  });
  it('is idempotent and leaves non-JPEG alone', () => {
    const once = markJpeg(jfif);
    expect(markJpeg(once).length).toBe(once.length);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    expect(markJpeg(png)).toBe(png);
  });
  it('base64 round trip and never throws on junk', () => {
    expect(isAiMarked(b64ToBytes(markB64(bytesToB64(jfif))))).toBe(true);
    expect(markB64('%%%not base64')).toBe('%%%not base64');
  });
});
