/* Service worker só das notificações: mostra o resumo do dia mesmo no celular e, no clique, leva ao To Do.
   Não guarda nem intercepta nenhuma página. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const destino = new URL(e.notification.data.url, self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((janelas) => {
    const aberta = janelas.find((j) => j.url.split(/[?#]/)[0] === destino);
    return aberta ? aberta.focus() : self.clients.openWindow(destino);
  }));
});
