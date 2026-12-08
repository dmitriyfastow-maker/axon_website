// Maps on the Canvas (08.12, Dmitry: «как Google Карты: выделять диапазоны и объекты на карте с пометками — многие так
// работают под разные задачи»). Vax writes a small JSON between [[MAP: title]] and [[/MAP]]; here it becomes a live map
// page (v2: MapLibre + OpenFreeMap, satellite layer, place cards, add your own points, directions / Google Maps). Places can be given
// by coordinates or just by address: the page finds the address itself (OpenStreetMap Nominatim, one request a second).

// 08.12 fix: the body ends at [[/MAP]], or at the next marker ([[DOC:…]], [[APP:…]]) when the model forgot to close it —
// before, an unclosed map swallowed the document after it and both were lost (Ireland trip: «карта на холсте», nothing there).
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

const esc = (s: string) => s.replace(/[<>&]/g, (c) => ({ '<': '\\u003c', '>': '\\u003e', '&': '\\u0026' })[c]!);

export function parseMap(body: string): MapSpec | null {
  const raw = firstObject(body.replace(/```(?:json)?/gi, '')) ?? '';
  // models leave trailing commas and // notes in JSON
  const fixed = raw.replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1');
  try { const j = JSON.parse(fixed) as MapSpec; return j && typeof j === 'object' && (j.markers?.length || j.areas?.length || j.routes?.length || j.center) ? j : null; } catch { return null; }
}

const UI: Record<string, Record<string, string>> = {
  ru: { map: 'Карта', sat: 'Спутник', add: '＋ Точка', addH: 'Нажмите на карту — точка встанет туда', name: 'Название новой точки', gm: 'Google Карты', route: 'Маршрут', all: 'Показать всё', find: 'Ищу места на карте…', nf: 'Не нашёл на карте: ', dl: 'Скачать', places: 'мест', none: 'Места появятся здесь' },
  ua: { map: 'Мапа', sat: 'Супутник', add: '＋ Точка', addH: 'Натисніть на мапу — точка стане туди', name: 'Назва нової точки', gm: 'Google Мапи', route: 'Маршрут', all: 'Показати все', find: 'Шукаю місця на мапі…', nf: 'Не знайшов на мапі: ', dl: 'Завантажити', places: 'місць', none: 'Місця з’являться тут' },
  en: { map: 'Map', sat: 'Satellite', add: '＋ Point', addH: 'Tap the map to drop the point', name: 'New point name', gm: 'Google Maps', route: 'Directions', all: 'Show all', find: 'Finding places…', nf: 'Not found on the map: ', dl: 'Download', places: 'places', none: 'Places show up here' },
};

/** v2 (08.12, Dmitry: «карты ужасны — сделай как в ChatGPT»). OpenStreetMap's own tile servers refuse pages like ours
 *  («Access blocked»), so the map is now vector (MapLibre GL) on OpenFreeMap — free, no key, commercial use allowed —
 *  with Esri imagery for the satellite view. Like ChatGPT: a clean light map, numbered pins, a list of place cards
 *  (click a card → the map flies there, click a pin → its card), directions and Google Maps on every place.
 *  Addresses are found by Photon (komoot, OSM data, CORS-friendly), Nominatim as the fallback. */
export function mapHtml(title: string, spec: MapSpec, lang = 'en'): string {
  const t = UI[lang] || UI.en;
  return `<!DOCTYPE html><html lang="${lang === 'ua' ? 'uk' : lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="vaxo-map" content="2">
<title>${title.replace(/[<>&]/g, '')}</title>
<link rel="stylesheet" href="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css">
<script src="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js"></script>
<style>
*{box-sizing:border-box}html,body{margin:0;height:100%;font:14px/1.4 Inter,-apple-system,system-ui,sans-serif;color:#1d1d1f;background:#f4f3ef}
#w{position:relative;height:100%;display:grid;grid-template-columns:320px minmax(0,1fr);overflow:hidden}#w>*{min-width:0;min-height:0}
#m{position:relative;height:100%}
#side{display:flex;flex-direction:column;min-height:0;background:#fff;border-right:1px solid #e7e5df}
#hd{padding:14px 16px 10px;border-bottom:1px solid #f0eee8}#hd h1{font-size:16px;margin:0}#hd small{color:#8a8780}
#list{flex:1;overflow:auto;padding:8px}
.card{display:grid;grid-template-columns:28px 1fr;gap:10px;padding:10px;border-radius:14px;cursor:pointer;border:1px solid transparent;transition:background .15s,border-color .15s}
.card:hover{background:#f7f6f2}.card.on{background:#fff8eb;border-color:#f2c46d}
.num{width:28px;height:28px;border-radius:50%;color:#fff;font:700 13px/28px Inter,sans-serif;text-align:center;box-shadow:0 1px 3px #0003}
.card b{display:block;font-size:14px}.card p{margin:2px 0 6px;color:#6f6c66;font-size:12.5px}
.acts{display:flex;gap:6px;flex-wrap:wrap}.acts a{font-size:12px;text-decoration:none;color:#1d1d1f;background:#f1f0ec;border-radius:999px;padding:4px 10px}.acts a:hover{background:#e7e5df}
#st{padding:6px 16px;color:#8a8780;font-size:12px;min-height:0}
#tools{position:absolute;z-index:3;top:10px;left:10px;right:56px;display:flex;gap:6px;flex-wrap:wrap;pointer-events:none}
#tools button{pointer-events:auto;border:0;background:#fff;color:#1d1d1f;border-radius:999px;padding:7px 12px;font:600 12.5px Inter,sans-serif;cursor:pointer;box-shadow:0 1px 4px #0002}
#tools button.on{background:#1d1d1f;color:#fff}
#nm{pointer-events:auto;border:0;border-radius:999px;padding:7px 12px;font:inherit;box-shadow:0 1px 4px #0002;min-width:180px}
.pin{width:30px;height:30px;border-radius:50%;color:#fff;font:700 13px/26px Inter,sans-serif;text-align:center;border:2px solid #fff;box-shadow:0 2px 8px #0005;cursor:pointer;transition:transform .15s}
.pin.on{transform:scale(1.25);z-index:5}
.lab{position:absolute;left:50%;top:32px;transform:translateX(-50%);white-space:nowrap;background:#fff;color:#1d1d1f;font:600 11.5px Inter,sans-serif;padding:2px 7px;border-radius:7px;box-shadow:0 1px 4px #0003;pointer-events:none;max-width:180px;overflow:hidden;text-overflow:ellipsis}
.alab{background:#ffffffe6;color:#1d1d1f;font:600 12px Inter,sans-serif;padding:3px 8px;border-radius:8px;box-shadow:0 1px 4px #0003;pointer-events:none}
.maplibregl-popup-content{border-radius:12px;padding:10px 12px;font:13px Inter,sans-serif}
@media (max-width:760px){#w{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr) auto}#side{order:2;border-right:0;border-top:1px solid #e7e5df;max-height:42%}
 #list{display:flex;gap:8px;overflow-x:auto;overflow-y:hidden;padding:8px 10px 12px}.card{flex:0 0 78%;background:#fff;border-color:#ecebe6}#hd{display:none}}
body.inline #w{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr) auto}body.inline #side{order:2;border-right:0;border-top:1px solid #e7e5df}body.inline #hd,body.inline #tools [data-a=add],body.inline #tools [data-a=dl]{display:none}
body.inline #list{display:flex;gap:8px;overflow-x:auto;overflow-y:hidden;padding:8px 10px 10px}body.inline .card{flex:0 0 min(78%,280px);background:#fff;border-color:#ecebe6}
</style></head>
<body><div id="w"><div id="side"><div id="hd"><h1></h1><small id="cnt"></small></div><div id="st"></div><div id="list"></div></div>
<div id="m"><div id="tools"><button data-l="map" class="on">${t.map}</button><button data-l="sat">${t.sat}</button><button data-a="all">${t.all}</button><button data-a="add">${t.add}</button><input id="nm" placeholder="${t.name}" hidden><button data-a="dl">⬇ ${t.dl}</button></div></div></div>
<script>
var SPEC=${esc(JSON.stringify(spec))},TITLE=${esc(JSON.stringify(title))},T=${esc(JSON.stringify(t))};
if(/[?#&]inline/.test(location.href)||window.VAXO_INLINE)document.body.classList.add('inline');
document.querySelector('h1').textContent=TITLE;
var COL=['#e8833a','#2f80ed','#d64571','#27ae60','#8e5cf7','#f2994a','#16a3b8','#c0392b'];
var VEC='https://tiles.openfreemap.org/styles/liberty';
var SAT={version:8,sources:{s:{type:'raster',tiles:['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],tileSize:256,maxzoom:19,attribution:'Imagery © Esri'}},layers:[{id:'s',type:'raster',source:'s'}]};
var map=new maplibregl.Map({container:'m',style:VEC,center:[10,30],zoom:1.3,attributionControl:{compact:true}});
map.addControl(new maplibregl.NavigationControl({showCompass:false}),'top-right');
var st=document.getElementById('st'),list=document.getElementById('list'),pins=[],feats=[],shapes=[],bounds=null,cur=-1;
var all=[],moved=0,ft=0;
// 08.12 fix: bounds are rebuilt from the places without far outliers (one wrongly found address — «Ring of Kerry» in
// another country — pulled the map into the ocean), and the map fits as places arrive, not only after the last one.
function ext(ll){all.push(ll);var c=mid();bounds=null;var d=all.map(function(p){return km(p,c)}),lim=Math.max(800,3*med(d));
 all.forEach(function(p,k){if(all.length<3||d[k]<=lim){if(!bounds)bounds=new maplibregl.LngLatBounds(p,p);else bounds.extend(p)}});
 clearTimeout(ft);ft=setTimeout(function(){if(!moved)fit()},350)}
function med(a){var b=a.slice().sort(function(x,y){return x-y});return b.length?b[Math.floor(b.length/2)]:0}
function mid(){return [med(all.map(function(p){return p[0]})),med(all.map(function(p){return p[1]}))]}
function km(a,b){var r=Math.PI/180,x=(b[0]-a[0])*r*Math.cos((a[1]+b[1])/2*r),y=(b[1]-a[1])*r;return Math.sqrt(x*x+y*y)*6371}
map.on('dragstart',function(){moved=1});map.on('zoomstart',function(e){if(e.originalEvent)moved=1});
function gm(ll){return 'https://www.google.com/maps/search/?api=1&query='+ll[1]+','+ll[0]}
function dir(ll){return 'https://www.google.com/maps/dir/?api=1&destination='+ll[1]+','+ll[0]}
var q=[],busy=0,pending=0;
var cache={};
function geo(s){var k=s.trim().toLowerCase();if(cache[k])return cache[k];pending++;st.textContent=T.find;return cache[k]=new Promise(function(res){q.push([s,res]);pump()})}
function done1(){pending--;if(!pending&&st.textContent===T.find)st.textContent=''}
function pump(){if(busy||!q.length)return;busy=1;var j=q.shift();
 fetch('https://photon.komoot.io/api/?limit=1&q='+encodeURIComponent(j[0])+(all.length?'&lat='+mid()[1].toFixed(3)+'&lon='+mid()[0].toFixed(3)+'&location_bias_scale=0.5':'')).then(function(r){return r.json()}).then(function(d){var f=d&&d.features&&d.features[0];if(f)return f.geometry.coordinates;
  return fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&q='+encodeURIComponent(j[0])).then(function(r){return r.json()}).then(function(n){return n&&n[0]?[+n[0].lon,+n[0].lat]:null})})
 .catch(function(){return null}).then(function(ll){j[1](ll);done1();setTimeout(function(){busy=0;pump()},250)})}
function pt(p){if(Array.isArray(p))return Promise.resolve([p[1],p[0]]);if(typeof p==='string')return geo(p);if(p&&typeof p.lat==='number')return Promise.resolve([p.lng,p.lat]);if(p&&p.q)return geo(p.q);return Promise.resolve(null)}
function select(i,fly){cur=i;pins.forEach(function(p,k){p.el.classList.toggle('on',k===i);p.card.classList.toggle('on',k===i)});var p=pins[i];if(!p)return;
 if(fly)map.flyTo({center:p.ll,zoom:Math.max(map.getZoom(),14),speed:1.4});else p.card.scrollIntoView({block:'nearest',inline:'center',behavior:'smooth'})}
function addPin(p,ll){var i=pins.length,c=p.color||COL[i%COL.length],n=String(i+1);
 var el=document.createElement('div');el.className='pin';el.style.background=c;el.textContent=p.icon||n;
 if(p.label&&(SPEC.markers||[]).length<=14){var l=document.createElement('div');l.className='lab';l.textContent=p.label;el.appendChild(l)}
 var mk=new maplibregl.Marker({element:el,anchor:'center'}).setLngLat(ll).addTo(map);
 el.addEventListener('click',function(e){e.stopPropagation();select(i,false)});
 var card=document.createElement('div');card.className='card';card.innerHTML='<div class="num"></div><div><b></b><p></p><div class="acts"><a target="_blank" rel="noopener" class="d"></a><a target="_blank" rel="noopener" class="g"></a></div></div>';
 card.querySelector('.num').style.background=c;card.querySelector('.num').textContent=p.icon||n;card.querySelector('b').textContent=p.label||'';var pp=card.querySelector('p');if(p.note)pp.textContent=p.note;else pp.remove();
 var a1=card.querySelector('.d'),a2=card.querySelector('.g');a1.href=dir(ll);a1.textContent='➜ '+T.route;a2.href=gm(ll);a2.textContent=T.gm;
 card.addEventListener('click',function(e){if(e.target.tagName!=='A')select(i,true)});list.appendChild(card);
 pins.push({el:el,card:card,ll:ll,mk:mk});feats.push({type:'Feature',properties:{name:p.label||'',note:p.note||''},geometry:{type:'Point',coordinates:ll}});ext(ll);
 document.getElementById('cnt').textContent=pins.length+' '+T.places}
function circle(ll,m){var out=[],R=6378137;for(var k=0;k<=64;k++){var a=k/64*2*Math.PI,dx=m*Math.cos(a),dy=m*Math.sin(a);out.push([ll[0]+dx/(R*Math.cos(ll[1]*Math.PI/180))*180/Math.PI,ll[1]+dy/R*180/Math.PI])}return out}
function label(ll,text){if(!text)return;var e=document.createElement('div');e.className='alab';e.textContent=text;new maplibregl.Marker({element:e}).setLngLat(ll).addTo(map)}
function drawShapes(){shapes.forEach(function(s,k){var id='v'+k;if(map.getSource(id))return;map.addSource(id,{type:'geojson',data:s.g});
 if(s.kind==='area'){map.addLayer({id:id+'f',type:'fill',source:id,paint:{'fill-color':s.c,'fill-opacity':.18}});map.addLayer({id:id+'l',type:'line',source:id,paint:{'line-color':s.c,'line-width':2.5}})}
 else{map.addLayer({id:id+'c',type:'line',source:id,layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':'#fff','line-width':8}});map.addLayer({id:id+'l',type:'line',source:id,layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':s.c,'line-width':5}})}})}
function addShape(kind,c,coords,text){var g=kind==='area'?{type:'Feature',properties:{name:text||''},geometry:{type:'Polygon',coordinates:[coords]}}:{type:'Feature',properties:{name:text||''},geometry:{type:'LineString',coordinates:coords}};
 shapes.push({kind:kind,c:c,g:g});feats.push(g);coords.forEach(ext);var mid=kind==='area'?coords.reduce(function(a,b){return[a[0]+b[0]/coords.length,a[1]+b[1]/coords.length]},[0,0]):coords[Math.floor(coords.length/2)];label(mid,text);if(map.isStyleLoaded())drawShapes()}
map.on('style.load',drawShapes);
function fit(now){if(!bounds)return;var c=map.getContainer(),w=c.clientWidth,h=c.clientHeight;if(w<60||h<60)return;var pd=Math.min(60,w/6,h/6);
 map.fitBounds(bounds,{padding:{top:pd,bottom:pd,left:pd,right:pd},maxZoom:15,duration:now?0:600})}
// The page often opens while the Canvas panel is still sliding in (size 0 → full): fit again once the size settles.
var rt=0;map.on('resize',function(){clearTimeout(rt);rt=setTimeout(function(){if(!moved)fit(1)},120)});
var jobs=[];
(SPEC.markers||[]).forEach(function(p){jobs.push(pt(p).then(function(ll){if(ll)addPin(p,ll);else st.textContent=T.nf+(p.q||p.label||'')}))});
(SPEC.areas||[]).forEach(function(a,i){var c=a.color||COL[(i+3)%COL.length];
 if(a.points&&a.points.length>2)jobs.push(Promise.all(a.points.map(pt)).then(function(ps){ps=ps.filter(Boolean);if(ps.length<3)return;ps.push(ps[0]);addShape('area',c,ps,a.label)}));
 else jobs.push(pt(a).then(function(ll){if(ll)addShape('area',c,circle(ll,a.radius_m||1000),a.label)}))});
(SPEC.routes||[]).forEach(function(r,i){var c=r.color||COL[(i+1)%COL.length];jobs.push(Promise.all((r.points||[]).map(pt)).then(function(ps){ps=ps.filter(Boolean);if(ps.length>1)addShape('route',c,ps,r.label)}))});
map.on('load',function(){Promise.all(jobs).then(function(){if(!bounds){if(Array.isArray(SPEC.center))map.jumpTo({center:[SPEC.center[1],SPEC.center[0]],zoom:SPEC.zoom||12});else if(typeof SPEC.center==='string')pt(SPEC.center).then(function(ll){if(ll)map.jumpTo({center:ll,zoom:SPEC.zoom||12})})}else fit();if(!pins.length&&!list.children.length)list.innerHTML='<div id="st">'+T.none+'</div>'})});
var adding=0,nm=document.getElementById('nm');
document.querySelectorAll('#tools button').forEach(function(b){b.onclick=function(){
 if(b.dataset.l){document.querySelectorAll('[data-l]').forEach(function(x){x.classList.toggle('on',x===b)});map.setStyle(b.dataset.l==='sat'?SAT:VEC)}
 if(b.dataset.a==='all'){moved=0;fit()}
 if(b.dataset.a==='add'){adding=1;nm.hidden=false;nm.focus();st.textContent=T.addH}
 if(b.dataset.a==='dl'){var u=URL.createObjectURL(new Blob([JSON.stringify({type:'FeatureCollection',features:feats})],{type:'application/geo+json'}));var a=document.createElement('a');a.href=u;a.download=(TITLE||'map')+'.geojson';a.click()}
}});
map.on('click',function(e){if(!adding)return;adding=0;st.textContent='';var n=nm.value.trim();nm.value='';nm.hidden=true;addPin({label:n},[e.lngLat.lng,e.lngLat.lat]);select(pins.length-1,false)});
</script></body></html>`;
}
