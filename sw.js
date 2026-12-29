// Service Worker: liefert p/<name>.<endung> aus, indem er m/<name> holt und entschlüsselt
const TYP = {webp:'image/webp', jpg:'image/jpeg', mp4:'video/mp4', m4a:'audio/mp4'};
const merke = new Map(); // zuletzt entschlüsselte Dateien (Audio/Video werden stückweise angefragt)
const MAX = 40 * 1024 * 1024; // höchstens so viel im Speicher halten

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

// Schlüssel, den die Seite abgelegt hat
const schluessel = () => new Promise((ok, no) => {
  const o = indexedDB.open('garten', 1); o.onupgradeneeded = () => o.result.createObjectStore('k'); o.onerror = no;
  o.onsuccess = () => { const r = o.result.transaction('k').objectStore('k').get('seite'); r.onsuccess = () => { o.result.close(); ok(r.result); }; r.onerror = no; };
});

async function klartext(name){
  if(!merke.has(name)){
    const lade = (async () => {
      const a = await fetch('m/' + name); if(!a.ok) throw new Error(a.status);
      const b = await a.arrayBuffer();
      return crypto.subtle.decrypt({name:'AES-GCM', iv:b.slice(0,12)}, await schluessel(), b.slice(12));
    })();
    merke.set(name, lade);
    lade.then(async () => { // älteste Einträge verwerfen, wenn es zu viel wird
      let summe = 0; const alle = [...merke].reverse();
      for(const [n, p] of alle){ summe += (await p).byteLength; if(summe > MAX && n !== name) merke.delete(n); }
    }).catch(() => merke.delete(name));
  }
  return merke.get(name);
}

self.addEventListener('fetch', e => {
  const treffer = new URL(e.request.url).pathname.match(/\/p\/([a-f0-9]+)\.(webp|jpg|mp4|m4a)$/);
  if(!treffer) return; // alles andere normal laden
  e.respondWith((async () => {
    try {
      const daten = await klartext(treffer[1]), laenge = daten.byteLength;
      const kopf = {'content-type': TYP[treffer[2]], 'accept-ranges': 'bytes', 'cache-control': 'no-store'};
      // Safari fragt Audio/Video in Ausschnitten an (Range)
      const r = /bytes=(\d*)-(\d*)/.exec(e.request.headers.get('range') || '');
      if(!r) return new Response(daten, {headers: {...kopf, 'content-length': laenge}});
      const von = r[1] ? +r[1] : laenge - +r[2], bis = r[1] && r[2] ? Math.min(+r[2], laenge - 1) : laenge - 1;
      return new Response(daten.slice(von, bis + 1), {status: 206, headers: {...kopf, 'content-range': `bytes ${von}-${bis}/${laenge}`, 'content-length': bis - von + 1}});
    } catch { return new Response('', {status: 404}); }
  })());
});
