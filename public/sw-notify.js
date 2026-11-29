self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification && event.notification.data ? event.notification.data : {};
  const targetParams = new URLSearchParams();
  if (data.bookId) {
    targetParams.set('openBook', String(data.bookId));
  }
  if (data.chapterId) {
    targetParams.set('openChapter', String(data.chapterId));
  }
  const targetUrl = targetParams.toString() ? `/?${targetParams.toString()}` : '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsList) => {
      for (const client of clientsList) {
        if ('focus' in client) {
          client.focus();
          client.postMessage({
            type: 'MIELLE_NOTIFICATION_CLICK',
            bookId: data.bookId || '',
            chapterId: data.chapterId || '',
          });
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
