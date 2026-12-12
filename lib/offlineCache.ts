import { DEMO_SESSION_ID } from './constants';

// 구버전 화면에 로그인한 사람의 팀 · 일정이 남아 있을 수 있어 계정이 바뀌면 지웁니다.
// 아이콘 · 빌드 조각 캐시는 개인 정보가 없어 남깁니다.
export const PAGE_CACHE_SUFFIX = '-pages';

type NetworkHints = { onLine: boolean; connection?: { saveData?: boolean; effectiveType?: string } };
const demo = `/session/${DEMO_SESSION_ID}`;
const practicePaths = new Set([demo, `${demo}/team`, '/session/drafts/live-preview']);

/** 주소의 팀 번호만으로 이 기기에 남은 다른 계정의 콘티를 읽지 않습니다. */
export function canOpenPracticeTeam(teamId: string, sessionTeamId: string, onlineTeamName: string | undefined, localTeamIds: string[]): boolean {
    // 세션의 팀과 온라인 팀 이름은 서버에서 권한을 확인했습니다. 기기에서 만든 팀 번호는 32자리입니다.
    return teamId === sessionTeamId || Boolean(onlineTeamName) || (/^[a-f0-9]{32}$/.test(teamId) && localTeamIds.includes(teamId));
}

/** 처음 설치하거나 앱 안에서 화면을 옮길 때 추가 문서 요청을 해도 되는지 확인합니다. */
export function canPrepareGuestPage(guest: boolean, pathname: string, markedGuest: boolean, network: NetworkHints): boolean {
    if (!guest || !network.onLine || network.connection?.saveData) return false;
    if (['slow-2g', '2g', '3g'].includes(network.connection?.effectiveType ?? '')) return false;
    // 연습 화면은 서버가 잠시 그리는 로딩 화면에만 비로그인 표시가 있습니다.
    return markedGuest || practicePaths.has(pathname);
}

export function isPageCacheName(name: string): boolean {
    return name.startsWith('worship-together-') && name.endsWith(PAGE_CACHE_SUFFIX);
}

// 일부 WebView에서는 저장소 속성을 읽는 것만으로도 SecurityError가 납니다.
function pageStorage() {
    try { return globalThis.caches; } catch { return undefined; }
}

function ownerStorage() {
    try { return globalThis.localStorage; } catch { return undefined; }
}

export async function clearOfflinePageCache(storage: Pick<CacheStorage, 'keys' | 'delete'> | undefined = pageStorage()): Promise<number> {
    if (!storage) return 0;
    try {
        const names = (await storage.keys()).filter(isPageCacheName);
        await Promise.all(names.map((name) => storage.delete(name)));
        return names.length;
    } catch {
        // 저장소를 쓸 수 없는 환경(비공개 창 등)에서는 지울 것도 없습니다.
        return 0;
    }
}

/** 화면 보관본을 마지막으로 만든 사람 (localStorage). 로그인하지 않은 상태는 'anon'. */
export const OFFLINE_OWNER_KEY = 'worship-together:offline-owner';
const ANONYMOUS = 'anon';

type OwnerStore = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * 로그아웃 버튼을 거치지 않고 사람이 바뀐 경우(세션 만료 · 쿠키 삭제 · 다른 계정으로 로그인)에도
 * 앞사람의 화면 보관본이 오프라인에서 보이지 않게, 지금 사람과 마지막 보관 주인이 다르면 보관본을 지웁니다.
 * 주인을 모르면(처음 · 이 기능 이전 보관본) 안전하게 지웁니다. 지웠으면 true.
 */
export async function syncOfflineCacheOwner(
    currentUserId: string | null,
    owners: OwnerStore | undefined = ownerStorage(),
    storage: Pick<CacheStorage, 'keys' | 'delete'> | undefined = pageStorage(),
): Promise<boolean> {
    const current = currentUserId || ANONYMOUS;
    let previous: string | null = null;
    try { previous = owners?.getItem(OFFLINE_OWNER_KEY) ?? null; } catch { /* 저장소를 못 쓰면 모르는 주인으로 */ }
    const changed = previous !== current;
    // 삭제를 기다리는 동안 새로 로그인한 탭이 기록한 값을 뒤늦게 덮어쓰지 않습니다.
    try { owners?.setItem(OFFLINE_OWNER_KEY, current); } catch { /* 다음 방문 때 다시 확인 */ }
    if (changed) await clearOfflinePageCache(storage);
    return changed;
}
