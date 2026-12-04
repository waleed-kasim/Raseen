/* Cross-Origin Isolation Service Worker for GitHub Pages (enables SharedArrayBuffer / multi-threaded WASM) */
if (typeof window === 'undefined') {
  self.addEventListener('install', () => self.skipWaiting());
  self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

  self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') {
      return;
    }

    event.respondWith(
      fetch(req)
        .then((res) => {
          if (!res || res.status === 0) return res;
          const headers = new Headers(res.headers);
          headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
          headers.set('Cross-Origin-Opener-Policy', 'same-origin');
          return new Response(res.body, {
            status: res.status,
            statusText: res.statusText,
            headers,
          });
        })
        .catch(() => fetch(req))
    );
  });
} else {
  (() => {
    if (window.crossOriginIsolated) return;
    if (window.location.protocol !== 'https:' || !window.isSecureContext) return;
    if (!('serviceWorker' in navigator)) return;

    const reloadedKey = 'raseen.coi.reloaded';
    navigator.serviceWorker
      .register('./coi-serviceworker.js')
      .then((reg) => {
        if (reg.active && !navigator.serviceWorker.controller && !sessionStorage.getItem(reloadedKey)) {
          sessionStorage.setItem(reloadedKey, '1');
          window.location.reload();
          return;
        }
        reg.addEventListener('updatefound', () => {
          const worker = reg.installing;
          if (!worker) return;
          worker.addEventListener('statechange', () => {
            if (worker.state === 'activated' && !window.crossOriginIsolated && !sessionStorage.getItem(reloadedKey)) {
              sessionStorage.setItem(reloadedKey, '1');
              window.location.reload();
            }
          });
        });
      })
      .catch(() => {
        // Fallback silently to single-thread WASM if SW is blocked
      });
  })();
}
