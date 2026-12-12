// Abide 서비스 워커: 앱 화면과 성경 본문을 휴대폰에 저장해서 인터넷이 없어도 열리게 해요.
// 앱을 고쳐서 다시 올릴 때 VERSION 숫자를 올리면 휴대폰의 앱도 새 버전으로 바뀌어요.
const VERSION = "abide-v5";
const SHELL = ["./", "index.html", "style.css", "config.js", "content.js", "app.js", "manifest.webmanifest",
  "data/books.json", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png"];
const BIBLE = "abide-bible-v1"; // 성경 본문은 바뀌지 않으니 따로 오래 보관해요

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== BIBLE && k !== "abide-fonts").map(k => caches.delete(k))))
    .then(() => self.clients.claim())
    .then(() => warmBible()));
});

// 설치 직후 66권 본문을 조금씩 미리 받아 둬요 (처음 한 번만)
async function warmBible() {
  const c = await caches.open(BIBLE);
  for (let b = 0; b < 66; b++) {
    const url = new URL("data/bk/" + b + ".json", self.registration.scope).href;
    if (await c.match(url)) continue;
    try { const r = await fetch(url); if (r.ok) await c.put(url, r); } catch (e) { return; }
  }
}

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // 성경 본문: 저장된 것을 먼저
  if (url.origin === location.origin && url.pathname.includes("/data/bk/")) {
    e.respondWith(caches.open(BIBLE).then(async c => (await c.match(req)) || fetch(req).then(r => { if (r.ok) c.put(req, r.clone()); return r; })));
    return;
  }
  // 글꼴: 저장된 것을 먼저
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    e.respondWith(caches.open("abide-fonts").then(async c => (await c.match(req)) || fetch(req).then(r => { if (r.ok || r.type === "opaque") c.put(req, r.clone()); return r; })));
    return;
  }
  // 앱 화면: 인터넷이 되면 새 것, 안 되면 저장된 것
  if (url.origin === location.origin) {
    e.respondWith(fetch(req).then(r => { if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(req, copy)); } return r; })
      .catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match("index.html"))));
  }
});
