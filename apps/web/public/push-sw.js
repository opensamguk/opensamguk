// 브라우저 알림만 맡는 서비스 워커(INT-32). 화면이나 요청은 저장하지도 가로채지도 않는다.
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data?.json() ?? {};
  } catch {
    // 풀지 못한 알림은 제목만 보인다.
  }
  const text = (value) => (typeof value === 'string' ? value : '');
  event.waitUntil(
    self.registration.showNotification(text(data.title) || '오픈삼국', {
      body: text(data.body),
      tag: text(data.tag) || undefined,
      data: { url: text(data.url) },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const home = `${self.location.origin}/lobby`;
  let url = home;
  try {
    const asked = new URL(event.notification.data?.url || home, home);
    // 다른 사이트의 주소는 열지 않는다.
    if (asked.origin === self.location.origin) url = asked.href;
  } catch {
    // 주소가 아니면 로비를 연다.
  }
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const open = windows.find((client) => client.url.startsWith(url));
      return open ? open.focus() : self.clients.openWindow(url);
    }),
  );
});
