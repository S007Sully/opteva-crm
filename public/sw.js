// Minimal service worker: makes the CRM installable and shows a friendly page when offline.
// Signed-in pages are never cached, so nobody sees stale data or another person's data.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  if (e.request.mode !== "navigate") return;
  e.respondWith(fetch(e.request).catch(() => new Response(
    '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:system-ui;display:grid;place-items:center;min-height:100vh;margin:0;background:#182b63;color:#fff;text-align:center"><div><h1>You are offline</h1><p>opteva CRM needs a connection. Try again in a moment.</p></div>',
    { headers: { "Content-Type": "text/html" } })));
});
