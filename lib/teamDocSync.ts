import { createClientId } from './clientId';
import { DEMO_TEAM_ID } from './constants';
import { mergeJson } from './merge3';
import { TEAM_ACTOR_HEADER } from './teamDocProtocol';

/*
 * 팀 공유 자료 동기화 (브라우저 쪽).
 * 온라인 팀의 콘티 · 곡 보관함 · 송폼 · 곡 링크는 서버(/api/teams/[teamId]/docs)가 원본입니다.
 * 화면은 지금처럼 브라우저 저장소를 읽고 쓰고, 여기서
 *  - 저장 함수가 알려 준 문서를 서버로 올리고 (markTeamDocDirty → 0.4초 뒤 올리기)
 *  - 다른 팀원이 바꾼 문서를 받아 브라우저 저장소에 써 넣은 뒤, 다른 탭이 바꾼 것처럼 storage 소식을 냅니다.
 * 두 기기가 같은 문서를 거의 동시에 고치면 서버가 거절(409)하고, 여기서 합친 뒤 다시 올립니다.
 * 올리지 못한 문서는 기억해 두었다가(새로고침해도) 연결이 돌아오면 올립니다.
 */

export type SyncState = 'idle' | 'syncing' | 'offline' | 'error';
export interface SyncStatus {
    state: SyncState;
    lastSyncedAt: number | null;
    /** 올리지 못하고 기다리는 문서 수 */
    pending: number;
    error: string | null;
}

interface Persisted {
    cursor: number;
    versions: Record<string, number>;
    /** 전송 도중 같은 문서가 다시 바뀌면 이전 응답으로 새 변경을 완료 처리하지 않습니다. */
    pending: Record<string, string>;
    /** 재로그인 뒤에도 다른 팀원의 수정 · 삭제를 구분하도록 미전송 문서의 원본만 보관합니다. */
    bases?: Record<string, string>;
}

interface ServerDoc {
    key: string;
    json: string;
    version: number;
    updatedByName: string;
}

/** 다른 팀원이 바꾼 자료를 받거나 권한이 없어 저장하지 못했을 때 화면에 알리는 소식 */
export const SYNC_NOTICE_EVENT = 'worship:sync-notice';
export interface SyncNotice {
    teamId: string;
    kind: 'received' | 'denied' | 'error';
    message: string;
    /** 한 줄 설명 (없으면 화면이 종류에 맞춰 씀) */
    detail?: string;
}

const ONLINE_TEAMS_KEY = 'worship:online-teams:v1';
const enc = encodeURIComponent;

// 저장 함수들이 내는 소식 이름 (lib/*Storage.ts 와 같은 값 — 서로 가져오면 순환 참조가 생겨 여기 적어 둡니다)
const LIBRARY_CHANGED_EVENT = 'worship:library-changed';
const SETLIST_DETAILS_CHANGED_EVENT = 'worship:setlist-details-changed';
const SONG_FORM_CHANGED_EVENT = 'worship:song-form-changed';
const SONG_LINKS_CHANGED_EVENT = 'worship:song-links-changed';

type DocKind = 'library' | 'setlist-details' | 'song-form' | 'song-links' | 'sheet';

/** 팀 공유본 악보의 동기화 키. 브라우저의 계정별 저장 키와 구분합니다. */
export function sheetDocKey(teamId: string, songId: string): string {
    return `worship-together:sheet:v1:${enc(teamId)}:${enc(songId)}`;
}

/** 서버 lib/server/teamDocs.ts 의 classifyDocKey 와 같은 규칙 */
export function teamDocKind(teamId: string, key: string): DocKind | null {
    const team = enc(teamId);
    if (key === `worship-together:library:v1:${team}`) return 'library';
    if (key === `worship-together:song-links:v1:${team}`) return 'song-links';
    if (key.startsWith(`worship:setlist-details:v1:${team}:`) && key.length > `worship:setlist-details:v1:${team}:`.length) return 'setlist-details';
    if (key.startsWith(`worship-together:song-form:v1:${team}:`) && key.length > `worship-together:song-form:v1:${team}:`.length) return 'song-form';
    if (key.startsWith(`worship-together:sheet:v1:${team}:`) && key.length > `worship-together:sheet:v1:${team}:`.length) return 'sheet';
    return null;
}

function sheetSongId(teamId: string, key: string): string {
    return decodeURIComponent(key.slice(`worship-together:sheet:v1:${enc(teamId)}:`.length));
}

interface TeamSync {
    teamId: string;
    actor: string;
    abort: AbortController;
    base: Map<string, string>;
    queue: Promise<void>;
    timer?: ReturnType<typeof setTimeout>;
    status?: SyncStatus;
}

const sessions = new Map<string, TeamSync>();
const statusListeners = new Set<() => void>();
let registration = 0;

/** 서버가 확인한 계정과 소속만 사용합니다. 저장소에 남은 팀 목록은 로그인 근거가 아닙니다. */
export function currentOnlineActor(teamId: string): string | null {
    return sessions.get(teamId)?.actor ?? null;
}

export function isOnlineTeam(teamId: string): boolean {
    return sessions.has(teamId);
}

const prefix = (actor: string) => `worship:team-cache:v2:${enc(actor)}:`;
const stateKey = ({ teamId, actor }: TeamSync) => `worship:team-sync:v2:${enc(actor)}:${enc(teamId)}`;
const onlineId = (teamId: string) => teamId !== DEMO_TEAM_ID && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(teamId);

/** 기기 연습 팀과 서버 문서 이름은 그대로 둡니다. 등록 전에는 구버전의 온라인 팀 자료도 읽지 않습니다. */
export function localTeamDocKey(teamId: string, key: string): string {
    const actor = currentOnlineActor(teamId);
    if (actor) return prefix(actor) + key;
    if (typeof window !== 'undefined' && onlineId(teamId)) return prefix('unregistered') + key;
    return key;
}

function active(session: TeamSync): boolean {
    return sessions.get(session.teamId) === session;
}

function check(session: TeamSync) {
    if (!active(session)) throw new Error('inactive');
}

function persisted(session: TeamSync): Persisted {
    const raw = window.localStorage.getItem(stateKey(session));
    return raw ? JSON.parse(raw) as Persisted : { cursor: 0, versions: {}, pending: {} };
}

function load(session: TeamSync): Persisted {
    check(session);
    return persisted(session);
}

function save(session: TeamSync, state: Persisted) {
    check(session);
    window.localStorage.setItem(stateKey(session), JSON.stringify(state));
}

function pendingCount(session: TeamSync): number {
    try { return Object.keys(load(session).pending).length; } catch { return 0; }
}

function setStatus(session: TeamSync, patch: Partial<SyncStatus>) {
    if (!active(session)) return;
    session.status = { ...getSyncStatus(session.teamId), ...patch };
    statusListeners.forEach(listener => listener());
}

export function getSyncStatus(teamId: string): SyncStatus {
    const session = sessions.get(teamId);
    return session?.status ?? { state: 'idle', lastSyncedAt: null, pending: session ? pendingCount(session) : 0, error: null };
}

export function subscribeSyncStatus(listener: () => void): () => void {
    statusListeners.add(listener);
    return () => statusListeners.delete(listener);
}

function notify(detail: SyncNotice) {
    window.dispatchEvent(new CustomEvent<SyncNotice>(SYNC_NOTICE_EVENT, { detail }));
}

/** 다른 탭이 바꾼 것처럼 알려서, 저장소를 보는 화면들이 다시 읽게 합니다. */
function announce(teamId: string, key: string, value: string | null) {
    if (teamDocKind(teamId, key) === 'sheet') {
        // 악보 화면 · 예배 중 악보는 곡별 채널로 공유본이 바뀐 것을 듣습니다.
        try {
            const channel = new BroadcastChannel(`sheet:${teamId}:${sheetSongId(teamId, key)}`);
            channel.postMessage('published');
            channel.close();
        } catch { /* 다음에 곡을 열 때 읽음 */ }
        return;
    }
    try { window.dispatchEvent(new StorageEvent('storage', { key: localTeamDocKey(teamId, key), newValue: value, storageArea: localStorage })); } catch { /* 오래된 브라우저 */ }
    const kind = teamDocKind(teamId, key);
    const rest = (prefix: string) => decodeURIComponent(key.slice(prefix.length));
    if (kind === 'library') window.dispatchEvent(new Event(LIBRARY_CHANGED_EVENT));
    if (kind === 'song-links') window.dispatchEvent(new CustomEvent(SONG_LINKS_CHANGED_EVENT, { detail: { teamId } }));
    if (kind === 'setlist-details') window.dispatchEvent(new CustomEvent(SETLIST_DETAILS_CHANGED_EVENT, { detail: { teamId, setlistId: rest(`worship:setlist-details:v1:${enc(teamId)}:`) } }));
    if (kind === 'song-form') window.dispatchEvent(new CustomEvent(SONG_FORM_CHANGED_EVENT, { detail: { teamId, songId: rest(`worship-together:song-form:v1:${enc(teamId)}:`) } }));
}

function parse(json: string | null | undefined): unknown {
    if (json === null || json === undefined) return undefined;
    try { return JSON.parse(json); } catch { return undefined; }
}

async function readLocal(session: TeamSync, key: string): Promise<string | null> {
    const { teamId, actor } = session;
    check(session);
    if (teamDocKind(teamId, key) === 'sheet') {
        const { readSheet, sheetKey } = await import('./sheetAnnotations');
        check(session);
        const doc = await readSheet(sheetKey(teamId, sheetSongId(teamId, key), true, actor));
        return doc ? JSON.stringify(doc) : null;
    }
    return window.localStorage.getItem(prefix(actor) + key);
}

// 기기 저장 실패는 상위로 전달합니다. 저장하지 못한 문서를 받은 것으로 기록하면 다시 내려받을 수 없습니다.
async function writeLocal(session: TeamSync, key: string, json: string) {
    const { teamId, actor } = session;
    check(session);
    if (teamDocKind(teamId, key) === 'sheet') {
        const { saveSheet, validateSheet, sheetKey } = await import('./sheetAnnotations');
        check(session);
        await saveSheet(sheetKey(teamId, sheetSongId(teamId, key), true, actor), validateSheet(JSON.parse(json)), { fromSync: true });
        check(session);
        announce(teamId, key, null);
        return;
    }
    window.localStorage.setItem(prefix(actor) + key, json);
    announce(teamId, key, json);
}

function request(session: TeamSync, query: string, body?: object) {
    check(session);
    return fetch(`/api/teams/${enc(session.teamId)}/docs${query}`, {
        method: body ? 'PUT' : 'GET',
        cache: 'no-store',
        signal: session.abort.signal,
        headers: { [TEAM_ACTOR_HEADER]: session.actor, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    });
}

function recordVersion(session: TeamSync, state: Persisted, key: string, json: string, version: number) {
    state.versions[key] = version;
    const sheet = teamDocKind(session.teamId, key) === 'sheet';
    if (state.pending[key] && !sheet) (state.bases ??= {})[key] = json;
    else if (state.bases) delete state.bases[key];
    save(session, state);
    // 용량이 큰 악보는 localStorage에 복제하지 않습니다.
    if (sheet) session.base.set(key, json);
}

/** 새로 받은 문서와 저장 충돌을 같은 규칙으로 처리합니다. */
async function receive(session: TeamSync, doc: ServerDoc) {
    const key = doc.key;
    const start = load(session);
    if ((start.versions[key] ?? 0) >= doc.version) return false;
    const local = await readLocal(session, key);
    const state = load(session);
    if (state.pending[key] !== start.pending[key] || state.versions[key] !== start.versions[key]) throw new Error('changed');
    const dirty = Boolean(state.pending[key]);
    const baseline = state.bases?.[key] ?? session.base.get(key);
    const next = dirty && local !== null && local !== doc.json
        ? JSON.stringify(mergeJson(parse(baseline), parse(local), parse(doc.json), baseline !== undefined ? 'local' : 'remote'))
        : doc.json;
    if (local !== next) await writeLocal(session, key, next);

    // 필기 저장 중 또는 갱신 소식을 받고 다시 편집한 경우에도 그 변경을 살립니다.
    const fresh = load(session);
    if ((fresh.versions[key] ?? 0) >= doc.version) return false;
    if (next === doc.json && fresh.pending[key] === start.pending[key]) delete fresh.pending[key];
    recordVersion(session, fresh, key, doc.json, doc.version);
    return !dirty && local !== next && start.versions[key] !== undefined;
}

async function pull(session: TeamSync) {
    const cursor = load(session).cursor;
    const response = await request(session, `?since=${cursor}`);
    if (response.status >= 500) throw new Error('offline');
    if (!response.ok) throw new Error('pull');
    const body = await response.json() as { docs: ServerDoc[]; cursor: number };
    const changedBy = new Set<string>();
    for (const doc of body.docs) {
        if (!teamDocKind(session.teamId, doc.key)) continue;
        if (await receive(session, doc)) changedBy.add(doc.updatedByName);
    }
    // 계정 정보가 없던 v1 문서는 보존하지만 새 로그인 계정의 편집으로 추정해 보내지 않습니다.
    const state = load(session);
    state.cursor = Math.max(state.cursor, body.cursor);
    save(session, state);
    if (changedBy.size) notify({ teamId: session.teamId, kind: 'received', message: `${[...changedBy].join(', ')}님이 콘티를 바꿨어요` });
}

async function pushOne(session: TeamSync, key: string, revision: string) {
    if (!teamDocKind(session.teamId, key)) throw new Error('invalid');
    const json = await readLocal(session, key);
    const state = load(session);
    if (state.pending[key] !== revision) return;
    if (json === null) throw new Error('missing');
    const response = await request(session, '', { key, json, baseVersion: state.versions[key] ?? 0 });
    if (response.status >= 500) throw new Error('offline');
    const body = await response.json() as { version?: number; conflict?: ServerDoc | null; error?: string; denied?: boolean };
    const fresh = load(session);
    if (response.ok && typeof body.version === 'number') {
        // 이미 저장된 내용과 같으면 서버가 같은 버전으로 확인해 줍니다.
        if ((fresh.versions[key] ?? 0) > body.version) return;
        if (fresh.pending[key] === revision) delete fresh.pending[key];
        recordVersion(session, fresh, key, json, body.version);
        return;
    }
    if (fresh.pending[key] !== revision) return;
    if (response.status === 409 && body.conflict?.key === key) {
        await receive(session, body.conflict);
        return;
    }
    if (response.status === 403 || response.status === 400) {
        notify({ teamId: session.teamId, kind: response.status === 403 ? 'denied' : 'error', message: body.error ?? '팀 자료를 저장하지 못했어요.', detail: '전송하지 못한 변경은 이 계정에 남아 있어요.' });
        // 개별 문서의 편집 제한과 계정 · 팀 변경을 구분합니다. 코멘트 등 허용된 다른 문서는 계속 보냅니다.
        if (body.denied || response.status === 400) return 'blocked';
    }
    throw new Error('push');
}

async function push(session: TeamSync) {
    const blocked = new Set<string>();
    for (let round = 0; round < 3; round++) {
        const pending = Object.entries(load(session).pending).filter(([, revision]) => !blocked.has(revision));
        if (!pending.length) break;
        for (const [key, revision] of pending) {
            if (await pushOne(session, key, revision) === 'blocked') blocked.add(revision);
        }
    }
    if (Object.keys(load(session).pending).length) throw new Error('pending');
}

/** 한 계정 · 한 팀의 요청만 직렬화합니다. 다른 계정의 늦은 응답이 상태를 바꿀 수 없습니다. */
function enqueue(session: TeamSync, download: boolean): Promise<void> {
    session.queue = session.queue.then(async () => {
        if (!active(session)) return;
        setStatus(session, { state: 'syncing' });
        try {
            if (download) await pull(session);
            await push(session);
            setStatus(session, { state: 'idle', lastSyncedAt: Date.now(), pending: pendingCount(session), error: null });
        } catch (error) {
            const offline = error instanceof Error && (error.message === 'offline' || error.name === 'TypeError');
            setStatus(session, { state: offline ? 'offline' : 'error', pending: pendingCount(session), error: offline ? null : '팀 자료를 맞추지 못했어요.' });
        }
    });
    return session.queue;
}

/** 등록을 해제해도 그 사람의 미전송 자료는 그대로 남아 다음 로그인 때 이어서 보냅니다. */
export function registerOnlineTeams(teamIds: string[], userId: string | null) {
    const id = ++registration;
    const ids = new Set(userId ? teamIds.filter(Boolean) : []);
    for (const [teamId, session] of sessions) {
        if (userId === session.actor && ids.has(teamId)) continue;
        sessions.delete(teamId);
        session.abort.abort();
        clearTimeout(session.timer);
    }
    if (userId) {
        for (const teamId of ids) {
            if (!sessions.has(teamId)) sessions.set(teamId, {
                teamId, actor: userId, abort: new AbortController(), base: new Map(), queue: Promise.resolve(),
            });
        }
    }
    try { window.localStorage.setItem(ONLINE_TEAMS_KEY, JSON.stringify([...ids])); } catch { /* 저장을 차단한 환경 */ }
    statusListeners.forEach(listener => listener());
    return () => {
        if (id === registration) registerOnlineTeams([], null);
    };
}

export function syncTeam(teamId: string): Promise<void> {
    const session = sessions.get(teamId);
    return session ? enqueue(session, true) : Promise.resolve();
}

/** 계정별 문서와 전송 기록이 함께 저장될 때만 화면에 성공을 알립니다. */
export function saveLocalTeamDoc(teamId: string, localKey: string, json: string) {
    const session = sessions.get(teamId);
    if (!session) {
        if (onlineId(teamId)) throw new Error('팀 계정을 확인해 주세요.');
        localStorage.setItem(localKey, json);
        return;
    }
    const start = prefix(session.actor);
    if (!localKey.startsWith(start) || !teamDocKind(teamId, localKey.slice(start.length))) throw new Error('팀 자료를 확인해 주세요.');
    const previous = localStorage.getItem(localKey);
    localStorage.setItem(localKey, json);
    try {
        markTeamDocDirty(teamId, localKey, session.actor, previous);
    } catch (error) {
        if (localStorage.getItem(localKey) === json) {
            if (previous === null) localStorage.removeItem(localKey);
            else localStorage.setItem(localKey, previous);
        }
        throw error;
    }
}

/** IndexedDB 쓰기를 시작한 계정을 고정합니다. 완료 전에 로그아웃했으면 원래 계정의 대기열에만 남깁니다. */
export function prepareTeamDocPublish(teamId: string, key: string, actor: string): () => void {
    const session = sessions.get(teamId);
    if (!session || session.actor !== actor || teamDocKind(teamId, key) !== 'sheet') throw new Error('팀 계정을 확인해 주세요.');
    return () => {
        if (currentOnlineActor(teamId) === actor) {
            markTeamDocDirty(teamId, key, actor);
            return;
        }
        const state = persisted(session);
        state.pending[key] = createClientId();
        window.localStorage.setItem(stateKey(session), JSON.stringify(state));
    };
}

/** 저장 직후 브라우저의 계정별 키를 서버의 팀 문서 키로 돌려 놓습니다. */
export function markTeamDocDirty(teamId: string, localKey: string, actor?: string, previous?: string | null) {
    const session = sessions.get(teamId);
    if (!session || (actor && actor !== session.actor)) return;
    const start = prefix(session.actor);
    if (!actor && !localKey.startsWith(start)) return;
    const key = localKey.startsWith(start) ? localKey.slice(start.length) : localKey;
    if (!teamDocKind(teamId, key)) return;
    const state = load(session);
    if (!state.pending[key] && state.versions[key] && previous != null) (state.bases ??= {})[key] = previous;
    state.pending[key] = createClientId();
    save(session, state);
    setStatus(session, { pending: Object.keys(state.pending).length });
    clearTimeout(session.timer);
    session.timer = setTimeout(() => void enqueue(session, false), 400);
}
