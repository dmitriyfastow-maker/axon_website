// Maps on the Canvas (08.12, Dmitry: «как Google Карты: выделять диапазоны и объекты на карте с пометками — многие так
// работают под разные задачи»). Vax writes a small JSON between [[MAP: title]] and [[/MAP]]; here it becomes a live map
// page (Leaflet + OpenStreetMap, satellite layer, legend, add your own points, share to Google Maps). Places can be given
// by coordinates or just by address: the page finds the address itself (OpenStreetMap Nominatim, one request a second).

export const MAP_RE = /\[\[MAP:\s*([^\]]{1,120})\]\]([\s\S]*?)(?:\[\[\/MAP\]\]|$)/i;

type P = { lat?: number; lng?: number; q?: string; label?: string; note?: string; color?: string; icon?: string };
export type MapSpec = {
  center?: [number, number] | string; zoom?: number;
  markers?: P[];
  areas?: (P & { radius_m?: number; points?: ([number, number] | string)[] })[];
  routes?: { label?: string; color?: string; points: ([number, number] | string)[] }[];
};

const esc = (s: string) => s.replace(/[<>&]/g, (c) => ({ '<': '\\u003c', '>': '\\u003e', '&': '\\u0026' })[c]!);

export function parseMap(body: string): MapSpec | null {
  const raw = body.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  try { const j = JSON.parse(raw) as MapSpec; return j && typeof j === 'object' && (j.markers?.length || j.areas?.length || j.routes?.length || j.center) ? j : null; } catch { return null; }
}

const UI: Record<string, Record<string, string>> = {
  ru: { map: 'Карта', sat: 'Спутник', add: '＋ Точка', addH: 'Нажмите на карту, чтобы добавить точку', name: 'Название точки', gm: 'Открыть в Google Картах', all: 'Показать всё', find: 'Ищу адреса…', nf: 'Не нашёл адрес: ', dl: '⬇ GeoJSON' },
  ua: { map: 'Мапа', sat: 'Супутник', add: '＋ Точка', addH: 'Натисніть на мапу, щоб додати точку', name: 'Назва точки', gm: 'Відкрити в Google Картах', all: 'Показати все', find: 'Шукаю адреси…', nf: 'Не знайшов адресу: ', dl: '⬇ GeoJSON' },
  en: { map: 'Map', sat: 'Satellite', add: '＋ Point', addH: 'Tap the map to add a point', name: 'Point name', gm: 'Open in Google Maps', all: 'Show all', find: 'Finding addresses…', nf: 'Address not found: ', dl: '⬇ GeoJSON' },
};

export function mapHtml(title: string, spec: MapSpec, lang = 'en'): string {
  const t = UI[lang] || UI.en;
  return `<!DOCTYPE html><html lang="${lang === 'ua' ? 'uk' : lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title.replace(/[<>&]/g, '')}</title>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>html,body{margin:0;height:100%;font:14px/1.4 Inter,system-ui,sans-serif;background:#0f1115;color:#e8e9ec}
#w{display:grid;grid-template-columns:280px 1fr;height:100%}#m{height:100%}
#side{overflow:auto;padding:12px;background:#15171b;border-right:1px solid #262a31}
h1{font-size:16px;margin:0 0 8px}.it{display:flex;gap:8px;align-items:flex-start;padding:8px;border-radius:10px;cursor:pointer}.it:hover{background:#1f232a}
.dot{flex:none;width:12px;height:12px;border-radius:50%;margin-top:3px}.it b{display:block;font-size:13px}.it small{color:#9aa1ad}
.bar{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 10px}.bar button{border:1px solid #2c313a;background:#1b1e24;color:#e8e9ec;border-radius:999px;padding:5px 10px;font:inherit;font-size:12px;cursor:pointer}.bar button.on{background:#e8b04a;color:#1a1205;border-color:#e8b04a}
#nm{width:100%;box-sizing:border-box;margin:0 0 8px;padding:7px 10px;border-radius:8px;border:1px solid #2c313a;background:#0f1115;color:#e8e9ec;font:inherit}#st{font-size:12px;color:#9aa1ad;margin:6px 0}.lab{background:#111c;color:#fff;border:0;border-radius:6px;padding:2px 6px;font-weight:600;box-shadow:none}.lab::before{display:none}
.pin{width:30px;height:30px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);display:grid;place-items:center;border:2px solid #fff;box-shadow:0 3px 8px #0008}.pin span{transform:rotate(45deg);font-size:14px}
@media (max-width:700px){#w{grid-template-columns:1fr;grid-template-rows:1fr 38%}#side{order:2;border-right:0;border-top:1px solid #262a31}}</style></head>
<body><div id="w"><div id="side"><h1></h1><div class="bar"><button data-l="map" class="on">${t.map}</button><button data-l="sat">${t.sat}</button><button data-a="add">${t.add}</button><button data-a="all">${t.all}</button><button data-a="dl">${t.dl}</button></div><input id="nm" placeholder="${t.name}" hidden><div id="st"></div><div id="list"></div></div><div id="m"></div></div>
<script>
var SPEC=${esc(JSON.stringify(spec))},TITLE=${esc(JSON.stringify(title))},T=${esc(JSON.stringify(t))};
document.querySelector('h1').textContent=TITLE;
var COL=['#e8b04a','#57d3e6','#ff6b8b','#7ee08a','#b48cff','#ff9a3c','#4da3ff'];
var map=L.map('m',{zoomControl:true}).setView([50.45,30.52],5);
var osm=L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap'}).addTo(map);
var sat=L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',{maxZoom:19,attribution:'Imagery © Esri'});
var group=L.featureGroup().addTo(map),items=[],queue=[],busy=0,st=document.getElementById('st');
function gm(ll){return 'https://www.google.com/maps/search/?api=1&query='+ll[0]+','+ll[1]}
function geo(q){return new Promise(function(res){queue.push([q,res]);pump()})}
function pump(){if(busy||!queue.length)return;busy=1;st.textContent=T.find;var j=queue.shift();fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&q='+encodeURIComponent(j[0])).then(function(r){return r.json()}).then(function(d){j[1](d&&d[0]?[+d[0].lat,+d[0].lon]:null)}).catch(function(){j[1](null)}).then(function(){setTimeout(function(){busy=0;if(!queue.length)st.textContent='';pump()},1100)})}
function pt(p){if(Array.isArray(p))return Promise.resolve(p);if(typeof p==='string')return geo(p);if(p&&typeof p.lat==='number')return Promise.resolve([p.lat,p.lng]);if(p&&p.q)return geo(p.q);return Promise.resolve(null)}
function row(color,label,note,ll,layer){var d=document.createElement('div');d.className='it';d.innerHTML='<i class="dot"></i><div><b></b><small></small></div>';d.querySelector('.dot').style.background=color;d.querySelector('b').textContent=label||'';d.querySelector('small').textContent=note||'';d.onclick=function(){if(layer.getBounds)map.fitBounds(layer.getBounds(),{maxZoom:16});else map.setView(ll,16);layer.openPopup&&layer.openPopup()};document.getElementById('list').append(d)}
function popup(label,note,ll){var a=document.createElement('div');a.innerHTML='<b></b><br><small></small><br><a target="_blank" rel="noopener"></a>';a.querySelector('b').textContent=label||'';a.querySelector('small').textContent=note||'';var l=a.querySelector('a');l.href=gm(ll);l.textContent=T.gm;return a}
function pin(color,icon){return L.divIcon({className:'',html:'<div class="pin" style="background:'+color+'"><span>'+(icon||'')+'</span></div>',iconSize:[30,30],iconAnchor:[15,30],popupAnchor:[0,-28]})}
function addMarker(p,i,ll){var c=p.color||COL[i%COL.length];var mk=L.marker(ll,{icon:pin(c,p.icon)}).bindPopup(popup(p.label,p.note,ll)).bindTooltip(p.label||'',{permanent:!!p.label,direction:'top',offset:[0,-30],className:'lab'}).addTo(group);items.push({type:'Feature',properties:{name:p.label||'',note:p.note||''},geometry:{type:'Point',coordinates:[ll[1],ll[0]]}});row(c,p.label,p.note,ll,mk)}
function fit(){if(group.getLayers().length)map.fitBounds(group.getBounds().pad(0.15),{maxZoom:15})}
var jobs=[];
(SPEC.markers||[]).forEach(function(p,i){jobs.push(pt(p).then(function(ll){if(ll)addMarker(p,i,ll);else st.textContent=T.nf+(p.q||p.label||'')}))});
(SPEC.areas||[]).forEach(function(a,i){var c=a.color||COL[(i+3)%COL.length];if(a.points&&a.points.length>2){jobs.push(Promise.all(a.points.map(pt)).then(function(ps){ps=ps.filter(Boolean);if(ps.length<3)return;var g=L.polygon(ps,{color:c,weight:2,fillOpacity:.22}).bindPopup(popup(a.label,a.note,ps[0])).addTo(group);if(a.label)g.bindTooltip(a.label,{permanent:true,direction:'center',className:'lab'});items.push({type:'Feature',properties:{name:a.label||''},geometry:{type:'Polygon',coordinates:[ps.map(function(q){return[q[1],q[0]]})]}});row(c,a.label,a.note,ps[0],g)}))}else jobs.push(pt(a).then(function(ll){if(!ll)return;var g=L.circle(ll,{radius:a.radius_m||500,color:c,weight:2,fillOpacity:.2}).bindPopup(popup(a.label,a.note,ll)).addTo(group);if(a.label)g.bindTooltip(a.label,{permanent:true,direction:'center',className:'lab'});items.push({type:'Feature',properties:{name:a.label||'',radius_m:a.radius_m||500},geometry:{type:'Point',coordinates:[ll[1],ll[0]]}});row(c,a.label,a.note,ll,g)}))});
(SPEC.routes||[]).forEach(function(r,i){var c=r.color||COL[(i+5)%COL.length];jobs.push(Promise.all((r.points||[]).map(pt)).then(function(ps){ps=ps.filter(Boolean);if(ps.length<2)return;var g=L.polyline(ps,{color:c,weight:5,opacity:.85,dashArray:'1,0'}).bindPopup(popup(r.label,'',ps[0])).addTo(group);items.push({type:'Feature',properties:{name:r.label||''},geometry:{type:'LineString',coordinates:ps.map(function(q){return[q[1],q[0]]})}});row(c,r.label,'',ps[0],g)}))});
Promise.all(jobs).then(function(){if(Array.isArray(SPEC.center)&&!group.getLayers().length)map.setView(SPEC.center,SPEC.zoom||12);else fit()});
if(typeof SPEC.center==='string')pt(SPEC.center).then(function(ll){if(ll&&!group.getLayers().length)map.setView(ll,SPEC.zoom||12)});
var adding=0;document.querySelectorAll('.bar button').forEach(function(b){b.onclick=function(){
 if(b.dataset.l){document.querySelectorAll('[data-l]').forEach(function(x){x.classList.toggle('on',x===b)});if(b.dataset.l==='sat'){map.removeLayer(osm);sat.addTo(map)}else{map.removeLayer(sat);osm.addTo(map)}}
 if(b.dataset.a==='all')fit();
 if(b.dataset.a==='add'){adding=1;st.textContent=T.addH;var nm=document.getElementById('nm');nm.hidden=false;nm.focus()}
 if(b.dataset.a==='dl'){var u=URL.createObjectURL(new Blob([JSON.stringify({type:'FeatureCollection',features:items})],{type:'application/geo+json'}));var a=document.createElement('a');a.href=u;a.download=(TITLE||'map')+'.geojson';a.click()}
}});
map.on('click',function(e){if(!adding)return;adding=0;st.textContent='';var nm=document.getElementById('nm'),n=nm.value.trim();nm.value='';nm.hidden=true;addMarker({label:n},items.length,[e.latlng.lat,e.latlng.lng])});
</script></body></html>`;
}
