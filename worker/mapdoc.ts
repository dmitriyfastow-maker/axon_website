// Maps on the Canvas (08.12, Dmitry: «как Google Карты: выделять диапазоны и объекты на карте с пометками — многие так
// работают под разные задачи»). Vax writes a small JSON between [[MAP: title]] and [[/MAP]]; here it becomes a live map
// page (v2: MapLibre + OpenFreeMap, satellite layer, place cards, add your own points, directions / Google Maps). Places can be given
// by coordinates or just by address: the page finds the address itself (OpenStreetMap Nominatim, one request a second).

// 08.12 fix: the body ends at [[/MAP]], or at the next marker ([[DOC:…]], [[APP:…]]) when the model forgot to close it —
// before, an unclosed map swallowed the document after it and both were lost (Ireland trip: «карта на холсте», nothing there).
import { mapShell } from '../src/scripts/mapshell.js';

export const MAP_RE = /\[\[MAP:\s*([^\]]{1,120})\]\]([\s\S]*?)(?:\[\[\/MAP\]\]|(?=\[\[(?:DOC|APP|MAP):)|$)/i;

/** The first balanced {…} in the text (quotes respected), so chatter around the JSON does not break it. A JSON that was
 *  cut off (the model ran out of tokens on a 20-place trip) is repaired: cut back to the last complete item and closed. */
function firstObject(t: string): string | null {
  const a = t.indexOf('{'); if (a < 0) return null;
  const stack: string[] = []; let str = false, esc = false, safe = -1, safeStack: string[] = [];
  for (let i = a; i < t.length; i++) {
    const c = t[i];
    if (str) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') str = false; continue; }
    if (c === '"') str = true;
    else if (c === '{' || c === '[') stack.push(c === '{' ? '}' : ']');
    else if (c === '}' || c === ']') {
      stack.pop();
      if (!stack.length) return t.slice(a, i + 1);
      if (c === '}' && stack[stack.length - 1] === ']') { safe = i + 1; safeStack = [...stack]; } // an item of an array is complete
    }
  }
  return safe > 0 ? t.slice(a, safe) + safeStack.reverse().join('') : null;
}

type P = { lat?: number; lng?: number; q?: string; label?: string; note?: string; color?: string; icon?: string };
export type MapSpec = {
  center?: [number, number] | string; zoom?: number;
  markers?: P[];
  areas?: (P & { radius_m?: number; points?: ([number, number] | string)[] })[];
  routes?: { label?: string; color?: string; points: ([number, number] | string)[] }[];
};


export function parseMap(body: string): MapSpec | null {
  const raw = firstObject(body.replace(/```(?:json)?/gi, '')) ?? '';
  // models leave trailing commas and // notes in JSON
  const fixed = raw.replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1');
  try { const j = JSON.parse(fixed) as MapSpec; return j && typeof j === 'object' && (j.markers?.length || j.areas?.length || j.routes?.length || j.center) ? j : null; } catch { return null; }
}

/** v3 (08.12, Dmitry: «карта сырая — нет маршрутов как в ChatGPT»): the page is a shell with the data; the map app
 *  itself (routes along roads with km and time, car / walk / bike, search, reorder, satellite, 3D) is /map/app.js. */
export function mapHtml(title: string, spec: MapSpec, lang = 'en'): string {
  return mapShell(title, spec, lang);
}
