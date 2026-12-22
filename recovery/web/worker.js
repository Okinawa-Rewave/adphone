/* Only immutable UI assets. No messages, positions, remote requests, or login pages. */
const base = self.registration.scope;
const prefix = "adphone-" + base + "-";
const current = prefix + "__REVISION__";
const urls = ["index.html", "icon.svg", "manifest.webmanifest"].map(path => new URL(path, base).href);

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const pages = await Promise.all(urls.map(async url => {
      const res = await fetch(url, { cache: "no-store", redirect: "error" });
      if (!res.ok || res.url !== url) throw Error("Unavailable asset");
      if (url === urls[0]) {
        // A signed-in hosting gateway may intercept navigation. Only store our HTML.
        const page = await res.clone().text();
        if (!page.includes('name="adphone-offline" content="__REVISION__"')) throw Error("Unexpected page");
      }
      return res;
    }));
    const store = await caches.open(current);
    await Promise.all(pages.map((response, i) => store.put(urls[i], response)));
    await self.skipWaiting();
  })());
});
self.addEventListener("activate", event => event.waitUntil((async () => {
  for (const key of await caches.keys()) {
    if (key.startsWith(prefix) && key !== current) await caches.delete(key);
  }
  await self.clients.claim();
})()));
self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  url.hash = "";
  const file = url.href === base ? urls[0] : url.href;
  if (!urls.includes(file)) return;
  event.respondWith((async () => {
    const cache = await caches.open(current);
    if (event.request.mode === "navigate") {
      try {
        const fresh = await fetch(event.request);
        if (fresh.ok || fresh.redirected || fresh.status < 500) return fresh;
      } catch { /* offline */ }
    }
    return (await cache.match(file)) || fetch(event.request);
  })());
});
