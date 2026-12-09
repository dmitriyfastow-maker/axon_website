// Map page shell (v3, 08.12). The page itself is tiny: the data (places, areas, route) plus the shared map app from the
// site (/map/app.js, /map/app.css). Every map Vax ever drew loads the same app, so improvements reach old maps too;
// older v2 pages (the whole app inlined) are upgraded on the fly by upgradeMap() when a chat or the Canvas shows them.
export const MAP_ORIGIN = 'https://vaxogroup.com';
export const MAP_V = '3.8';

// 10.12: the map library (maplibre-gl 4.7.1, BSD-3) is served from our own site — faster than unpkg and no outside code;
// each file is still pinned by its hash (SRI). Old pages that point at unpkg are switched over by upgradeMap().
const ML_CSS = `<link rel="stylesheet" href="${MAP_ORIGIN}/map/vendor/maplibre-gl.css?v=4.7.1" integrity="sha384-MinO0mNliZ3vwppuPOUnGa+iq619pfMhLVUXfC4LHwSCvF9H+6P/KO4Q7qBOYV5V" crossorigin="anonymous">`;
const ML_JS = `<script src="${MAP_ORIGIN}/map/vendor/maplibre-gl.js?v=4.7.1" integrity="sha384-SYKAG6cglRMN0RVvhNeBY0r3FYKNOJtznwA0v7B5Vp9tr31xAHsZC0DqkQ/pZDmj" crossorigin="anonymous"></script>`;
const js = (v: unknown) => JSON.stringify(v).replace(/[<>&\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

export function mapShell(title: string, spec: unknown, lang = 'en'): string {
  const t = title.replace(/[<>&]/g, '');
  return `<!DOCTYPE html><html lang="${lang === 'ua' ? 'uk' : lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="vaxo-map" content="3">
<title>${t}</title>
${ML_CSS}
<link rel="stylesheet" href="${MAP_ORIGIN}/map/app.css?v=${MAP_V}">
${ML_JS}
<script>var SPEC=${js(spec)},TITLE=${js(title)},LANG=${js(lang)};</script>
</head><body><script charset="utf-8" src="${MAP_ORIGIN}/map/app.js?v=${MAP_V}"></script></body></html>`;
}

/** A v2 map page (everything inlined) → the v3 shell with the same data; v3 pages get the current app version. */
export function upgradeMap(body: string): string {
  if (!/name="vaxo-map"/.test(body)) return body;
  if (/content="3"/.test(body)) return body.replace(/(\/map\/app\.(?:js|css))\?v=[\d.]+/g, `$1?v=${MAP_V}`).replace(/(\/map\/vendor\/maplibre-gl\.(?:js|css))\?v=[\d.]+/g, '$1?v=4.7.1').replace(/<link rel="stylesheet" href="https:\/\/unpkg\.com\/maplibre-gl@4\.7\.1\/dist\/maplibre-gl\.css"[^>]*>/, ML_CSS).replace(/<script src="https:\/\/unpkg\.com\/maplibre-gl@4\.7\.1\/dist\/maplibre-gl\.js"[^>]*><\/script>/, ML_JS);
  const m = body.match(/var SPEC=([\s\S]*?),TITLE=("(?:[^"\\]|\\.)*")/);
  if (!m) return body;
  try {
    const spec = JSON.parse(m[1]), title = JSON.parse(m[2]);
    const lang = (body.match(/<html lang="(\w+)"/)?.[1] || 'en').replace('uk', 'ua');
    return mapShell(title, spec, lang);
  } catch { return body; }
}
