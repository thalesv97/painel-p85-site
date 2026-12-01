/* Painel P-85 — service worker.
   Tudo que o app Dash pede sob <site>/app/ (a página, os scripts, os estilos, os logos e os
   callbacks) é entregue pelo Python que roda no worker da página principal. O resto do site
   (index.html, worker.js, relatórios) vai direto para a rede. */
'use strict';
const BASE = new URL('./', self.registration.scope).pathname;
const APP = BASE + 'app/';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || !u.pathname.startsWith(APP)) return;
  e.respondWith(atender(e.request, u));
});

async function anfitriao() {
  const janelas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return janelas.find(c => { const p = new URL(c.url).pathname; return p === BASE || p === BASE + 'index.html'; });
}

async function atender(req, u) {
  const host = await anfitriao();
  if (!host) {
    // Abriram um endereço do app direto: volta para a página principal, que sobe o Python.
    if (req.mode === 'navigate') return Response.redirect(BASE + '#/' + u.pathname.slice(APP.length), 302);
    return new Response('Painel não carregado', { status: 503 });
  }
  const corpo = ['GET', 'HEAD'].includes(req.method) ? null : await req.arrayBuffer();
  const canal = new MessageChannel();
  const resposta = new Promise(ok => { canal.port1.onmessage = ev => ok(ev.data); });
  host.postMessage({
    tipo: 'req', method: req.method, path: '/' + u.pathname.slice(APP.length), query: u.search.slice(1),
    headers: [...req.headers].filter(([k]) => !/^(host|cookie)$/i.test(k)), body: corpo,
  }, [canal.port2].concat(corpo ? [corpo] : []));
  const r = await resposta;
  return new Response([204, 304].includes(r.status) ? null : r.body, { status: r.status, headers: r.headers });
}
