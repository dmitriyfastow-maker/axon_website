/* EU AI Act art. 50(2): pictures our AI makes must carry a machine-readable "made by AI" mark (deadline 2.12.2026 for
   systems released before 2.08.2026). We embed the IPTC standard that Google, Meta, Adobe and others read:
   XMP Iptc4xmpExt:DigitalSourceType = trainedAlgorithmicMedia, plus a plain JPEG comment. No signing keys needed.
   A full C2PA manifest (signed) is a later step: it needs a certificate. Idempotent: an already marked picture is left alone. */
const XMP_HEAD = 'http://ns.adobe.com/xap/1.0/\0';
export const AI_SOURCE = 'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia';
const COMMENT = 'AI-generated image (VAXO, FLUX.1 schnell). EU AI Act art. 50(2).';

function xmp(): string {
  return `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/" Iptc4xmpExt:DigitalSourceType="${AI_SOURCE}" xmp:CreatorTool="VAXO AI (FLUX.1 schnell)" photoshop:Credit="Made with AI"><dc:description><rdf:Alt><rdf:li xml:lang="x-default">AI-generated image</rdf:li></rdf:Alt></dc:description></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="r"?>`;
}

function segment(marker: number, body: Uint8Array): Uint8Array {
  const n = body.length + 2;
  const out = new Uint8Array(n + 2);
  out[0] = 0xff; out[1] = marker; out[2] = n >> 8; out[3] = n & 0xff;
  out.set(body, 4);
  return out;
}

export function isAiMarked(jpg: Uint8Array): boolean {
  const head = new TextDecoder('latin1').decode(jpg.subarray(0, Math.min(jpg.length, 8192)));
  return head.includes('trainedAlgorithmicMedia');
}

/** Adds the AI mark to a JPEG. Anything that is not a JPEG comes back unchanged. */
export function markJpeg(jpg: Uint8Array): Uint8Array {
  if (jpg.length < 4 || jpg[0] !== 0xff || jpg[1] !== 0xd8 || isAiMarked(jpg)) return jpg;
  const enc = new TextEncoder();
  const app1 = segment(0xe1, enc.encode(XMP_HEAD + xmp()));
  const com = segment(0xfe, enc.encode(COMMENT));
  // Keep JFIF (APP0) first if present, as readers expect; our segments go right after it.
  let at = 2;
  if (jpg[2] === 0xff && jpg[3] === 0xe0 && jpg.length > 6) at = 4 + ((jpg[4] << 8) | jpg[5]);
  if (at > jpg.length) at = 2;
  const out = new Uint8Array(jpg.length + app1.length + com.length);
  out.set(jpg.subarray(0, at), 0);
  out.set(app1, at);
  out.set(com, at + app1.length);
  out.set(jpg.subarray(at), at + app1.length + com.length);
  return out;
}

export function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64), buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf;
}

export function bytesToB64(buf: Uint8Array): string {
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Base64 JPEG in → marked base64 JPEG out. Never throws: on any problem the original comes back. */
export function markB64(b64: string): string {
  try { return bytesToB64(markJpeg(b64ToBytes(b64))); } catch { return b64; }
}
