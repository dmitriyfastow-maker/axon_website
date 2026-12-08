/* Vaxo map v3 (08.12, Dmitry: «карта сырая — нет маршрутов как в ChatGPT и других функций»).
 * One script for every map Vax ever drew (old map pages are upgraded to load it), so improvements reach them all.
 * - places: numbered pins + cards; a pin selects its card, a card flies the map there
 * - real routes along roads (OSRM on routing.openstreetmap.de, FOSSGIS — free, CORS): by car / on foot / by bike,
 *   total distance and time, each leg under its card; reorder stops (↑ ↓), leave a place out, «route through all places»
 * - search any place (Photon, biased to the map view) and add it; add a point by tapping the map
 * - map / satellite / 3D tilt, «show all», the whole route in Google Maps, GeoJSON download
 * Data comes from the page: window.SPEC, TITLE, LANG, VAXO_INLINE. Addresses are found by Photon, Nominatim as fallback. */
(function () {
  'use strict';
  var TX = {
    ru: { map: 'Карта', sat: 'Спутник', d3: '3D', all: 'Показать всё', add: '＋ Точка', addH: 'Нажмите на карту — точка встанет туда', name: 'Название точки', dl: 'Скачать', find: 'Ищу места на карте…', nf: 'Не нашёл на карте: ', places: ['место', 'места', 'мест'], none: 'Места появятся здесь', search: 'Найти место или адрес…', car: '🚗 Авто', foot: '🚶 Пешком', bike: '🚲 Велосипед', routeAll: '➜ Маршрут через все места', routeOff: 'Убрать маршрут', gmAll: 'Весь маршрут в Google Картах', gm: 'Google Карты', from: 'Маршрут сюда', inR: 'В маршрут', outR: 'Из маршрута', up: 'Раньше', down: 'Позже', straight: 'по прямой — дороги не нашлись', counting: 'Считаю маршрут…', km: 'км', m: 'м', h: 'ч', min: 'мин', next: 'до следующей', added: 'Добавлено на карту', stops: ['остановка', 'остановки', 'остановок'], wiki: 'Подробнее' },
    ua: { map: 'Мапа', sat: 'Супутник', d3: '3D', all: 'Показати все', add: '＋ Точка', addH: 'Натисніть на мапу — точка стане туди', name: 'Назва точки', dl: 'Завантажити', find: 'Шукаю місця на мапі…', nf: 'Не знайшов на мапі: ', places: ['місце', 'місця', 'місць'], none: 'Місця з’являться тут', search: 'Знайти місце або адресу…', car: '🚗 Авто', foot: '🚶 Пішки', bike: '🚲 Велосипед', routeAll: '➜ Маршрут через усі місця', routeOff: 'Прибрати маршрут', gmAll: 'Увесь маршрут у Google Мапах', gm: 'Google Мапи', from: 'Маршрут сюди', inR: 'У маршрут', outR: 'З маршруту', up: 'Раніше', down: 'Пізніше', straight: 'по прямій — дороги не знайшлися', counting: 'Рахую маршрут…', km: 'км', m: 'м', h: 'год', min: 'хв', next: 'до наступної', added: 'Додано на мапу', stops: ['зупинка', 'зупинки', 'зупинок'], wiki: 'Докладніше' },
    en: { map: 'Map', sat: 'Satellite', d3: '3D', all: 'Show all', add: '＋ Point', addH: 'Tap the map to drop the point', name: 'Point name', dl: 'Download', find: 'Finding places…', nf: 'Not found on the map: ', places: ['place', 'places'], none: 'Places show up here', search: 'Search a place or address…', car: '🚗 Drive', foot: '🚶 Walk', bike: '🚲 Bike', routeAll: '➜ Route through all places', routeOff: 'Remove the route', gmAll: 'Whole route in Google Maps', gm: 'Google Maps', from: 'Directions', inR: 'Add to route', outR: 'Leave out', up: 'Earlier', down: 'Later', straight: 'straight line — no roads found', counting: 'Working out the route…', km: 'km', m: 'm', h: 'h', min: 'min', next: 'to the next', added: 'Added to the map', stops: ['stop', 'stops'], wiki: 'About' },
  };
  var LANG = window.LANG || 'en', T = TX[LANG] || TX.en, SPEC = window.SPEC || {}, TITLE = window.TITLE || '', INLINE = !!window.VAXO_INLINE;
  var plural = function (n, f) { if (f.length === 2) return n + ' ' + (n === 1 ? f[0] : f[1]); var a = n % 100, b = a % 10; return n + ' ' + (a > 10 && a < 20 ? f[2] : b === 1 ? f[0] : b >= 2 && b <= 4 ? f[1] : f[2]); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var num = function (x) { return LANG === 'en' ? String(x) : String(x).replace('.', ','); };
  var dist = function (m) { return m >= 1000 ? num(m >= 100000 ? Math.round(m / 1000) : Math.round(m / 100) / 10) + ' ' + T.km : Math.round(m / 10) * 10 + ' ' + T.m; };
  var dur = function (s) { var mm = Math.max(1, Math.round(s / 60)); return mm >= 60 ? Math.floor(mm / 60) + ' ' + T.h + (mm % 60 ? ' ' + (mm % 60) + ' ' + T.min : '') : mm + ' ' + T.min; };

  if (INLINE) document.body.classList.add('inline');
  document.body.innerHTML = '<div id="w"><div id="side"><div id="hd"><h1></h1><small id="cnt"></small></div>' +
    '<div id="search"><input type="search" autocomplete="off" placeholder="' + esc(T.search) + '"><div id="sr" hidden></div></div>' +
    '<div id="rt"><div class="modes"><button data-mode="car" class="on">' + T.car + '</button><button data-mode="foot">' + T.foot + '</button><button data-mode="bike">' + T.bike + '</button></div>' +
    '<div id="sum"></div><div class="ra"></div></div><div id="st"></div><div id="list"></div></div>' +
    '<div id="m"><div id="tools"><button data-l="map" class="on">' + T.map + '</button><button data-l="sat">' + T.sat + '</button><button data-a="3d">' + T.d3 + '</button><button data-a="all">' + T.all + '</button><button data-a="add">' + T.add + '</button><input id="nm" placeholder="' + esc(T.name) + '" hidden><button data-a="dl">⬇ ' + T.dl + '</button></div><div id="chip"></div></div></div>';
  var $ = function (s) { return document.querySelector(s); };
  $('#hd h1').textContent = TITLE; document.title = TITLE;
  var st = $('#st'), list = $('#list'), sumEl = $('#sum'), raEl = $('#rt .ra'), chip = $('#chip');

  var COL = ['#e8833a', '#2f80ed', '#d64571', '#27ae60', '#8e5cf7', '#f2994a', '#16a3b8', '#c0392b'];
  var VEC = 'https://tiles.openfreemap.org/styles/liberty';
  var SAT = { version: 8, sources: { s: { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 19, attribution: 'Imagery © Esri' } }, layers: [{ id: 's', type: 'raster', source: 's' }] };
  var map = new maplibregl.Map({ container: 'm', style: VEC, center: [10, 30], zoom: 1.3, attributionControl: { compact: true } });
  map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), 'top-right');
  map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');
  var errs = []; map.on('error', function (e) { errs.push(String(e && e.error && e.error.message || e)); });
  window.__vxmap = { map: map, errs: errs }; // for checks from the outside

  // ---------- fitting the view (without far outliers; again when the frame changes size)
  var styleReady = false, all = [], moved = false, ft = 0, bounds = null;
  function med(a) { var b = a.slice().sort(function (x, y) { return x - y; }); return b.length ? b[Math.floor(b.length / 2)] : 0; }
  function mid() { return [med(all.map(function (p) { return p[0]; })), med(all.map(function (p) { return p[1]; }))]; }
  function km(a, b) { var r = Math.PI / 180, x = (b[0] - a[0]) * r * Math.cos((a[1] + b[1]) / 2 * r), y = (b[1] - a[1]) * r; return Math.sqrt(x * x + y * y) * 6371; }
  function ext(ll) {
    all.push(ll); var c = mid(); bounds = null; var d = all.map(function (p) { return km(p, c); }), lim = Math.max(800, 3 * med(d));
    all.forEach(function (p, k) { if (all.length < 3 || d[k] <= lim) { if (!bounds) bounds = new maplibregl.LngLatBounds(p, p); else bounds.extend(p); } });
    clearTimeout(ft); ft = setTimeout(function () { if (!moved) fit(); }, 350);
  }
  function fit(now) {
    if (!bounds) return; var c = map.getContainer(), w = c.clientWidth, h = c.clientHeight; if (w < 60 || h < 60) return;
    var pd = Math.min(60, w / 6, h / 6), bottom = INLINE ? Math.min(h * 0.45, 130) : pd;
    map.fitBounds(bounds, { padding: { top: pd + 30, bottom: bottom, left: pd, right: pd + 20 }, maxZoom: 15, duration: now ? 0 : 600 });
  }
  map.on('dragstart', function () { moved = true; });
  map.on('zoomstart', function (e) { if (e.originalEvent) moved = true; });
  var rt = 0; map.on('resize', function () { clearTimeout(rt); rt = setTimeout(function () { if (!moved) fit(true); }, 120); });

  // ---------- finding addresses (one at a time, cached)
  var q = [], busy = false, pending = 0, cache = {}, photonDown = false;
  function variants(a) {
    var p = String(a).split(',').map(function (x) { return x.trim(); }).filter(Boolean), out = [p.join(', ')];
    if (p.length > 2) { out.push(p[0] + ', ' + p[p.length - 1]); out.push(p[0] + ', ' + p[p.length - 2] + ', ' + p[p.length - 1]); }
    return out.filter(function (x, i) { return out.indexOf(x) === i; });
  }
  // a place that still is not found after 25 s does not hold the whole map back
  function late(p) { return Promise.race([p, new Promise(function (ok) { setTimeout(function () { ok(null); }, 25000); })]); }
  function geo(s) {
    var k = String(s).trim().toLowerCase(); if (cache[k]) return cache[k];
    pending++; st.textContent = T.find;
    return (cache[k] = new Promise(function (res) { q.push([s, res]); pump(); }));
  }
  function pump() {
    if (busy || !q.length) return; busy = true; var j = q.shift();
    var bias = all.length ? '&lat=' + mid()[1].toFixed(3) + '&lon=' + mid()[0].toFixed(3) + '&location_bias_scale=0.5' : '';
    // Photon first (fast when up; once it fails it is skipped for this map), then Nominatim with shorter forms of the
    // address (it misses long ones), one request a second as its policy asks
    var photon = photonDown ? Promise.resolve(null) : tfetch('https://photon.komoot.io/api/?limit=1&q=' + encodeURIComponent(j[0]) + bias, 3000).then(function (r) { return r.json(); }).catch(function () { photonDown = true; return null; });
    photon.then(function (d) {
      var f = d && d.features && d.features[0]; if (f) return f.geometry.coordinates;
      var vs = variants(j[0]), i = 0;
      var next = function () {
        if (i >= vs.length) return null;
        var v = vs[i++];
        return tfetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' + encodeURIComponent(v), 5000).then(function (r) { return r.json(); }).catch(function () { return null; })
          .then(function (n) { if (n && n[0]) return [+n[0].lon, +n[0].lat]; return i < vs.length ? new Promise(function (ok) { setTimeout(ok, 1050); }).then(next) : null; });
      };
      return next();
    }).catch(function () { return null; }).then(function (ll) {
      j[1](ll); pending--; if (!pending && st.textContent === T.find) st.textContent = '';
      setTimeout(function () { busy = false; pump(); }, photonDown ? 1050 : 200);
    });
  }
  // a public service that hangs must not hang the map: every request gives up after a few seconds
  function tfetch(u, ms, o) { var c = window.AbortController ? new AbortController() : null, t = setTimeout(function () { c && c.abort(); }, ms); o = o || {}; if (c) o.signal = c.signal; return fetch(u, o).finally(function () { clearTimeout(t); }); }
  // first ask Vaxo's own server for every address at once (cached there; it tries the geocoders server-side)
  function prefetch() {
    var qs = [];
    var add = function (x) { if (typeof x === 'string') qs.push(x); else if (x && x.q && !(typeof x.lat === 'number' && typeof x.lng === 'number')) qs.push(x.q); };
    (SPEC.markers || []).forEach(add); (SPEC.areas || []).forEach(function (a) { add(a); (a.points || []).forEach(add); });
    (SPEC.routes || []).forEach(function (r) { (r.points || []).forEach(add); }); add(SPEC.center);
    if (!qs.length) return Promise.resolve();
    st.textContent = T.find;
    return tfetch('https://vaxogroup.com/api/geo', 12000, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ qs: qs }) })
      .then(function (r) { return r.json(); }).then(function (d) {
        var res = (d && d.res) || {}; Object.keys(res).forEach(function (k) { var v = res[k]; if (v) cache[k] = Promise.resolve([v[1], v[0]]); });
      }).catch(function () {}).then(function () { if (st.textContent === T.find) st.textContent = ''; });
  }
  function pt(p) {
    if (Array.isArray(p)) return Promise.resolve([+p[1], +p[0]]);
    if (typeof p === 'string') return geo(p);
    if (p && typeof p.lat === 'number' && typeof p.lng === 'number') return Promise.resolve([p.lng, p.lat]);
    if (p && p.q) return geo(p.q);
    return Promise.resolve(null);
  }

  // ---------- places
  var places = [], cur = -1, feats = [];
  function gm(ll) { return 'https://www.google.com/maps/search/?api=1&query=' + ll[1] + ',' + ll[0]; }
  function gdir(ll) { return 'https://www.google.com/maps/dir/?api=1&destination=' + ll[1] + ',' + ll[0] + '&travelmode=' + ({ car: 'driving', foot: 'walking', bike: 'bicycling' })[mode]; }
  function addPlace(p, ll, silent) {
    var i = places.length, c = p.color || COL[i % COL.length];
    var el = document.createElement('div'); el.className = 'pin'; el.style.background = c;
    if (p.label && (SPEC.markers || []).length <= 14) { var l = document.createElement('div'); l.className = 'lab'; l.textContent = p.label; el.appendChild(l); }
    var mk = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat(ll).addTo(map);
    var card = document.createElement('div'); card.className = 'card';
    var P = { p: p, ll: ll, c: c, el: el, mk: mk, card: card, inRoute: true };
    el.addEventListener('click', function (e) { e.stopPropagation(); select(places.indexOf(P), false); });
    card.addEventListener('click', function (e) { if (e.target.closest('a,button')) return; select(places.indexOf(P), true); });
    places.push(P); ext(ll);
    feats.push({ type: 'Feature', properties: { name: p.label || '', note: p.note || '' }, geometry: { type: 'Point', coordinates: ll } });
    if (!silent) render();
    return P;
  }
  function render() {
    list.innerHTML = '';
    var k = 0;
    places.forEach(function (P, i) {
      var n = P.p.icon || String(i + 1);
      P.el.firstChild && P.el.firstChild.nodeType === 3 ? (P.el.firstChild.data = n) : P.el.insertBefore(document.createTextNode(n), P.el.firstChild);
      P.el.classList.toggle('off', routeOn && !P.inRoute);
      P.card.className = 'card' + (i === cur ? ' on' : '') + (routeOn && !P.inRoute ? ' off' : '');
      var I = P.info || {};
      P.card.classList.toggle('hasph', !!I.img);
      P.card.innerHTML = (I.img ? '<div class="ph"><img loading="lazy" alt="" src="' + esc(I.img) + '"></div>' : '') +
        '<div class="num" style="background:' + P.c + '">' + esc(n) + '</div><div><b>' + esc(P.p.label || '') + '</b>' + (I.desc ? '<i class="ds">' + esc(I.desc) + '</i>' : '') + (P.p.note ? '<p>' + esc(P.p.note) + '</p>' : '') +
        '<div class="acts"><a target="_blank" rel="noopener" href="' + gdir(P.ll) + '">➜ ' + esc(T.from) + '</a><a target="_blank" rel="noopener" href="' + gm(P.ll) + '">' + esc(T.gm) + '</a>' + (I.wiki ? '<a target="_blank" rel="noopener" href="' + esc(I.wiki) + '">' + esc(T.wiki) + '</a>' : '') +
        (routeOn ? '<button data-x="tog">' + esc(P.inRoute ? T.outR : T.inR) + '</button>' : '') + '</div></div>' +
        (routeOn && P.inRoute ? '<div class="ord"><button data-x="up" title="' + esc(T.up) + '">↑</button><button data-x="dn" title="' + esc(T.down) + '">↓</button></div>' : '');
      P.card.querySelectorAll('[data-x]').forEach(function (b) {
        b.onclick = function () {
          var x = b.getAttribute('data-x'), j = places.indexOf(P);
          if (x === 'tog') P.inRoute = !P.inRoute;
          if (x === 'up' && j > 0) { places.splice(j, 1); places.splice(j - 1, 0, P); }
          if (x === 'dn' && j < places.length - 1) { places.splice(j, 1); places.splice(j + 1, 0, P); }
          render(); route();
        };
      });
      list.appendChild(P.card);
      if (routeOn && P.inRoute && legs[k] && k < legs.length) { var lg = document.createElement('div'); lg.className = 'leg'; lg.textContent = '↓ ' + dist(legs[k].distance) + ' · ' + dur(legs[k].duration); list.appendChild(lg); }
      if (routeOn && P.inRoute) k++;
    });
    if (!places.length) list.innerHTML = '<div style="padding:10px 8px;color:#8a8780">' + esc(T.none) + '</div>';
    $('#cnt').textContent = plural(places.length, T.places);
  }
  function select(i, fly) {
    cur = i; places.forEach(function (P, k) { P.el.classList.toggle('on', k === i); P.card.classList.toggle('on', k === i); });
    var P = places[i]; if (!P) return;
    if (fly) { moved = true; map.flyTo({ center: P.ll, zoom: Math.max(map.getZoom(), 13), speed: 1.4 }); }
    else P.card.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }

  // photos and a line about each place (Wikipedia next to it, found by Vaxo's server and cached there)
  function info() {
    var todo = places.filter(function (P) { return !P.info && P.p.label; });
    if (!todo.length) return;
    tfetch('https://vaxogroup.com/api/geo/info', 9000, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang: LANG, items: todo.map(function (P) { return { name: P.p.label, alt: P.p.q || '', lat: P.ll[1], lng: P.ll[0] }; }) }) })
      .then(function (r) { return r.json(); }).then(function (d) {
        (d.info || []).forEach(function (x, i) { todo[i].info = x || {}; });
        render(); if (cur >= 0) select(cur, false);
      }).catch(function () {});
  }

  // ---------- areas and drawn lines
  var shapes = [];
  function circle(ll, m) { var out = [], R = 6378137; for (var k = 0; k <= 64; k++) { var a = k / 64 * 2 * Math.PI, dx = m * Math.cos(a), dy = m * Math.sin(a); out.push([ll[0] + dx / (R * Math.cos(ll[1] * Math.PI / 180)) * 180 / Math.PI, ll[1] + dy / R * 180 / Math.PI]); } return out; }
  function label(ll, text) { if (!text) return; var e = document.createElement('div'); e.className = 'alab'; e.textContent = text; new maplibregl.Marker({ element: e }).setLngLat(ll).addTo(map); }
  function drawShapes() {
    shapes.forEach(function (s, k) {
      var id = 'v' + k; if (map.getSource(id)) return; map.addSource(id, { type: 'geojson', data: s.g });
      map.addLayer({ id: id + 'f', type: 'fill', source: id, paint: { 'fill-color': s.c, 'fill-opacity': 0.18 } });
      map.addLayer({ id: id + 'l', type: 'line', source: id, paint: { 'line-color': s.c, 'line-width': 2.5 } });
    });
  }
  function addArea(c, coords, text) {
    var g = { type: 'Feature', properties: { name: text || '' }, geometry: { type: 'Polygon', coordinates: [coords] } };
    shapes.push({ c: c, g: g }); feats.push(g); coords.forEach(ext);
    label(coords.reduce(function (a, b) { return [a[0] + b[0] / coords.length, a[1] + b[1] / coords.length]; }, [0, 0]), text);
    if (styleReady) drawShapes();
  }

  // ---------- the route along roads
  var loop = false, routeOn = false, mode = 'car', legs = [], routeGeo = null, routeColor = '#2f80ed', rq = 0, straight = false;
  var PROF = { car: 'routed-car', foot: 'routed-foot', bike: 'routed-bike' };
  function drawRoute() {
    var src = map.getSource('route');
    var data = routeGeo ? { type: 'Feature', properties: {}, geometry: routeGeo } : { type: 'FeatureCollection', features: [] };
    if (src) { src.setData(data); if (map.getLayer('route-l')) map.setPaintProperty('route-l', 'line-dasharray', straight ? [1.5, 1.5] : [1, 0]); return; }
    if (!styleReady) return;
    map.addSource('route', { type: 'geojson', data: data });
    map.addLayer({ id: 'route-c', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 9, 'line-opacity': 0.95 } });
    map.addLayer({ id: 'route-l', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': routeColor, 'line-width': 5, 'line-dasharray': straight ? [1.5, 1.5] : [1, 0] } });
  }
  function summary(total, time) {
    var stops = places.filter(function (P) { return P.inRoute; });
    if (!routeOn) {
      sumEl.innerHTML = '<small>' + esc(plural(places.length, T.places)) + '</small>'; raEl.innerHTML = '';
      if (places.length > 1) { var b = document.createElement('button'); b.className = 'pill pri'; b.textContent = T.routeAll; b.onclick = function () { routeOn = true; places.forEach(function (P) { P.inRoute = true; }); render(); route(); }; raEl.appendChild(b); }
      chip.style.display = 'none'; return;
    }
    sumEl.innerHTML = total == null ? '<small>' + esc(T.counting) + '</small>' : '<b>' + esc(dist(total)) + '</b><b>· ' + esc(dur(time)) + '</b><small>' + esc(plural(stops.length, T.stops)) + (straight ? ' · ' + esc(T.straight) : '') + '</small>';
    raEl.innerHTML = '';
    if (stops.length > 1) {
      var o = stops[0].ll, d = stops[stops.length - 1].ll, w = stops.slice(1, -1).slice(0, 9).map(function (P) { return P.ll[1] + ',' + P.ll[0]; }).join('|');
      var a = document.createElement('a'); a.className = 'pill pri'; a.target = '_blank'; a.rel = 'noopener'; a.textContent = T.gmAll;
      a.href = 'https://www.google.com/maps/dir/?api=1&origin=' + o[1] + ',' + o[0] + '&destination=' + d[1] + ',' + d[0] + (w ? '&waypoints=' + encodeURIComponent(w) : '') + '&travelmode=' + ({ car: 'driving', foot: 'walking', bike: 'bicycling' })[mode];
      raEl.appendChild(a);
    }
    var off = document.createElement('button'); off.className = 'pill'; off.textContent = T.routeOff; off.onclick = function () { routeOn = false; routeGeo = null; legs = []; drawRoute(); render(); summary(); }; raEl.appendChild(off);
    if (total != null) { chip.innerHTML = '<b>' + esc(dist(total)) + ' · ' + esc(dur(time)) + '</b> ' + ({ car: '🚗', foot: '🚶', bike: '🚲' })[mode]; chip.style.display = 'block'; } else chip.style.display = 'none';
  }
  function route() {
    if (!routeOn) { summary(); return; }
    var stops = places.filter(function (P) { return P.inRoute; }).slice(0, 24);
    if (loop && stops.length > 1) stops = stops.concat([stops[0]]); // a round trip comes back to the start
    legs = []; summary(null);
    if (stops.length < 2) { routeGeo = null; drawRoute(); render(); summary(0, 0); return; }
    var my = ++rq, coords = stops.map(function (P) { return P.ll[0].toFixed(5) + ',' + P.ll[1].toFixed(5); }).join(';');
    fetch('https://routing.openstreetmap.de/' + PROF[mode] + '/route/v1/driving/' + coords + '?overview=full&geometries=geojson&steps=false')
      .then(function (r) { return r.json(); }).then(function (d) {
        if (my !== rq) return;
        var r = d && d.routes && d.routes[0]; if (!r) throw new Error('no route');
        straight = false; routeGeo = r.geometry; legs = r.legs || []; drawRoute(); render(); summary(r.distance, r.duration);
        r.geometry.coordinates.forEach(function (c, i) { if (i % 25 === 0) bounds && bounds.extend(c); });
      }).catch(function () {
        if (my !== rq) return;
        // no roads (an island, a sea crossing) or the service is busy: a dashed straight line and the distance as the crow flies
        straight = true; var line = stops.map(function (P) { return P.ll; }), tot = 0; legs = [];
        for (var i = 1; i < line.length; i++) { var m = km(line[i - 1], line[i]) * 1000; tot += m; legs.push({ distance: m, duration: m / ({ car: 15, foot: 1.3, bike: 4.5 })[mode] }); }
        routeGeo = { type: 'LineString', coordinates: line }; drawRoute(); render(); summary(tot, legs.reduce(function (a, l) { return a + l.duration; }, 0));
      });
  }
  document.querySelectorAll('[data-mode]').forEach(function (b) {
    b.onclick = function () { mode = b.getAttribute('data-mode'); document.querySelectorAll('[data-mode]').forEach(function (x) { x.classList.toggle('on', x === b); }); route(); };
  });
  map.on('style.load', function () { styleReady = true; drawShapes(); drawRoute(); });

  // ---------- search and add any place
  var si = $('#search input'), sr = $('#sr'), stm = 0, hits = [], hi = -1;
  function pick(h) {
    sr.hidden = true; si.value = '';
    var P = addPlace({ label: h.name, note: h.where }, h.ll); moved = true; select(places.indexOf(P), true);
    if (routeOn) route(); else summary();
  }
  si.addEventListener('input', function () {
    clearTimeout(stm); var v = si.value.trim(); if (v.length < 2) { sr.hidden = true; return; }
    stm = setTimeout(function () {
      var c = map.getCenter();
      fetch('https://photon.komoot.io/api/?limit=6&q=' + encodeURIComponent(v) + '&lat=' + c.lat.toFixed(3) + '&lon=' + c.lng.toFixed(3) + '&zoom=' + Math.round(map.getZoom()) + '&location_bias_scale=0.3')
        .then(function (r) { return r.json(); }).then(function (d) {
          hits = (d.features || []).map(function (f) { var p = f.properties || {}; return { name: p.name || p.street || v, where: [p.street && p.name !== p.street ? p.street + (p.housenumber ? ' ' + p.housenumber : '') : '', p.city || p.county || '', p.country || ''].filter(Boolean).join(', '), ll: f.geometry.coordinates }; });
          hi = -1; sr.innerHTML = ''; hits.forEach(function (h, i) { var b = document.createElement('button'); b.type = 'button'; b.innerHTML = '<b>' + esc(h.name) + '</b><small>' + esc(h.where) + '</small>'; b.onclick = function () { pick(h); }; b.dataset.i = i; sr.appendChild(b); });
          sr.hidden = !hits.length;
        }).catch(function () { sr.hidden = true; });
    }, 280);
  });
  si.addEventListener('keydown', function (e) {
    if (sr.hidden) return; var bs = sr.querySelectorAll('button');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); hi = (hi + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length; bs.forEach(function (b, i) { b.classList.toggle('on', i === hi); }); }
    if (e.key === 'Enter') { e.preventDefault(); pick(hits[hi < 0 ? 0 : hi]); }
    if (e.key === 'Escape') sr.hidden = true;
  });
  document.addEventListener('click', function (e) { if (!e.target.closest('#search')) sr.hidden = true; });

  // ---------- tools
  var adding = false, nm = $('#nm'), tilted = false;
  document.querySelectorAll('#tools button').forEach(function (b) {
    b.onclick = function () {
      var l = b.getAttribute('data-l'), a = b.getAttribute('data-a');
      if (l) { document.querySelectorAll('[data-l]').forEach(function (x) { x.classList.toggle('on', x === b); }); styleReady = false; map.setStyle(l === 'sat' ? SAT : VEC); }
      if (a === 'all') { moved = false; fit(); }
      if (a === '3d') { tilted = !tilted; b.classList.toggle('on', tilted); map.easeTo({ pitch: tilted ? 60 : 0, bearing: tilted ? -20 : 0, duration: 800 }); }
      if (a === 'add') { adding = true; nm.hidden = false; nm.focus(); st.textContent = T.addH; }
      if (a === 'dl') { var u = URL.createObjectURL(new Blob([JSON.stringify({ type: 'FeatureCollection', features: feats.concat(routeGeo ? [{ type: 'Feature', properties: { name: 'route' }, geometry: routeGeo }] : []) })], { type: 'application/geo+json' })); var x = document.createElement('a'); x.href = u; x.download = (TITLE || 'map') + '.geojson'; document.body.appendChild(x); x.click(); x.remove(); }
    };
  });
  map.on('click', function (e) {
    if (!adding) return; adding = false; st.textContent = ''; var n = nm.value.trim(); nm.value = ''; nm.hidden = true;
    var P = addPlace({ label: n || T.add.replace('＋ ', '') }, [e.lngLat.lng, e.lngLat.lat]); select(places.indexOf(P), false); if (routeOn) route(); else summary();
  });

  // ---------- load what Vax put on the map: places in their order, then the route (its stops become the route order)
  var markers = SPEC.markers || [], routes = SPEC.routes || [];
  prefetch().then(function () { return Promise.all(markers.map(function (p) { return late(pt(p)); })); }).then(function (lls) {
    lls.forEach(function (ll, i) { if (ll) addPlace(markers[i], ll, true); else st.textContent = T.nf + (markers[i].q || markers[i].label || ''); });
    var r0 = routes[0];
    var areaJobs = (SPEC.areas || []).map(function (a, i) {
      var c = a.color || COL[(i + 3) % COL.length];
      if (a.points && a.points.length > 2) return Promise.all(a.points.map(pt)).then(function (ps) { ps = ps.filter(Boolean); if (ps.length >= 3) { ps.push(ps[0]); addArea(c, ps, a.label); } });
      return pt(a).then(function (ll) { if (ll) addArea(c, circle(ll, a.radius_m || 1000), a.label); });
    });
    var routeJob = r0 && r0.points && r0.points.length > 1 ? Promise.all(r0.points.map(pt)).then(function (ps) {
      // the route's stops: reuse a place at the same spot, add the rest as places; order = the route's order
      var order = [];
      ps.forEach(function (ll, k) {
        if (!ll) return;
        if (k === ps.length - 1 && order.length > 1 && km(order[0].ll, ll) < 0.3) { loop = true; return; }
        var P = places.filter(function (x) { return order.indexOf(x) < 0; }).find(function (x) { return km(x.ll, ll) < 0.3; });
        if (!P) { var lbl = typeof r0.points[k] === 'string' ? r0.points[k].split(',')[0] : ''; if (order.length && km(order[order.length - 1].ll, ll) < 0.3) return; P = addPlace({ label: lbl }, ll, true); }
        if (order.indexOf(P) < 0) order.push(P);
      });
      if (order.length > 1) { places = order.concat(places.filter(function (x) { return order.indexOf(x) < 0; })); places.forEach(function (P) { P.inRoute = order.indexOf(P) >= 0; }); routeOn = true; if (r0.color) routeColor = r0.color; }
    }) : Promise.resolve();
    return Promise.all(areaJobs.concat([routeJob]));
  }).then(function () {
    render(); info();
    if (!bounds) {
      if (Array.isArray(SPEC.center)) map.jumpTo({ center: [SPEC.center[1], SPEC.center[0]], zoom: SPEC.zoom || 12 });
      else if (typeof SPEC.center === 'string') pt(SPEC.center).then(function (ll) { if (ll) map.jumpTo({ center: ll, zoom: SPEC.zoom || 12 }); });
    } else fit();
    if (routeOn) route(); else summary();
  });
  render(); summary();
})();
