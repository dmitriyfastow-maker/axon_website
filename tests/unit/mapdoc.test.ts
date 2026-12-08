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
  it('an unclosed map before a document keeps both (Ireland trip, 08.12)', () => {
    const r = shapeReply('Маршрут готов.\n[[MAP: Ирландия]]\n```json\n{"markers":[{"q":"Dublin, Ireland","label":"Дублин",},],}\n```\n[[DOC: План по дням]]\n| День | Где |\n|---|---|\n| 1 | Дублин |\n[[/DOC]]', 'deep', 'Проложи маршрут по Ирландии на карте', 'ru');
    expect(r.doc?.body).toContain('maplibre');
    expect(r.reply).toContain('План по дням');
    expect(r.reply).toContain('| 1 | Дублин |');
    expect(r.reply).not.toContain('[[');
  });
  it('a map JSON cut off mid-way keeps the complete places', () => {
    const j = parseMap('{"markers":[{"q":"Dublin","label":"A"},{"q":"Cork","label":"B"},{"q":"Gal');
    expect(j?.markers?.length).toBe(2);
  });
});
