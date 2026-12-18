// Service worker della PWA: rende il sito installabile e mostra una pagina di cortesia se il server non risponde.
// Salva in cache SOLO l'interfaccia (/_static/: grafica e script). File, elenchi, API e cassaforte
// non passano mai dalla cache: i dati (soprattutto quelli decifrati) non restano sul telefono.

const CACHE = 'mpc-shell-v3';
const OFFLINE_PAGE = '/_static/offline.html';
const PRECACHE = [
    OFFLINE_PAGE,
    '/_static/img/icon-192.png',
    '/_static/img/MyPersonalLogo.webp',
];

self.addEventListener('install', (event) => {
    event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;

    // Pagine: sempre dal server; se non risponde, pagina "offline"
    if (req.mode === 'navigate') {
        event.respondWith(fetch(req).catch(() => caches.match(OFFLINE_PAGE)));
        return;
    }

    // Icone e immagini dell'interfaccia: subito dalla cache (niente attesa sul tunnel),
    // intanto si controlla in sottofondo se sono cambiate, per la volta successiva
    if (url.pathname.startsWith('/_static/img/')) {
        event.respondWith(caches.open(CACHE).then(async cache => {
            const cached = await cache.match(req);
            const update = fetch(req)
                .then(res => {
                    if (res.ok) cache.put(req, res.clone());
                    return res;
                })
                .catch(() => cached);
            if (cached) {
                event.waitUntil(update);
                return cached;
            }
            return update;
        }));
        return;
    }

    // Resto dell'interfaccia (HTML, JS, CSS): prima la rete (così gli aggiornamenti si vedono subito), la cache solo come riserva
    if (url.pathname.startsWith('/_static/')) {
        event.respondWith(
            fetch(req)
                .then(res => {
                    if (res.ok) {
                        const copy = res.clone();
                        caches.open(CACHE).then(cache => cache.put(req, copy));
                    }
                    return res;
                })
                .catch(() => caches.match(req))
        );
    }
    // Tutto il resto (file, API, cassaforte): nessuna gestione, il browser va direttamente al server
});
