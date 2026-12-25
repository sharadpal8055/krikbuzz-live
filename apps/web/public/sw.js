const CACHE_NAME = "krikbuzz-shell-v3";
const APP_SHELL = ["/", "/manifest.json", "/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(async (cache) => {
        await cache.addAll(APP_SHELL);
        const shell = await cache.match("/");
        if (!shell) throw new Error("App shell was not cached");

        const html = await shell.text();
        const assetUrls = Array.from(
          html.matchAll(/(?:src|href)="([^"]+)"/g),
          (match) => new URL(match[1], self.location.origin)
        )
          .filter(
            (url) =>
              url.origin === self.location.origin &&
              (url.pathname.startsWith("/_next/static/") ||
                url.pathname === "/manifest.json" ||
                url.pathname === "/icon.svg")
          )
          .map((url) => url.href);

        await Promise.allSettled(
          [...new Set(assetUrls)].map(async (url) => {
            const response = await fetch(url);
            if (response.ok) await cache.put(url, response);
          })
        );
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/ws") ||
    url.pathname.includes("webpack-hmr") ||
    url.pathname.includes("hot-update")
  ) {
    return;
  }

  const cacheSuccessfulResponse = (response) => {
    if (response.ok) {
      const cachedResponse = response.clone();
      event.waitUntil(
        caches
          .open(CACHE_NAME)
          .then((cache) => cache.put(request, cachedResponse))
      );
    }
    return response;
  };

  if (request.mode === "navigate" || APP_SHELL.includes(url.pathname)) {
    event.respondWith(
      fetch(request)
        .then(cacheSuccessfulResponse)
        .catch(() =>
          caches.match(request).then((cached) => cached || caches.match("/"))
        )
    );
    return;
  }

  if (url.pathname.startsWith("/_next/static/") || url.pathname.endsWith(".svg")) {
    event.respondWith(
      fetch(request)
        .then(cacheSuccessfulResponse)
        .catch(() => caches.match(request))
    );
  }
});

self.addEventListener("push", (event) => {
  let data = {
    title: "WICKET!",
    body: "A wicket just fell in Krikbuzz Live.",
    url: "/",
    tag: "krikbuzz-wicket",
  };
  if (event.data) {
    try {
      data = { ...data, ...event.data.json() };
    } catch {
      data.body = event.data.text() || data.body;
    }
  }

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: "/icon.svg",
      badge: "/icon.svg",
      tag: data.tag,
      renotify: true,
      data: { url: data.url || "/" },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || "/";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});