"use client";

import { useMemo, useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { readPrototypeLibrary } from '@/lib/libraryPrototypeStorage';
import { getTeamSnapshot, parseTeamSnapshot } from '@/lib/teamPrototype';
import { DEMO_SESSION_ID } from '@/lib/constants';
import { canOpenPracticeTeam } from '@/lib/offlineCache';
import { useTeamDocAccount } from '@/hooks/useTeamDocAccount';
import { currentOnlineActor, subscribeSyncStatus } from '@/lib/teamDocSync';
import { normalizeSessionState, type SessionDetail } from '@/types/session';
import { readSongForm } from '@/lib/songFormStorage';
import { buttonVariants } from '@/components/ui/button';
import Notice from '@/components/ui/Notice';
import { TeamModeSkeleton } from './SessionLoadingSkeleton';

import { readSetlistDetails } from '@/lib/setlistDetailsStorage';
import { applyBpmOverrides, resolveStateBpm } from '@/lib/stageSongPlan';

/** 콘티 만들기·편집 화면에서 정한 이번 주 BPM 을 곡 BPM(템포 기본값)과 시작 BPM 에 반영합니다. */
function withSetlistBpm(detail: SessionDetail): SessionDetail {
    const { team_id: teamId, setlist_id: setlistId } = detail.session;
    if (!teamId || !setlistId) return detail;
    const legacy = detail.setlist ? { title: detail.setlist.title, createdAt: detail.setlist.created_at } : undefined;
    const songs = applyBpmOverrides(detail.songs, readSetlistDetails(teamId, setlistId, legacy));
    if (songs === detail.songs) return detail;
    const bpmValue = resolveStateBpm(detail.currentState.bpmValue, detail.currentState.songId, detail.songs, songs);
    const stored = detail.session.current_state;
    return {
        ...detail,
        songs,
        currentState: { ...detail.currentState, bpmValue },
        session: stored && typeof stored === 'object' && !Array.isArray(stored) ? { ...detail.session, current_state: { ...stored, bpmValue } } : detail.session,
    };
}

// 예배 중 화면은 서버 예배(/live)와 같은 화면(LiveScreen)을 이 기기 모드로 씁니다.
const LocalLiveScreen = dynamic(() => import('@/components/live/LocalLiveScreen'), { loading: () => <TeamModeSkeleton /> });

type SessionSelection = {
    detail: SessionDetail; setlistId?: string; requestedTeamId?: string; onlineTeamName?: string; actor?: string;
};

export default function ClientSessionLoader(props: SessionSelection) {
    // 주소나 팀 권한이 바뀌면 이전 콘티 · 오류가 새 화면에 잠깐이라도 보이지 않게 합니다.
    const key = JSON.stringify([props.detail.session.id, props.requestedTeamId, props.setlistId, props.onlineTeamName, props.actor]);
    return <SelectedSession key={key} {...props} />;
}

function SelectedSession({ detail, setlistId, requestedTeamId, onlineTeamName, actor }: SessionSelection) {
    const confirmed = onlineTeamName ? requestedTeamId : detail.session.team_id;
    useTeamDocAccount(actor ?? null, actor && confirmed ? [confirmed] : []);
    // 서버와 계정 전환 도중에는 저장소를 읽지 않고 로딩 화면을 유지합니다.
    const ready = useSyncExternalStore(
        subscribeSyncStatus,
        () => confirmed != null && (!onlineTeamName || Boolean(actor)) && currentOnlineActor(confirmed) === (actor ?? null),
        () => false,
    );
    const selection = useMemo(() => {
        if (!ready) return null;
        try {
            if (!setlistId) {
                const session = detail.session.id === DEMO_SESSION_ID ? {
                    ...detail,
                    currentState: { ...detail.currentState, page: 1, feedbackLog: [] },
                    session: { ...detail.session, current_state: { ...detail.session.current_state as object, page: 1, feedbackLog: [] } },
                } : detail;
                return { resolved: withSetlistBpm(session) };
            }
            const teamId = requestedTeamId ?? detail.session.team_id!;
            const { teams } = parseTeamSnapshot(getTeamSnapshot());
            if (!canOpenPracticeTeam(teamId, detail.session.team_id!, onlineTeamName, teams.map(team => team.id))) {
                throw new Error('이 콘티를 열려면 해당 팀에 가입한 계정으로 로그인해 주세요.');
            }
            const library = readPrototypeLibrary(teamId);
            const setlist = library?.setlists.find(item => item.id === setlistId) ?? (detail.setlist?.id === setlistId && detail.setlist.team_id === teamId ? detail.setlist : null);
            if (!setlist) throw new Error('이 브라우저에 저장된 콘티가 없습니다. 콘티를 저장한 기기에서 열어주세요.');
            const order = Array.isArray(setlist.song_order) ? setlist.song_order : [];
            const librarySongs = order.flatMap(id => (library?.songs ?? detail.songs).filter(song => song.id === id));
            if (!librarySongs.length) throw new Error('콘티에 등록된 곡이 없습니다. 곡을 추가해주세요.');
            const songs = applyBpmOverrides(librarySongs, readSetlistDetails(teamId, setlist.id, { title: setlist.title, createdAt: setlist.created_at }));
            const team = teams.find(item => item.id === teamId);
            const form = readSongForm(songs[0].id, teamId);
            const currentState = normalizeSessionState({ songId: songs[0].id, page: 1, section: form?.sections[0] ? `1. ${form.sections[0].label}` : null }, songs);
            const resolved: SessionDetail = {
                ...detail, songs, setlist, currentState,
                session: { ...detail.session, id: `prototype-${setlist.id}`, team_id: teamId, setlist_id: setlist.id, current_state: null, is_active: true },
                team: onlineTeamName || team ? { ...detail.team!, id: teamId, name: onlineTeamName ?? team!.name } : detail.team,
            };
            return { resolved };
        } catch (cause) { return { error: cause instanceof Error ? cause.message : '콘티를 불러오지 못했습니다.' }; }
    }, [ready, detail, requestedTeamId, setlistId, onlineTeamName]);
    if (!selection) return <TeamModeSkeleton offlinePractice={detail.session.id === DEMO_SESSION_ID && !onlineTeamName && !actor} />;
    if (!selection.resolved) {
        return (
            <main className="mx-auto max-w-xl space-y-4 px-4 py-10">
                <Notice tone="error">{selection.error}</Notice>
                <Link className={buttonVariants({ variant: 'outline', size: 'sm' })} href="/dashboard/songs">콘티로 돌아가기</Link>
            </main>
        );
    }
    const { resolved } = selection;
    const here = setlistId
        ? `/session/${DEMO_SESSION_ID}/team?setlist=${encodeURIComponent(setlistId)}&team=${encodeURIComponent(resolved.session.team_id!)}`
        : `/session/${resolved.session.id}/team`;
    return <LocalLiveScreen key={resolved.session.id} detail={resolved} loginHref={`/login?callbackUrl=${encodeURIComponent(here)}`} />;
}
