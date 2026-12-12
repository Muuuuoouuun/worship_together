import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { DEMO_SESSION_ID, DEMO_TEAM_ID } from '../lib/constants';
import { canOpenPracticeTeam, canPrepareGuestPage } from '../lib/offlineCache';

const script = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const origin = 'https://worship.example';
const guest = '<main data-wt-offline="guest">연습</main>';
const html = (body: string) => new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
const scriptResponse = (headers = {}) => new Response('script', {
    headers: { 'Cache-Control': 'public, max-age=31536000, immutable', 'Content-Type': 'application/javascript', ...headers },
});
const onlineTeam = '77099640-2e26-4451-b637-a98f15f4c214';
const localTeam = '3970caa8639b07e48208ab62cb525af7';
const practice = `/session/${DEMO_SESSION_ID}/team`;

/** 실제 sw.js의 이벤트 리스너를 호출합니다. 네트워크와 저장소만 메모리로 대체합니다. */
function worker() {
    type CacheKey = string | { url: string };
    const key = (input: CacheKey) => new URL(typeof input === 'string' ? input : input.url, origin).href;
    const stores = new Map<string, Map<string, Response>>();
    const listeners = new Map<string, (event: unknown) => void>();
    const requests: { url: string; options: RequestInit }[] = [];
    const network = { response: undefined as Response | undefined, cachedScript: scriptResponse(), storageBlocked: false };
    const caches = {
        keys: async () => [...stores.keys()],
        delete: async (name: string) => stores.delete(name),
        match: async (input: CacheKey, { cacheName }: { cacheName: string }) => {
            if (network.storageBlocked) throw new Error('blocked');
            return stores.get(cacheName)?.get(key(input))?.clone();
        },
        open: async (name: string) => {
            const cache = stores.get(name) ?? new Map<string, Response>();
            stores.set(name, cache);
            return {
                addAll: async (paths: string[]) => paths.forEach((path) => cache.set(key(path), new Response(path))),
                put: async (input: CacheKey, response: Response) => cache.set(key(input), response),
                keys: async () => [...cache.keys()],
                delete: async (input: CacheKey) => cache.delete(key(input)),
            };
        },
    };
    const self = {
        location: { origin },
        addEventListener: (type: string, callback: (event: unknown) => void) => listeners.set(type, callback),
        skipWaiting: async () => {},
        clients: { claim: async () => {} },
        registration: { navigationPreload: { enable: async () => { throw new Error('unsupported'); } } },
    };
    const names = runInNewContext(script + '\n({ PAGE_CACHE, BUILD_CACHE, STATIC_CACHE })', {
        self, caches, URL, Response, TextDecoder,
        fetch: async (input: CacheKey, options: RequestInit = {}) => {
            requests.push({ url: key(input), options });
            if (options.cache === 'only-if-cached') return network.cachedScript.clone();
            if (!network.response) throw new Error('offline');
            return network.response.clone();
        },
    }) as { PAGE_CACHE: string; BUILD_CACHE: string; STATIC_CACHE: string };

    async function dispatch(type: string, payload: Record<string, unknown> = {}) {
        const pending: Promise<unknown>[] = [];
        let response: Promise<Response> | undefined;
        const listener = listeners.get(type);
        assert.ok(listener);
        listener({
            ...payload,
            waitUntil: (promise: Promise<unknown>) => pending.push(promise),
            respondWith: (promise: Promise<Response>) => { response = promise; },
        });
        const result = await response;
        await Promise.all(pending);
        return result?.text();
    }
    const navigate = (path: string, preloadResponse?: Response) =>
        dispatch('fetch', { request: { url: key(path), mode: 'navigate', method: 'GET' }, preloadResponse });
    const prepare = (path: string, assets: string[] = []) =>
        dispatch('message', { origin, data: { type: 'prepare-guest-page', url: key(path), assets } });
    const asset = (path: string, headers = {}) => dispatch('fetch', { request: new Request(key(path), { headers }) });
    return { dispatch, navigate, network, stores, names, requests, prepare, asset };
}

test('업데이트하면 이 앱의 옛 화면만 정리하고 다른 캐시와 새 오프라인 안내는 남긴다', async () => {
    const { dispatch, stores, names, navigate } = worker();
    stores.set('another-app-static', new Map());
    stores.set('worship-together-v4-pages', new Map());
    await dispatch('install');
    await dispatch('activate');
    assert.deepEqual([...stores.keys()].sort(), ['another-app-static', names.STATIC_CACHE].sort());
    assert.equal(await navigate('/login'), '/offline.html');
});

test('개인화된 화면 · 초대 · 로그인 코드 · 리다이렉트는 보관하지 않는다', async () => {
    const { navigate, stores, names } = worker();
    for (const path of ['/dashboard', '/dashboard/planning', '/session/private/team', '/session/drafts/live-preview']) {
        assert.equal(await navigate(path, html('회원 정보')), '회원 정보');
    }
    for (const path of ['/login', '/auth/app-return?code=once', '/api/auth/session', '/invite/token',
        '/welcome', '/dashboard/team?invite=once', '/dashboard?invite=once', '/guide?token=once', '/live/service']) {
        assert.equal(await navigate(path, html(guest)), guest);
    }
    const redirect = Object.defineProperty(html(guest), 'redirected', { value: true });
    await navigate('/dashboard', redirect);
    assert.equal(stores.has(names.PAGE_CACHE), false);
});

test('계정이 바뀐 뒤에는 이전 팀의 콘티를 기기에서 열 수 없고, 데모와 기기 연습은 유지한다', async () => {
    assert.equal(canOpenPracticeTeam(onlineTeam, DEMO_TEAM_ID, '회원인 팀', []), true);
    assert.equal(canOpenPracticeTeam(onlineTeam, DEMO_TEAM_ID, undefined, [onlineTeam]), false);
    assert.equal(canOpenPracticeTeam(localTeam, DEMO_TEAM_ID, undefined, [localTeam]), true);
    assert.equal(canOpenPracticeTeam(localTeam, DEMO_TEAM_ID, undefined, []), false);
    assert.equal(canOpenPracticeTeam(DEMO_TEAM_ID, DEMO_TEAM_ID, undefined, []), true);
    const { prepare, navigate, stores, names, requests } = worker();
    for (const path of [`${practice}?team=${onlineTeam}&setlist=1`, `/dashboard?team=${onlineTeam}`,
        `/dashboard?team=${localTeam}&team=${onlineTeam}`, '/session/private/team', '/dashboard?tab=a&tab=b']) {
        await prepare(path);
        await navigate(path, html(guest));
    }
    assert.equal(requests.length, 0);
    assert.equal(stores.has(names.PAGE_CACHE), false);
    const path = `${practice}?team=${DEMO_TEAM_ID}&setlist=1`;
    await navigate(path, html(guest));
    assert.equal(await navigate(path), guest);
});

test('연결이 끊기면 같은 주소의 연습 화면을 열고 복구되면 서버 응답으로 교체한다', async () => {
    const { navigate, dispatch, network } = worker();
    await dispatch('install');
    const path = `${practice}?team=${localTeam}&setlist=1`;
    await navigate(path, html(guest));
    await navigate(path, html(guest + 'NEXT_REDIRECT'));
    await navigate(path, html(guest + 'x'.repeat(512 * 1024)));
    assert.equal(await navigate(path), guest);
    assert.equal(await navigate(`${practice}?team=${localTeam}&setlist=2`), '/offline.html');
    network.response = html(guest + ' 새 화면');
    assert.equal(await navigate(path), guest + ' 새 화면');
    network.response = undefined;
    assert.equal(await navigate(path), guest + ' 새 화면');
    const preview = '<div data-wt-offline="guest">팀원 연습</div>';
    await navigate('/session/drafts/live-preview?control=0', html(preview));
    assert.equal(await navigate('/session/drafts/live-preview?control=0'), preview);
});

test('정적 코드만 저장하고 저장소 읽기에 실패해도 네트워크 응답을 돌려준다', async () => {
    const { asset, network, stores, names } = worker();
    network.storageBlocked = true;
    network.response = scriptResponse();
    assert.equal(await asset('/_next/static/app.123.js'), 'script');
    network.storageBlocked = false;
    network.response = html('로그인');
    await asset('/_next/static/missing.js');
    assert.equal(stores.get(names.BUILD_CACHE)?.size, 1);
    network.response = undefined;
    assert.equal(await asset('/_next/static/app.123.js'), 'script');
    assert.equal(await asset('/api/auth/session'), undefined);
    assert.equal(await asset('/dashboard?_rsc=123'), undefined);
    assert.equal(await asset('https://cdn.example/icons/test.png'), undefined);
});

test('개발 서버 코드와 쿠키별 응답은 재사용하지 않고 배포 식별자별로 정적 파일을 구분한다', async () => {
    const { asset, network, stores, names, prepare } = worker();
    const path = '/_next/static/chunks/abc.js';
    for (const headers of [{ 'Cache-Control': 'no-cache, must-revalidate' }, { 'Cache-Control': 'public, immutable, private' },
        { 'Cache-Control': 'no-store' }, { Vary: 'Accept-Encoding, Cookie' }, { Vary: 'Authorization' }]) {
        network.response = scriptResponse(headers);
        assert.equal(await asset(path), 'script');
    }
    assert.equal(stores.has(names.BUILD_CACHE), false);
    network.cachedScript = scriptResponse({ 'Cache-Control': 'no-store' });
    network.response = html(guest);
    await prepare('/dashboard', [origin + path]);
    assert.equal(stores.get(names.BUILD_CACHE)?.size, 0);
    network.response = scriptResponse();
    assert.equal(await asset(path + '?token=user'), undefined);
    assert.equal(await asset(path, { Authorization: 'Bearer account' }), undefined);
    assert.equal(await asset(path, { Range: 'bytes=0-99' }), undefined);
    for (const suffix of ['?dpl=build-1', '?dpl=build-2']) assert.equal(await asset(path + suffix), 'script');
    assert.equal(stores.get(names.BUILD_CACHE)?.size, 2);
});

test('로그인 · 로그아웃 이동 · 오프라인 · 저속망 · 데이터 절약 중에는 추가 요청을 하지 않는다', () => {
    const online = { onLine: true };
    assert.equal(canPrepareGuestPage(false, '/dashboard', true, online), false);
    assert.equal(canPrepareGuestPage(true, '/login', false, online), false);
    assert.equal(canPrepareGuestPage(true, '/dashboard', true, { onLine: false }), false);
    for (const connection of [{ saveData: true }, { effectiveType: '3g' }, { effectiveType: 'slow-2g' }]) {
        assert.equal(canPrepareGuestPage(true, '/dashboard', true, { ...online, connection }), false);
    }
    assert.equal(canPrepareGuestPage(true, '/dashboard', true, online), true);
    assert.equal(canPrepareGuestPage(true, `/session/${DEMO_SESSION_ID}/team`, false, online), true);
});

test('첫 설치 · 앱 내부 이동은 익명 문서만 준비하고 이미 받은 문서와 코드를 다시 요청하지 않는다', async () => {
    const { network, navigate, prepare, requests, stores, names } = worker();
    const scriptUrl = origin + '/_next/static/app.js';
    network.response = html(guest);
    for (const blocked of ['/dashboard/team?invite=abc', '/auth/app-return?code=abc', 'https://other.example/dashboard']) {
        await prepare(blocked, [scriptUrl]);
    }
    assert.equal(requests.length, 0);
    const assets = [scriptUrl, scriptUrl, origin + '/api/auth/session', 'https://other.example/_next/static/app.js'];
    await prepare('/dashboard', assets);
    await prepare('/dashboard', assets);
    assert.deepEqual(requests.map(({ url }) => url), [origin + '/dashboard', scriptUrl]);
    assert.equal(requests[0].options.credentials, 'omit');
    assert.equal(requests[0].options.referrerPolicy, 'no-referrer');
    assert.equal(requests[1].options.cache, 'only-if-cached');
    assert.equal(stores.get(names.BUILD_CACHE)?.size, 1);
    await navigate('/guide', html(guest));
    await prepare('/guide');
    assert.equal(requests.length, 2);
    network.response = undefined;
    assert.equal(await navigate('/dashboard'), guest);
});

test('오프라인 안내는 원래 주소를 다시 열고 안내 파일을 직접 연 경우에는 홈으로 이동한다', () => {
    const page = readFileSync(new URL('../public/offline.html', import.meta.url), 'utf8');
    const retryScript = page.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    assert.ok(retryScript);
    const calls: string[] = [];
    const handlers = new Map<string, () => void>();
    const listen = (event: string, handler: () => void) => handlers.set(event, handler);
    const location = {
        pathname: '/dashboard/team',
        reload: () => calls.push('reload'),
        replace: (path: string) => calls.push(path),
    };
    runInNewContext(retryScript, {
        location,
        document: { querySelector: () => ({ addEventListener: listen }) },
        window: { addEventListener: listen },
    });
    assert.equal(calls.length, 0);
    handlers.get('click')?.();
    handlers.get('online')?.();
    location.pathname = '/offline.html';
    handlers.get('click')?.();
    assert.deepEqual(calls, ['reload', 'reload', '/dashboard']);
});
