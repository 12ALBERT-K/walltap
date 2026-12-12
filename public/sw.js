self.addEventListener("install", (event) => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

function toUrl(data) {
  const raw = (data && data.url) || "/";
  try { return new URL(raw, self.location.origin).toString(); } catch (_) { return self.location.origin + "/"; }
}

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (_) { data = { body: event.data ? event.data.text() : "" }; }
  const title = data.title || "Walltap";
  const options = {
    body: data.body || "New activity",
    tag: data.tag || "walltap",
    renotify: !!data.renotify,
    requireInteraction: !!data.requireInteraction,
    data: { url: toUrl(data), type: data.type || "" },
    icon: "/logo.png",
    badge: "/logo.png"
  };
  event.waitUntil((async () => {
    await self.registration.showNotification(title, options);
    if (self.registration.setAppBadge && typeof data.unread === "number") {
      try { await self.registration.setAppBadge(data.unread); } catch (_) {}
    }
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil((async () => {
    const all = await clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of all) {
      if ("focus" in client) {
        try {
          await client.focus();
          if ("navigate" in client && url) await client.navigate(url);
          return;
        } catch (_) {}
      }
    }
    if (clients.openWindow) await clients.openWindow(url);
  })());
});
