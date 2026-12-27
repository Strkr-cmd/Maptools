window.__clicks=[];window.__pops=[];
(function(){const chain=o=>Object.assign(o,{addTo(){return o},bindPopup(){return o},on(e,f){if(e==='click')window.__clicks.push({o,f});return o},bindTooltip(){return o}});
window.L={map(){const m={getZoom(){return window.__zoom||9},getBounds(){return{contains(){return true}}},removeLayer(){},setView(){return m},invalidateSize(){},fitBounds(){},closePopup(){document.querySelectorAll('.mockpop').forEach(x=>x.remove())},on(e,f){if(e==='click')window.__mapclick=f;return m}};return m},
tileLayer(){return chain({})},featureGroup(){const g=chain({ls:[],clearLayers(){g.ls=[];window.__clicks=[]},getLayers(){return g.ls},getBounds(){return{}}});return g},
layerGroup(){return chain({clearLayers(){}})},circleMarker(ll,opt){const o=chain({ll,opt,setLatLng(){},bindPopup(){return o}});o.addTo=g=>{if(g&&g.ls)g.ls.push(o);return o};return o},
marker(){return chain({setLatLng(){}})},control:{layers(){return chain({})},zoom(){return chain({})}},divIcon(){return{}},polyline(){return chain({})},
popup(){const p={setLatLng(){return p},setContent(d){p.d=d;return p},openOn(){document.querySelectorAll('.mockpop').forEach(x=>x.remove());p.d.classList.add('mockpop');document.body.appendChild(p.d);return p}};return p}};})();
;(function(){ if(!window.L) return; const L=window.L;
  L.latLngBounds = L.latLngBounds || (pts => ({ extend(){ return this; }, pts }));
  const mk = L.map; L.map = function(){ const m = mk.apply(this, arguments); m.panTo = m.panTo || (()=>m); m.remove = m.remove || (()=>{}); m.setView = m.setView || (()=>m); window.__pm = m; return m; };
  const mm = L.marker; L.marker = function(ll, o){ const r = mm ? mm.apply(this, arguments) : {}; r.addTo = r.addTo || (()=>r); r.remove = r.remove || (()=>{}); r.__ll = ll; r.__o = o; window.__sel = r; return r; };
  const cm = L.circleMarker; L.circleMarker = function(){ const r = cm.apply(this, arguments); r.on = r.on || (()=>r); return r; };
})();
;(function(){ const L=window.L; if(!L) return; const pl=L.polyline; L.polyline=function(){ const r=pl.apply(this, arguments); r.getBounds = r.getBounds || (()=>L.latLngBounds([])); return r; }; })();
