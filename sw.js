// Service Worker: liefert "app" (die Seite) und p/<name>.<endung> (Medien) entschlüsselt aus
const TYP = {webp:'image/webp', jpg:'image/jpeg', mp4:'video/mp4', m4a:'audio/mp4'};
const merke = new Map(); // zuletzt entschlüsselte Dateien (Audio/Video werden stückweise angefragt)
const MAX = 40 * 1024 * 1024; // höchstens so viel im Speicher halten

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

// Wert aus der Datenbank: "geheim" = Schlüsseltext, "seite" = fertiger Schlüssel eines älteren Laders
const lies = name => new Promise((ok, no) => {
  const o = indexedDB.open('garten', 1); o.onupgradeneeded = () => o.result.createObjectStore('k'); o.onerror = () => no(o.error);
  o.onsuccess = () => { const r = o.result.transaction('k').objectStore('k').get(name); r.onsuccess = () => { o.result.close(); ok(r.result); }; r.onerror = () => no(r.error); };
});
let merkSchluessel; // AES-Schlüssel nur im Speicher
async function schluessel(){
  if(!merkSchluessel){
    const text = await lies('geheim');
    if(!text){ // alter Lader noch im Browser-Cache
      const alt = await lies('seite'); if(!alt) throw new Error('kein Schlüssel');
      return alt;
    }
    const raw = Uint8Array.from(atob(text.replace(/-/g,'+').replace(/_/g,'/')), c => c.charCodeAt(0));
    const hk = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
    merkSchluessel = await crypto.subtle.deriveKey({name:'HKDF', hash:'SHA-256', salt:new Uint8Array(32), info:new TextEncoder().encode('seite')}, hk, {name:'AES-GCM', length:256}, false, ['decrypt']);
  }
  return merkSchluessel;
}
async function oeffne(url){ // Datei holen und entschlüsseln (erste 12 Byte = IV)
  const a = await fetch(url, {cache:'no-cache'}); if(!a.ok) throw new Error(url.split('/')[0] + ' ' + a.status);
  const b = await a.arrayBuffer();
  return crypto.subtle.decrypt({name:'AES-GCM', iv:new Uint8Array(b, 0, 12)}, await schluessel(), new Uint8Array(b, 12));
}
const seite = async () => new TextDecoder().decode(await oeffne('seite.bin'));

async function klartext(name){
  if(!merke.has(name)){
    const lade = oeffne('m/' + name);
    merke.set(name, lade);
    lade.then(async () => { // älteste Einträge verwerfen, wenn es zu viel wird
      let summe = 0; const alle = [...merke].reverse();
      for(const [n, p] of alle){ summe += (await p).byteLength; if(summe > MAX && n !== name) merke.delete(n); }
    }).catch(() => merke.delete(name));
  }
  return merke.get(name);
}

self.addEventListener('fetch', e => {
  const pfad = new URL(e.request.url).pathname;
  const fehler = x => new Response(String(x && (x.message || x.name)), {status: 500});
  if(pfad.endsWith('/app')) return e.respondWith(seite().then(
    html => new Response(html, {headers: {'content-type':'text/html; charset=utf-8', 'cache-control':'no-store'}}),
    () => fetch(e.request))); // ohne Schlüssel: app.html vom Server
  if(pfad.endsWith('/p/probe')) return e.respondWith((async () => { // Selbsttest für den Lader
    try { const bild = (await seite()).match(/p\/[a-f0-9]+\.webp/)[0]; await klartext(bild.slice(2, -5)); return new Response(bild); }
    catch(x){ return fehler(x); }
  })());
  const treffer = pfad.match(/\/p\/([a-f0-9]+)\.(webp|jpg|mp4|m4a)$/);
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
    } catch(x) { return fehler(x); }
  })());
});
