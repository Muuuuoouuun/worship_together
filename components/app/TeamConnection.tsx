'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { reconnectTeamStreams, subscribeTeamStream, type StreamStatus, type TeamStreamEvent } from '@/lib/teamStream';
import { getSyncStatus, syncTeam, SYNC_NOTICE_EVENT, type SyncNotice } from '@/lib/teamDocSync';
import { useTeamDocAccount } from '@/hooks/useTeamDocAccount';
import { PLANNING_CHANGED_EVENT } from '@/lib/planningDemo';
import { showAppToast } from '@/lib/appToast';
import { notifyDevice } from '@/lib/deviceNotify';
import { subscribeUserStream, type UserStreamEvent } from '@/lib/userStream';
import { liveHref, noticeHref } from '@/lib/noticeLinks';
import { syncPushSubscription } from '@/lib/pushClient';
import type { LiveSessionSummary } from '@/lib/server/liveRepository';
import { DEFAULT_POLICY, type TeamPolicy } from '@/lib/permissions';
import type { PlanningTarget } from '@/types/planning';

/** 공통 틀이 넘겨주는 지금 팀 정보 (로그인하고 온라인 팀이 있을 때만) */
export interface TeamConnectionInput {
    userId: string;
    userName: string;
    teamId: string;
    teamName: string;
    teams: { id: string; name: string }[];
    isAdmin: boolean;
    canRun: boolean;
    canEditConti: boolean;
    /** 지금 팀의 권한 설정 (일정 · 공지 버튼을 서버와 같은 규칙으로 보이게) */
    policy: TeamPolicy;
}

export interface TeamConnectionValue extends TeamConnectionInput {
    /** 팀에서 지금 진행 중인 예배 (없으면 null) */
    live: LiveSessionSummary | null;
    stream: StreamStatus;
}

const Context = createContext<TeamConnectionValue | null>(null);

/** 로그인하지 않았거나 온라인 팀이 없으면 null */
export function useTeamConnection(): TeamConnectionValue | null {
    return useContext(Context);
}

/** 지금 팀의 권한 설정. 온라인 팀이 없으면(이 기기 체험) 기본값 */
export function useTeamPolicy(): TeamPolicy {
    return useContext(Context)?.policy ?? DEFAULT_POLICY;
}

export { liveHref };

/** 'planning.notice' 소식 (actions/planningActions 가 보냄) */
interface PlanningNotice {
    id: string;
    title: string;
    body: string;
    urgent: boolean;
    target: PlanningTarget;
    entityId: string;
}

/**
 * 공통 틀 한 곳에서 지금 팀과 실시간으로 이어 둡니다.
 * - 팀 소식 흐름 하나: 다른 팀원이 바꾼 콘티를 받아 오고, 일정 · 요청 화면을 다시 읽게 하고, 팀 명단 · 권한이 바뀌면 화면을 새로 그립니다.
 * - 예배가 시작되면 어느 화면에 있든 알림으로 '입장' 을 띄웁니다.
 * - 이 기기의 팀 자료(콘티 · 곡 · 송폼 · 링크)를 서버와 맞춥니다.
 */
export default function TeamConnection({ value, children }: { value: TeamConnectionInput | null; children: ReactNode }) {
    const router = useRouter();
    const [live, setLive] = useState<{ teamId: string; session: LiveSessionSummary | null } | null>(null);
    const [stream, setStream] = useState<StreamStatus>('connecting');
    const teamId = value?.teamId ?? null;
    const userId = value?.userId ?? null;
    const teamKey = value?.teams.map((team) => team.id).join(',') ?? '';
    useTeamDocAccount(userId, value?.teams.map(team => team.id) ?? []);
    const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const syncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    // 이 기기에서 맞출 팀 목록 → 지금 팀부터 받아 오고 나머지 팀도 차례로
    useEffect(() => {
        if (!teamId) return;
        const ids = teamKey.split(',').filter(Boolean);
        let active = true;
        const sync = async (initial = false) => {
            await syncTeam(teamId);
            if (!active) return;
            // 연결이 끊긴 사이 팀을 옮겼다면 이전 팀의 미전송 자료도 복구합니다.
            for (const id of ids) {
                if (id !== teamId && (initial || getSyncStatus(id).pending)) void syncTeam(id);
            }
        };
        void sync(true);
        const again = () => {
            if (document.visibilityState !== 'visible') return;
            reconnectTeamStreams();
            void sync();
        };
        const timer = setInterval(again, 120_000);
        window.addEventListener('focus', again);
        window.addEventListener('online', again);
        document.addEventListener('visibilitychange', again);
        return () => {
            active = false;
            clearInterval(timer);
            window.removeEventListener('focus', again);
            window.removeEventListener('online', again);
            document.removeEventListener('visibilitychange', again);
        };
    }, [teamId, teamKey, userId]);

    // 알림을 허락한 기기는 앱을 닫아도 알림이 오도록 이 사람으로 푸시를 구독해 둡니다 (같은 기기에서 다른 사람이 로그인해도 맞춰짐).
    useEffect(() => {
        if (userId) void syncPushSubscription();
    }, [userId]);

    // 지금 진행 중인 예배
    useEffect(() => {
        if (!teamId) return;
        let active = true;
        const load = async () => {
            try {
                const response = await fetch(`/api/teams/${encodeURIComponent(teamId)}/live`, { cache: 'no-store' });
                if (!response.ok) return;
                const body = await response.json() as { session: LiveSessionSummary | null };
                if (active) setLive({ teamId, session: body.session });
            } catch { /* 다음 소식에서 다시 */ }
        };
        void load();
        const unsubscribe = subscribeTeamStream(teamId, (event: TeamStreamEvent) => {
            const payload = event.payload as Record<string, unknown> | null;
            switch (event.type) {
                case 'docs.changed':
                    if (payload?.by === userId) return;
                    if (syncTimer.current) clearTimeout(syncTimer.current);
                    syncTimer.current = setTimeout(() => void syncTeam(teamId), 250);
                    return;
                case 'planning.changed':
                    if (payload?.by !== userId) window.dispatchEvent(new Event(PLANNING_CHANGED_EVENT));
                    return;
                case 'planning.notice': {
                    // 나에게 온 일정 · 요청 알림 (서버가 받는 사람에게만 보냅니다)
                    const notice = payload as unknown as PlanningNotice;
                    const href = noticeHref(teamId, notice);
                    void notifyDevice({ title: notice.title, body: notice.body, tag: `plan-${notice.id}`, url: href });
                    // 일정 · 요청 화면은 알림 목록과 자기 알림 줄이 있어 겹쳐 띄우지 않습니다.
                    if (!window.location.pathname.startsWith('/dashboard/planning')) {
                        showAppToast({
                            id: `plan-${notice.id}`,
                            tone: notice.urgent ? 'warning' : 'info',
                            title: notice.title,
                            body: notice.body,
                            action: { label: '보기', href },
                            // 긴급 알림과 공지는 조금 더 오래 둡니다.
                            ttl: notice.urgent || notice.target === 'announcements' ? 15_000 : 6_000,
                        });
                    }
                    return;
                }
                case 'team.changed':
                    // 명단 · 역할 · 권한이 바뀌면 서버에서 그린 부분(팀 바꾸기 · 권한)을 새로 받습니다.
                    if (refreshTimer.current) clearTimeout(refreshTimer.current);
                    refreshTimer.current = setTimeout(() => router.refresh(), 300);
                    return;
                case 'live.started': {
                    const session = payload as unknown as LiveSessionSummary;
                    if (active) setLive({ teamId, session });
                    void notifyDevice({ title: '예배가 시작됐어요', body: `${session.startedByName}님 · ${session.title}`, tag: `live-${session.id}`, url: liveHref(session.id) });
                    if (!window.location.pathname.startsWith('/live/')) {
                        showAppToast({
                            id: `live-${session.id}`,
                            tone: 'live',
                            title: '예배가 시작됐어요',
                            body: `${session.startedByName}님 · ${session.title}`,
                            action: { label: '입장', href: liveHref(session.id) },
                            ttl: 15_000,
                        });
                    }
                    return;
                }
                case 'live.ended':
                case 'live.presence':
                case 'live.state':
                    void load();
                    return;
                case 'stream.reset':
                    // 오래 끊겨 있어 놓친 소식을 이어 받지 못함 — 팀 자료 · 일정 · 명단 · 예배를 처음부터 다시 읽습니다.
                    void syncTeam(teamId);
                    window.dispatchEvent(new Event(PLANNING_CHANGED_EVENT));
                    void load();
                    if (refreshTimer.current) clearTimeout(refreshTimer.current);
                    refreshTimer.current = setTimeout(() => router.refresh(), 300);
                    return;
                default:
            }
        }, (status) => {
            // 연결 상태를 <html data-team-stream> 에도 남깁니다 (e2e 가 소식 흐름이 붙은 뒤에 다음 단계로 가도록 기다리는 표시).
            if (active) { setStream(status); document.documentElement.dataset.teamStream = status; }
        });
        return () => {
            active = false;
            delete document.documentElement.dataset.teamStream;
            unsubscribe();
            if (refreshTimer.current) clearTimeout(refreshTimer.current);
            if (syncTimer.current) clearTimeout(syncTimer.current);
        };
    }, [teamId, userId, router]);

    // 내가 속한 다른 팀의 알림 · 공지 · 예배 시작 (지금 팀은 위의 팀 소식 흐름이 맡음)
    useEffect(() => {
        if (!teamId || teamKey.split(',').filter(Boolean).length < 2) return;
        return subscribeUserStream(teamId, (event: UserStreamEvent) => {
            if (event.type === 'planning.notice') {
                const notice = event.payload as PlanningNotice;
                const href = noticeHref(event.teamId, notice);
                // 홈 · 화면 구석의 알림 배지는 모든 팀을 함께 셉니다.
                window.dispatchEvent(new Event(PLANNING_CHANGED_EVENT));
                void notifyDevice({ title: `${event.teamName} · ${notice.title}`, body: notice.body, tag: `plan-${notice.id}`, url: href });
                showAppToast({
                    id: `plan-${notice.id}`,
                    tone: notice.urgent ? 'warning' : 'info',
                    title: notice.title,
                    body: `${event.teamName} · ${notice.body}`,
                    action: { label: '보기', href },
                    ttl: notice.urgent || notice.target === 'announcements' ? 15_000 : 6_000,
                });
                return;
            }
            if (event.type === 'live.started') {
                const session = event.payload as LiveSessionSummary;
                void notifyDevice({ title: `${event.teamName} · 예배가 시작됐어요`, body: `${session.startedByName}님 · ${session.title}`, tag: `live-${session.id}`, url: liveHref(session.id) });
                if (!window.location.pathname.startsWith('/live/')) {
                    showAppToast({ id: `live-${session.id}`, tone: 'live', title: `${event.teamName} · 예배가 시작됐어요`, body: `${session.startedByName}님 · ${session.title}`, action: { label: '입장', href: liveHref(session.id) }, ttl: 15_000 });
                }
            }
        });
    }, [teamId, teamKey]);

    // 다른 팀원이 바꾼 콘티 · 권한 때문에 보내지 못한 저장을 알립니다.
    useEffect(() => {
        const onNotice = (event: Event) => {
            const notice = (event as CustomEvent<SyncNotice>).detail;
            if (!notice || notice.teamId !== teamId) return;
            showAppToast({
                group: `sync-${notice.kind}`,
                tone: notice.kind === 'received' ? 'info' : 'danger',
                title: notice.message,
                body: notice.detail ?? (notice.kind === 'received' ? '콘티 · 악보 화면에 바로 반영했어요' : undefined),
            });
        };
        window.addEventListener(SYNC_NOTICE_EVENT, onNotice);
        return () => window.removeEventListener(SYNC_NOTICE_EVENT, onNotice);
    }, [teamId]);

    const connection: TeamConnectionValue | null = value
        ? { ...value, live: live?.teamId === value.teamId ? live.session : null, stream }
        : null;
    return <Context.Provider value={connection}>{children}</Context.Provider>;
}
