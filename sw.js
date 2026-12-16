// Offline-Fähigkeit: App-Dateien zwischenspeichern; Notizen liegen in der Browser-Datenbank, nicht hier.
const CACHE='heftnotizen-v31';
const FILES=['./','./index.html','./manifest.webmanifest','./icon-192.png','./icon-512.png','./lib/jspdf.umd.min.js','./lib/pdf.min.mjs','./lib/pdf.worker.min.mjs','./lib/html-to-image.js','./lib/gn-import.js','./lib/gn-export.js'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n!==CACHE).map(n=>caches.delete(n)))).then(()=>self.clients.claim()))});
// Erst Netz (damit Updates sofort ankommen), ohne Netz aus dem Zwischenspeicher
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin)return;
  // no-cache: am Server nachfragen statt den HTTP-Cache (GitHub Pages: 10 min) zu nutzen
  e.respondWith(fetch(e.request.url,{cache:'no-cache',credentials:'same-origin'}).then(r=>{const c=r.clone();caches.open(CACHE).then(x=>x.put(e.request,c));return r}).catch(()=>caches.match(e.request,{ignoreSearch:true}).then(r=>r||caches.match('./index.html'))));
});
