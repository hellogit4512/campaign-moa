// 갤러리에서 '공유 → 리뷰 작성기'로 보낸 사진을 받는다. 사진은 이 기기 안에만 잠깐 두고, 페이지가 읽으면 지운다.
// 페이지 자체는 저장해 두지 않는다 (항상 GitHub의 최신 화면을 연다).
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  const scope = new URL(self.registration.scope);
  if (e.request.method !== "POST" || url.origin !== scope.origin || url.pathname !== `${scope.pathname}share`) return;
  e.respondWith((async () => {
    try {
      const files = (await e.request.formData()).getAll("photos").filter((f) => f && f.size);
      await caches.delete("rw-shared");
      const cache = await caches.open("rw-shared");
      for (const [i, f] of files.slice(0, 10).entries()) {
        await cache.put(new URL(`shared/${i}`, scope).href, new Response(f, { headers: { "content-type": f.type || "image/jpeg" } }));
      }
    } catch {}
    return Response.redirect(new URL("./?shared=1", scope).href, 303);
  })());
});
