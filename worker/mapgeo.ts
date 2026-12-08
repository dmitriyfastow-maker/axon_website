// Addresses on Vax's maps are found on the server once, when the map is made (08.12: the public geocoder Photon went
// down for minutes and maps stood empty, «Ищу места на карте…»). Every found place is kept in geo_cache, so the same
// place is instant next time; the page then gets coordinates and never waits for a geocoder. What is not found here
// is still looked up by the page itself (Photon → Nominatim), so nothing is lost.
import type { DB } from './partner.js';
import { mapShell } from '../src/scripts/mapshell.js';

type LL = [number, number]; // [lat, lng]
const UA = 'VaxoMaps/1.0 (+https://vaxogroup.com)';

async function withTimeout<T>(p: (s: AbortSignal) => Promise<T>, ms: number): Promise<T | null> {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try { return await p(c.signal); } catch { return null; } finally { clearTimeout(t); }
}
const photon = (q: string) => withTimeout(async (signal) => {
  const r = await fetch('https://photon.komoot.io/api/?limit=1&q=' + encodeURIComponent(q), { signal, headers: { 'User-Agent': UA } });
  const f = ((await r.json()) as any)?.features?.[0]; return f ? [f.geometry.coordinates[1], f.geometry.coordinates[0]] as LL : null;
}, 2500);
const nominatim = (q: string) => withTimeout(async (signal) => {
  const r = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' + encodeURIComponent(q), { signal, headers: { 'User-Agent': UA, 'Accept-Language': 'en' } });
  const n = ((await r.json()) as any)?.[0]; return n ? [+n.lat, +n.lon] as LL : null;
}, 3500);

/** «Name, street, town, region, Country» → the line itself, «Name, Country», «Name, town, Country». */
export function variants(q: string): string[] {
  const p = q.split(',').map((x) => x.trim()).filter(Boolean), out = [p.join(', ')];
  if (p.length > 2) { out.push(p[0] + ', ' + p[p.length - 1]); out.push(p[0] + ', ' + p[p.length - 2] + ', ' + p[p.length - 1]); }
  return [...new Set(out)];
}
const near = (a: LL, b: LL) => { const r = Math.PI / 180, x = (b[1] - a[1]) * r * Math.cos(((a[0] + b[0]) / 2) * r), y = (b[0] - a[0]) * r; return Math.sqrt(x * x + y * y) * 6371; };

export async function geocodeAll(db: DB, qs: string[], budgetMs = 8000): Promise<Map<string, LL>> {
  const out = new Map<string, LL>(), key = (q: string) => q.trim().toLowerCase().slice(0, 300);
  const uniq = [...new Set(qs.map(key))].filter(Boolean).slice(0, 40);
  await db.prepare('CREATE TABLE IF NOT EXISTS geo_cache (q TEXT PRIMARY KEY, lat REAL, lng REAL, at TEXT NOT NULL DEFAULT (datetime(\'now\')))').run().catch(() => {});
  for (const q of uniq) {
    const r = await db.prepare('SELECT lat, lng FROM geo_cache WHERE q = ?').bind(q).first<{ lat: number; lng: number }>().catch(() => null);
    if (r) out.set(q, [r.lat, r.lng]);
  }
  const miss = uniq.filter((q) => !out.has(q));
  // Photon: all at once (it is fast when it is up); Nominatim: one a second, at most 4 (its usage policy)
  const ph = await Promise.all(miss.map((q) => photon(q)));
  const left: string[] = [];
  miss.forEach((q, i) => { if (ph[i]) out.set(q, ph[i]!); else left.push(q); });
  // Nominatim misses long model-made addresses («Baily Lighthouse, Howth Head, Howth, Dublin, Ireland» → nothing) but finds
  // the short form («Baily Lighthouse, Ireland»): try the full line, then name + country, then name + town. One request a
  // second (its usage policy), within a time budget so the page is never kept waiting.
  const t0 = Date.now();
  for (const q of left) {
    for (const v of variants(q)) {
      if (Date.now() - t0 > budgetMs) break;
      const n = await nominatim(v); await new Promise((r) => setTimeout(r, 1050));
      if (n) { out.set(q, n); break; }
    }
    if (Date.now() - t0 > budgetMs) break;
  }
  for (const q of miss) { const v = out.get(q); if (v) await db.prepare('INSERT OR REPLACE INTO geo_cache (q, lat, lng) VALUES (?, ?, ?)').bind(q, v[0], v[1]).run().catch(() => {}); }
  return out;
}

/** A map page made by Vax → the same page with coordinates filled in. The model's own coordinates for a place stay when
 *  the address was not found; a found address wins when it is within 60 km of them (or the model gave none). */
export async function geoMapBody(db: DB, body: string, lang: string): Promise<string> {
  const m = body.match(/var SPEC=([\s\S]*?),TITLE=("(?:[^"\\]|\\.)*")/); if (!m) return body;
  const spec = JSON.parse(m[1]), title = JSON.parse(m[2]);
  const qs: string[] = [];
  const isStr = (x: unknown): x is string => typeof x === 'string';
  for (const p of [...(spec.markers || []), ...(spec.areas || [])]) if (p?.q) qs.push(p.q);
  for (const a of spec.areas || []) for (const x of a.points || []) if (isStr(x)) qs.push(x);
  for (const r of spec.routes || []) for (const x of r.points || []) if (isStr(x)) qs.push(x);
  if (isStr(spec.center)) qs.push(spec.center);
  if (!qs.length) return body;
  const got = await geocodeAll(db, qs, 15000), k = (q: string) => q.trim().toLowerCase().slice(0, 300);
  const fix = (p: any) => {
    if (!p?.q) return; const g = got.get(k(p.q)); if (!g) return;
    const has = typeof p.lat === 'number' && typeof p.lng === 'number';
    if (!has || near([p.lat, p.lng], g) < 60) { p.lat = g[0]; p.lng = g[1]; }
  };
  (spec.markers || []).forEach(fix); (spec.areas || []).forEach(fix);
  const pts = (arr: unknown[]) => arr.map((x) => (isStr(x) && got.get(k(x)) ? got.get(k(x)) : x));
  for (const a of spec.areas || []) if (a.points) a.points = pts(a.points);
  for (const r of spec.routes || []) if (r.points) r.points = pts(r.points);
  if (isStr(spec.center) && got.get(k(spec.center))) spec.center = got.get(k(spec.center));
  return mapShell(title, spec, lang);
}

// ---------- Place cards with a photo, like ChatGPT's map answers (08.12, Дмитрий: «сделай всё идентично»)
// Free and licence-clean: the Wikipedia article next to the place (geosearch around its point, the title closest to the
// place's name) gives a photo (Wikimedia Commons thumbnail), a one-line description and a link. Cached per place.
export type PlaceInfo = { img?: string; desc?: string; wiki?: string };
const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();
/** How much two names share (0…1): words of the place name found in the article title. Unit-tested. */
export function nameScore(place: string, title: string): number {
  const a = norm(place).split(' ').filter((w) => w.length > 2), b = ' ' + norm(title.replace(/\([^)]*\)/g, ' ')) + ' ';
  if (!a.length) return 0;
  return a.filter((w) => b.includes(' ' + w + ' ') || b.includes(' ' + w.slice(0, Math.max(4, w.length - 2)))).length / a.length;
}
async function wikiNear(lang: string, names: string[], lat: number, lng: number): Promise<PlaceInfo | null> {
  const u = `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&generator=geosearch&ggscoord=${lat}|${lng}&ggsradius=1500&ggslimit=12&prop=pageimages|description|coordinates&piprop=thumbnail&pithumbsize=480&origin=*`;
  const d = await withTimeout(async (signal) => (await fetch(u, { signal, headers: { 'User-Agent': UA } })).json() as Promise<any>, 3000);
  const pages: any[] = Object.values(d?.query?.pages || {});
  if (!pages.length) return null;
  let best: any = null, bs = 0;
  for (const p of pages) {
    const c = p.coordinates?.[0]; const dist = c ? near([lat, lng], [c.lat, c.lon]) : 9;
    const sc = Math.max(...names.map((n) => nameScore(n, p.title))) - dist / 10;
    if (sc > bs) { bs = sc; best = p; }
  }
  if (!best || bs < 0.5) return null;
  return { img: best.thumbnail?.source, desc: best.description, wiki: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(String(best.title).replace(/ /g, '_'))}` };
}
export async function placeInfo(db: DB, items: { name: string; alt?: string; lat: number; lng: number }[], lang: string): Promise<(PlaceInfo | null)[]> {
  await db.prepare(`CREATE TABLE IF NOT EXISTS geo_info (k TEXT PRIMARY KEY, v TEXT, at TEXT NOT NULL DEFAULT (datetime('now')))`).run().catch(() => {});
  const wl = lang === 'ua' ? 'uk' : lang === 'ru' ? 'ru' : 'en';
  return Promise.all(items.slice(0, 30).map(async (it) => {
    if (!it?.name || typeof it.lat !== 'number' || typeof it.lng !== 'number') return null;
    const names = [it.name, typeof it.alt === 'string' ? it.alt.split(',')[0] : ''].filter((x) => x && x.length < 120);
    const k = `v2|${wl}|${norm(names.join(' ')).slice(0, 160)}|${it.lat.toFixed(3)},${it.lng.toFixed(3)}`;
    const c = await db.prepare('SELECT v FROM geo_info WHERE k = ?').bind(k).first<{ v: string }>().catch(() => null);
    if (c) return c.v ? (JSON.parse(c.v) as PlaceInfo) : null;
    // the page's language first (Russian description for a Russian chat), English as the richer fallback for the photo
    // names to match: the label in the chat's language and the first part of the model's (usually English) address
    let r = await wikiNear(wl, names, it.lat, it.lng);
    // English Wikipedia has the photo more often; its English description is not shown in a Russian / Ukrainian chat
    if ((!r || !r.img) && wl !== 'en') { const e = await wikiNear('en', names, it.lat, it.lng); if (e) r = { img: r?.img || e.img, desc: r?.desc, wiki: r?.wiki || e.wiki }; }
    await db.prepare('INSERT OR REPLACE INTO geo_info (k, v) VALUES (?, ?)').bind(k, r ? JSON.stringify(r) : '').run().catch(() => {});
    return r;
  }));
}
