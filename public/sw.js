// v7: 온라인 팀 링크와 개발 중 바뀔 수 있는 빌드 조각을 제외합니다.
const CACHE_VERSION = "worship-together-v7";
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const PAGE_CACHE = `${CACHE_VERSION}-pages`;
const BUILD_CACHE = `${CACHE_VERSION}-build`;
/** 오프라인용으로 보관하는 방문 화면 수. 넘치면 오래된 것부터 지웁니다. */
const MAX_PAGES = 30;
/** 보관하는 빌드 코드 조각 수. 배포마다 해시가 바뀌어 쌓이므로 넘치면 오래된 것부터 지웁니다. */
const MAX_BUILD_ENTRIES = 300;
/** 응답 전체를 확인할 수 있는 크기의 화면만 보관합니다. */
const PAGE_SCAN_BYTES = 512 * 1024;
/**
 * 불러오는 중 화면(app/loading.tsx) 때문에 화면은 먼저 200 으로 흘러나가고, 그 뒤의 redirect() · notFound() · 오류도
 * 200 으로 끝납니다. 그런 화면이 좋은 보관본을 덮어쓰지 않도록, HTML 안의 다음 표시가 있으면 보관하지 않습니다.
 * (Next 16 개발 · 배포 서버에서 직접 확인한 표시만 씁니다)
 * - NEXT_REDIRECT: redirect() (예: 로그아웃 상태의 /live/… → /login)
 * - NEXT_HTTP_ERROR_FALLBACK: notFound() (예: 없는 /session/…, "NEXT_HTTP_ERROR_FALLBACK;404")
 * - $RX( : 서버 화면 그리기가 오류로 끝나 브라우저에서 다시 그리라는 React 지시 (위 두 경우와 일반 오류 모두)
 * - E{\"digest\" : 서버 컴포넌트 오류 줄 (위 세 경우 모두)
 */
const ERROR_PAGE_MARKERS = ["NEXT_REDIRECT", "NEXT_HTTP_ERROR_FALLBACK", "$RX(", 'E{\\"digest\\"'];
const PRACTICE_URL = "/session/drafts/live-preview";
// lib/constants.ts의 연습용 식별자입니다. 다른 세션과 온라인 팀의 주소는 저장하지 않습니다.
const DEMO_SESSION = "/session/00000000-0000-0000-0000-000000000201";
const DEMO_TEAM = "00000000-0000-0000-0000-000000000001";
const GUEST_ROUTES = new Set([
  "/dashboard", "/dashboard/planning", "/dashboard/songs", "/dashboard/songs/library",
  "/dashboard/songs/sheet", "/guide", PRACTICE_URL, DEMO_SESSION, `${DEMO_SESSION}/team`,
]);
const GUEST_PARAMS = new Set(["tab", "team", "setlist", "song", "control", "bar", "scene"]);
const OFFLINE_URL = "/offline.html";
const PRECACHE_URLS = [
  OFFLINE_URL,
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all([
      caches
        .keys()
        .then((cacheNames) =>
          Promise.all(
            cacheNames
              .filter((name) => /^worship-together-v\d+-/.test(name) && !name.startsWith(CACHE_VERSION + "-"))
              .map((cacheName) => caches.delete(cacheName)),
          ),
        ),
      self.registration.navigationPreload
        ? self.registration.navigationPreload.enable().catch(() => {})
        : Promise.resolve(),
      self.clients.claim(),
    ]),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;

  if (request.method !== "GET") {
    return;
  }

  const url = new URL(request.url);

  if (url.origin !== self.location.origin) {
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(networkFirstNavigation(request, event));
    return;
  }

  if (PRECACHE_URLS.includes(url.pathname) && !url.search) {
    event.respondWith(cacheFirst(request, STATIC_CACHE, event));
    return;
  }

  // 해시가 붙은 빌드 조각은 내용이 바뀌지 않으므로 보관본을 먼저 씁니다.
  if (isBuildUrl(url) && !request.headers.has("Authorization") && !request.headers.has("Range")) {
    event.respondWith(cacheFirst(request, BUILD_CACHE, event, MAX_BUILD_ENTRIES));
  }
});

// 첫 설치 · 업데이트와 Next 링크 이동에는 별도의 문서 요청이 없으므로, 열린 화면만 보충합니다.
self.addEventListener("message", (event) => {
  const data = event.data;
  if (data?.type !== "prepare-guest-page" || event.origin !== self.location.origin || typeof data.url !== "string") return;
  let key;
  try {
    key = pageCacheKey(data);
  } catch {
    return;
  }
  if (key) event.waitUntil(prepareGuestPage(key, data.assets).catch(() => {}));
});

async function prepareGuestPage(key, assets) {
  if (!(await readCache(PAGE_CACHE, key))) {
    const response = await fetch(key, { credentials: "omit", redirect: "error", referrerPolicy: "no-referrer" });
    if (response.status !== 200 || !isHtml(response)) return;
    await savePage(key, response);
  }
  if (!Array.isArray(assets) || !assets.length) return;
  // 워커가 제어하기 전에 받은 JS · CSS만 브라우저 HTTP 캐시에서 복사합니다. 재다운로드하지 않습니다.
  const cache = await caches.open(BUILD_CACHE);
  await Promise.allSettled([...new Set(assets)].slice(0, 80).map(async (asset) => {
    const url = new URL(asset);
    if (!isBuildUrl(url)) return;
    if (await readCache(BUILD_CACHE, url.href)) return;
    const response = await fetch(url.href, { mode: "same-origin", cache: "only-if-cached", redirect: "error" });
    if (isPublicBuild(response)) await cache.put(url.href, response);
  }));
  await trimCache(cache, MAX_BUILD_ENTRIES);
}

async function networkFirstNavigation(request, event) {
  const pageKey = pageCacheKey(request);
  try {
    const preloadResponse = await event.preloadResponse;
    const response = preloadResponse || (await fetch(request));

    if (response.status === 200 && !response.redirected && pageKey && isHtml(response)) {
      // 응답을 돌려준 뒤에도 보관이 끝날 때까지 서비스 워커가 멈추지 않게 합니다.
      event.waitUntil(savePage(pageKey, response.clone()));
    }

    return response;
  } catch {
    // 네트워크가 없으면: 이 화면의 마지막 보관본 → 오프라인 안내 순서로 돌려줍니다.
    const cachedPage = pageKey ? await readCache(PAGE_CACHE, pageKey) : undefined;
    return cachedPage || (await readCache(STATIC_CACHE, OFFLINE_URL)) || Response.error();
  }
}

/** 초대 코드, 로그인 콜백, 공개되지 않은 새 경로는 주소도 보관하지 않습니다. */
function pageCacheKey(request) {
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return null;
  if (!GUEST_ROUTES.has(url.pathname)) return null;
  for (const [key, value] of url.searchParams) {
    if (!GUEST_PARAMS.has(key) || url.searchParams.getAll(key).length !== 1) return null;
    if (key === "team" && value !== DEMO_TEAM && !/^[a-f0-9]{32}$/.test(value)) return null;
  }
  url.hash = "";
  return url.toString();
}

function isHtml(response) {
  return /^text\/html\b/i.test(response.headers.get("Content-Type") || "");
}

function isBuildUrl(url) {
  // Next의 배포 식별자 외에 비공개 값이 섞인 쿼리는 저장하지 않습니다.
  return url.origin === self.location.origin && url.pathname.startsWith("/_next/static/") &&
    (!url.search || /^\?dpl=[\w.-]+$/.test(url.search));
}

function isPublicBuild(response) {
  if (response.status !== 200 || response.redirected || isHtml(response)) return false;
  const directives = (response.headers.get("Cache-Control") || "").toLowerCase().split(",").map(value => value.trim());
  const vary = (response.headers.get("Vary") || "").toLowerCase().split(",").map(value => value.trim());
  return directives.includes("public") && directives.includes("immutable") &&
    !directives.some(value => /^(?:private|no-store|no-cache)\b/.test(value)) &&
    !vary.some(value => ["cookie", "authorization", "*"].includes(value));
}

async function savePage(key, response) {
  try {
    // DashboardLayout · TeamModeSkeleton · LivePreview의 비로그인용 HTML에만 남기는 표시입니다.
    const html = await readPage(response.clone());
    if (!html || ERROR_PAGE_MARKERS.some((marker) => html.includes(marker))) return;
    if (!html.includes('data-wt-offline="guest"')) return;
    await putAndTrim(PAGE_CACHE, key, response, MAX_PAGES);
  } catch {
    // 저장 공간 부족 · 도중에 끊긴 응답 등은 조용히 넘깁니다. 다음 방문 때 다시 시도합니다.
  }
}

async function readPage(response) {
  if (!response.body) return null;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      if (bytes > PAGE_SCAN_BYTES) return null;
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

/** 넣고, 넘치면 먼저 넣은 것부터 지웁니다 (cache.keys() 는 넣은 순서). */
async function putAndTrim(cacheName, key, response, maxEntries) {
  const cache = await caches.open(cacheName);
  await cache.put(key, response);
  if (maxEntries) await trimCache(cache, maxEntries);
}

async function trimCache(cache, maxEntries) {
  const keys = await cache.keys();
  for (const old of keys.slice(0, Math.max(0, keys.length - maxEntries))) {
    await cache.delete(old);
  }
}

async function readCache(cacheName, key) {
  try {
    return await caches.match(key, { cacheName });
  } catch {
    // 브라우저가 보관함 접근을 차단해도 온라인 화면의 JS · CSS는 받아야 합니다.
    return undefined;
  }
}

async function cacheFirst(request, cacheName, event, maxEntries) {
  const cached = await readCache(cacheName, request);

  if (cached) {
    return cached;
  }

  const response = await fetch(request);

  const canStore = cacheName === BUILD_CACHE ? isPublicBuild(response) :
    response.status === 200 && !response.redirected && !isHtml(response);
  if (canStore) {
    event.waitUntil(putAndTrim(cacheName, request, response.clone(), maxEntries).catch(() => {}));
  }

  return response;
}

// 앱을 닫아도 오는 알림(푸시). 서버는 앱이 열린 기기에는 보내지 않으므로 받으면 항상 띄웁니다.
// 앱이 띄운 기기 알림과 같은 tag 를 써서 같은 알림이 두 번 쌓이지 않습니다.
function notificationUrl(value) {
  try {
    const url = new URL(value, self.location.origin);
    if (url.origin === self.location.origin) return url.href;
  } catch { /* 잘못된 주소는 홈으로 */ }
  return new URL('/dashboard', self.location.origin).href;
}

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  const title = typeof data.title === "string" && data.title ? data.title : "Worship Together";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof data.body === "string" ? data.body : "",
      tag: typeof data.tag === "string" && data.tag ? data.tag : undefined,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { url: notificationUrl(typeof data.url === "string" ? data.url : "/dashboard") },
    }),
  );
});

// 기기 알림(예배 시작 · 받은 큐 · 팀 알림 · 푸시)을 누르면 열려 있는 앱 화면으로 가거나 새로 엽니다.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = notificationUrl((event.notification.data && event.notification.data.url) || "/dashboard");
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (new URL(client.url).origin === self.location.origin && "focus" in client) {
          return client.focus().then((focused) => (focused && "navigate" in focused ? focused.navigate(url) : focused));
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
