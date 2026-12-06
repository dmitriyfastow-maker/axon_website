// 05.12 (audit): games and apps run in a sandboxed frame (no access to the browser's own storage), so every one that
// saves a record or a list crashed on start with «SecurityError: localStorage … Access is denied» — in the chat and in the
// server run check (task «Змейка с уровнями» marked failed). This shim gives such a page a working localStorage /
// sessionStorage: kept in memory, and — inside the workspace — saved by the workspace page itself (postMessage
// {vxAppLs}), so records survive a reload. Only switched on when the real storage is denied; a downloaded file is untouched.
export function storageShim(init: Record<string, string> = {}): string {
  const data = JSON.stringify(init).replace(/</g, '\\u003c');
  return '<scr' + 'ipt>(function(){try{window.localStorage.getItem("_");return}catch(e){}' +
    'function mk(init,save){var d=init||{},H=Object.prototype.hasOwnProperty;' +
    'var api={getItem:function(k){k=String(k);return H.call(d,k)?d[k]:null},setItem:function(k,v){d[String(k)]=String(v);save&&save(d)},' +
    'removeItem:function(k){delete d[String(k)];save&&save(d)},clear:function(){d={};save&&save(d)},key:function(i){return Object.keys(d)[i]||null}};' +
    'if(typeof Proxy!=="function"){Object.defineProperty(api,"length",{get:function(){return Object.keys(d).length}});return api}' +
    'return new Proxy(api,{get:function(t,p){if(p==="length")return Object.keys(d).length;if(H.call(api,p))return api[p];return typeof p==="string"&&H.call(d,p)?d[p]:undefined},' +
    'set:function(t,p,v){api.setItem(p,v);return true},deleteProperty:function(t,p){api.removeItem(p);return true},' +
    'has:function(t,p){return H.call(api,p)||H.call(d,p)},ownKeys:function(){return Object.keys(d)},getOwnPropertyDescriptor:function(t,p){return H.call(d,p)?{value:d[p],enumerable:true,configurable:true,writable:true}:undefined}})}' +
    'var send=function(d){try{var s=JSON.stringify(d);if(s.length<60000)parent.postMessage({vxAppLs:s},"*")}catch(e){}};' +
    'try{Object.defineProperty(window,"localStorage",{value:mk(' + data + ',send),configurable:true})}catch(e){}' +
    'try{Object.defineProperty(window,"sessionStorage",{value:mk({},null),configurable:true})}catch(e){}})()</scr' + 'ipt>';
}

/** Puts the shim first inside <head> (or at the very top), before any of the page's own scripts. */
export function withStorage(html: string, init: Record<string, string> = {}): string {
  const s = storageShim(init);
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (h) => h + s) : s + html;
}
