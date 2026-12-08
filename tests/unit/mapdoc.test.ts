import { describe, it, expect } from 'vitest';
import { parseMap, mapHtml } from '../../worker/mapdoc';
import { shapeReply } from '../../worker/workspace';

describe('maps on the canvas', () => {
  it('reads the JSON a model writes, with or without a code fence', () => {
    expect(parseMap('```json\n{"markers":[{"q":"Kyiv","label":"A"}]}\n```')?.markers?.length).toBe(1);
    expect(parseMap('not json')).toBeNull();
    expect(parseMap('{}')).toBeNull();
  });
  it('a [[MAP]] reply becomes a live map page on the Canvas', () => {
    const r = shapeReply('Here is the map.\n[[MAP: Coffee spots]]{"markers":[{"lat":50.45,"lng":30.52,"label":"Grain"}]}[[/MAP]]', 'chat', 'show coffee shops on a map', 'en');
    expect(r.doc?.app).toBe(true);
    expect(r.doc?.body).toContain('maplibre');
    expect(r.reply).not.toContain('[[MAP');
  });
  it('a label cannot break out of the script', () => {
    expect(mapHtml('x', { markers: [{ lat: 1, lng: 2, label: '</script><img src=x onerror=alert(1)>' }] }, 'en')).not.toContain('</script><img');
  });
});
