// Giữ app chạy được khi mất mạng. Bài đã mở (a/*.json) được giữ lại để đọc offline.
const C = 'docbao-v16';
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png', 'bocbai.js', 'readability.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(C).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))))); self.skipWaiting(); });
self.addEventListener('activate', e => e.waitUntil((async () => {
  const old = (await caches.keys()).filter(k => k !== C);
  // Mang nội dung bài đã tải sang bản mới (trước đây bị xoá theo bản cũ, làm mất cả bài đã lưu)
  try {
    const to = await caches.open(C);
    for (const k of old.filter(k => k.startsWith('docbao-'))) {
      const from = await caches.open(k), reqs = (await from.keys()).filter(r => /\/a\/[^/]+\.json$/.test(new URL(r.url).pathname)).slice(-800);
      await Promise.all(reqs.map(async r => { const x = await from.match(r); if (x) await to.put(r, x); }));
    }
  } catch {}
  await Promise.all(old.filter(k => k.startsWith('docbao-')).map(k => caches.delete(k)));
  await self.clients.claim();
  // Bản trước v12 chưa biết tự tải lại: tải lại giúp
  if (old.some(k => +k.replace('docbao-v', '') < 12)) for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url).catch(() => {});
})()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (/\/(news|digest)\.json$/.test(u.pathname)) return;        // trang tự lo bản offline
  if (/\/a\/[^/]+\.json$/.test(u.pathname)) {                    // nội dung bài: không đổi, ưu tiên cache
    e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(C).then(c => c.put(e.request, copy)); }
      return r;
    })));
    return;
  }
  // Trang chính: luôn hỏi lại máy chủ, không dùng bản trình duyệt giữ tạm (GitHub cho giữ 10 phút)
  const get = e.request.mode === 'navigate' ? fetch(e.request.url, { cache: 'no-cache' }) : fetch(e.request);
  e.respondWith(get.then(r => { const copy = r.clone(); caches.open(C).then(c => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
