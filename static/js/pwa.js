// Registra il service worker: rende il sito installabile come app ("Aggiungi a schermata Home")
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
    });
}
