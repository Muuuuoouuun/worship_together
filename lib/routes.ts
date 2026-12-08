import { DEMO_SESSION_ID } from './constants';
import { safeLocalCallbackUrl } from './authRedirect';
import type { PlanningTarget } from '../types/planning';

/**
 * 앱 내부 경로 생성기와 딥링크 정규화.
 * 다중 팀 환경에서 ?team= 문맥이 끊기지 않고, 모바일 앱(PWA · Capacitor 딥링크)에서도
 * 안전하게 내부 화면으로 이동하도록 한 곳에서 관리합니다.
 */

const CUSTOM_SCHEME_PREFIX = 'com.worshiptogether.app://';

function withQuery(pathname: string, entries: Record<string, string | null | undefined>): string {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(entries)) {
        if (typeof value === 'string' && value.length > 0) params.set(key, value);
    }
    const query = params.toString();
    return query ? `${pathname}?${query}` : pathname;
}

export function dashboardHref(teamId?: string | null): string {
    return withQuery('/dashboard', { team: teamId });
}

export function songsHref(options?: { teamId?: string | null; tab?: string | null; setlistId?: string | null }): string {
    return withQuery('/dashboard/songs', {
        tab: options?.tab,
        setlist: options?.setlistId,
        team: options?.teamId,
    });
}

export function contiOrderHref(setlistId: string, teamId?: string | null): string {
    return songsHref({ tab: 'order', setlistId, teamId });
}

export function libraryHref(teamId?: string | null): string {
    return withQuery('/dashboard/songs/library', { team: teamId });
}

export function sheetPrepHref(options?: { teamId?: string | null; songId?: string | null }): string {
    return withQuery('/dashboard/songs/sheet', {
        song: options?.songId,
        team: options?.teamId,
    });
}

export function planningHref(options?: { teamId?: string | null; tab?: PlanningTarget | string | null; inbox?: boolean }): string {
    return withQuery('/dashboard/planning', {
        team: options?.teamId,
        tab: options?.tab,
        inbox: options?.inbox ? '1' : undefined,
    });
}

export function teamHref(teamId?: string | null): string {
    return withQuery('/dashboard/team', { team: teamId });
}

export function welcomeHref(options?: { step?: string | null; code?: string | null }): string {
    return withQuery('/welcome', {
        step: options?.step,
        code: options?.code,
    });
}

export function loginHref(callbackUrl?: string | null): string {
    return withQuery('/login', { callbackUrl });
}

export function inviteHref(token: string): string {
    return `/invite/${encodeURIComponent(token)}`;
}

/** 온라인 팀 예배 시작 · 입장 대기 화면 */
export function liveStartHref(teamId: string, setlistId?: string | null): string {
    return withQuery('/live/start', { team: teamId, setlist: setlistId });
}

/** 온라인 팀 실시간 예배 세션 화면 */
export function liveSessionHref(sessionId: string): string {
    return `/live/${encodeURIComponent(sessionId)}`;
}

/** 이 기기 전용 예배 연습/체험 화면 (단일 canonical 경로 /session/[id]) */
export function localSessionHref(options?: { sessionId?: string | null; setlistId?: string | null; teamId?: string | null }): string {
    const id = options?.sessionId || DEMO_SESSION_ID;
    return withQuery(`/session/${encodeURIComponent(id)}`, {
        setlist: options?.setlistId,
        team: options?.teamId,
    });
}

/** 처음 사용 안내에서 여는 안전한 예배 연습 화면 */
export function practiceLiveHref(options?: { control?: boolean; returnTo?: string | null }): string {
    return withQuery('/session/drafts/live-preview', {
        control: options?.control === false ? '0' : undefined,
        returnTo: options?.returnTo,
    });
}

/**
 * Capacitor 커스텀 스킴(`com.worshiptogether.app://open/...`)이나
 * 같은 출처(origin)의 웹 링크를 안전한 앱 내부 경로로 변환합니다.
 * 외부 출처나 허용되지 않는 경로는 null을 돌려줍니다.
 */
export function resolveDeepLinkPath(rawUrl: string, currentOrigin?: string): string | null {
    if (typeof rawUrl !== 'string') return null;
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.length > 4096) return null;

    if (trimmed.toLowerCase().startsWith(CUSTOM_SCHEME_PREFIX)) {
        try {
            const parsed = new URL(trimmed);
            // com.worshiptogether.app://open/invite/abc -> /invite/abc
            // com.worshiptogether.app://dashboard/songs -> /dashboard/songs
            const host = parsed.hostname.toLowerCase();
            const rawPath = host === 'open' || host === 'app' ? parsed.pathname || '/dashboard' : `/${host}${parsed.pathname}`;
            const candidate = `${rawPath}${parsed.search}${parsed.hash}`;
            const safe = safeLocalCallbackUrl(candidate);
            if (safe === '/dashboard' && !candidate.startsWith('/dashboard') && candidate !== '/') return null;
            return safe;
        } catch {
            return null;
        }
    }

    if (trimmed.startsWith('/')) {
        const safe = safeLocalCallbackUrl(trimmed);
        if (safe === '/dashboard' && !trimmed.startsWith('/dashboard') && trimmed !== '/') return null;
        return safe;
    }

    if (currentOrigin) {
        try {
            const base = new URL(currentOrigin);
            const parsed = new URL(trimmed);
            if (parsed.origin !== base.origin) return null;
            return safeLocalCallbackUrl(`${parsed.pathname}${parsed.search}${parsed.hash}`, base.origin);
        } catch {
            return null;
        }
    }

    return null;
}

/** 화면 전체를 쓰는 몰입형 경로 여부 (설치 배너 등이 가리지 않아야 하는 화면) */
export function isImmersiveAppRoute(pathname: string | null | undefined): boolean {
    if (!pathname) return false;
    return (
        pathname.startsWith('/live') ||
        pathname.startsWith('/session') ||
        pathname.startsWith('/login') ||
        pathname.startsWith('/invite') ||
        pathname.startsWith('/welcome')
    );
}
