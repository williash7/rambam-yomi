'use strict';

// Never cache the site's pages, slides, authentication responses, or progress.
// If an installed window is opened without internet, show a generic message only.
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.mode !== 'navigate') return;
  if (new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(fetch(request).catch(() => new Response(
    '<!doctype html><html lang="he" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>רמב״ם יומי</title><main><h1>צריך חיבור לאינטרנט</h1><p>התחבר לאינטרנט כדי לפתוח את רמב״ם יומי.</p><a href="./">לנסות שוב</a></main></html>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
  )));
});
