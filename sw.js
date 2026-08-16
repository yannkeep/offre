/*!
 * sw.js — service worker.
 *
 * Stratégie : « stale-while-revalidate » sur la coquille de l'application.
 * L'application se sert d'abord du cache (démarrage instantané, hors-ligne
 * garanti), puis rafraîchit en arrière-plan quand le réseau est là.
 *
 * Aucune donnée utilisateur ne transite ici : les documents vivent dans
 * IndexedDB, jamais dans le cache HTTP.
 */

var VERSION = 'recrue-zone-v1.0.0';

var SHELL = [
  './',
  './index.html',
  './assets/app.css',
  './assets/app.js',
  './assets/editor.js',
  './assets/highlight.js',
  './assets/markdown.js',
  './assets/storage.js',
  './manifest.webmanifest',
  './markdown/index.json'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(VERSION)
      .then(function (cache) { return cache.addAll(SHELL); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        return key === VERSION ? null : caches.delete(key);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;

  var url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(request).then(function (cached) {
      var network = fetch(request).then(function (response) {
        if (response && response.status === 200 && response.type === 'basic') {
          var copy = response.clone();
          caches.open(VERSION).then(function (cache) { cache.put(request, copy); });
        }
        return response;
      }).catch(function () {
        return cached || caches.match('./index.html');
      });

      return cached || network;
    })
  );
});
