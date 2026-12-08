import { contiNotices } from '../contiNotices';
import { evaluateScheduledDeadlineNotices } from '../contiDeadline';
import { eventsForSetlist, linkableFromLibrary } from '../serviceLink';
import { isPlaceholderMember } from '../../types/team';
import type { PlanningNotification } from '../../types/planning';
import type { TeamEvents } from './teamEvents';
import type { TeamRepository } from './teamRepository';
import type { TeamDocs, DocSavedHook } from './teamDocs';

/*
 * 새 알림을 받는 사람에게 보내는 한 곳.
 * 일정 명령 · 공지 · 콘티 확정 · 예약 콘티 마감 알림을 팀 소식(planning.notice, 받는 사람에게만)으로 흘려보내
 * 어느 화면에 있든 앱 알림 · 기기 알림이 뜨게 하고, 앱을 닫은 사람에게는 푸시를 보냅니다.
 */

export interface NoticePayload {
    id: string;
    teamId: string;
    title: string;
    body: string;
    urgent: boolean;
    target: PlanningNotification['target'];
    entityId: string;
    slotId: string | null;
    by: string;
}

export type NoticePush = (recipientIds: string[], notice: NoticePayload) => void;

export function deliverNotices(events: TeamEvents, teamId: string, created: PlanningNotification[], byId: string, push?: NoticePush | null) {
    // 알림 목록은 최신이 앞이므로, 만든 순서대로 보내려고 뒤집습니다.
    for (const item of [...created].reverse()) {
        const audience = item.recipientIds.filter((id) => !isPlaceholderMember(id));
        if (!audience.length) continue;
        const payload: NoticePayload = { id: item.id, teamId, title: item.title, body: item.body, urgent: item.urgent, target: item.target, entityId: item.entityId, slotId: item.slotId ?? null, by: byId };
        events.publish(teamId, 'planning.notice', payload, audience);
        try { push?.(audience, payload); } catch (error) { console.error('[notices] push', error); }
    }
}

const setlistDetailsPrefix = (teamId: string) => `worship:setlist-details:v1:${encodeURIComponent(teamId)}:`;
const libraryKey = (teamId: string) => `worship-together:library:v1:${encodeURIComponent(teamId)}`;

interface StoredLibrary {
    setlists?: { id: string; title: string; worship_date: string }[];
}

function parseJson<T>(raw: string | null): T | null {
    if (!raw) return null;
    try { return JSON.parse(raw) as T; } catch { return null; }
}

/** 콘티가 저장되면 확정 · 변경 알림을 만들고, 확정 시 열린 콘티 요청을 자동으로 완료 처리합니다. */
export function contiSaveHook(teams: TeamRepository, docs: TeamDocs, events: TeamEvents, push?: () => NoticePush | null): DocSavedHook {
    return ({ teamId, user, key, kind, before, after }) => {
        if (kind !== 'setlist-details' && kind !== 'library') return;
        const { state, members } = teams.planningSnapshot(teamId);
        const setlistId = kind === 'setlist-details' ? decodeURIComponent(key.slice(setlistDetailsPrefix(teamId).length)) : undefined;
        const libraryRaw = kind === 'library' ? after : docs.raw(teamId, libraryKey(teamId));

        // 콘티가 새로 확정되면 해당 콘티 · 연결된 예배의 열린 요청(reminder)을 자동으로 완료 처리합니다.
        let resolvedOpenRequests = false;
        if (kind === 'setlist-details' && setlistId) {
            const prevStatus = parseJson<{ status?: string }>(before)?.status;
            const nextStatus = parseJson<{ status?: string }>(after)?.status;
            if (nextStatus === 'confirmed' && prevStatus !== 'confirmed') {
                const library = parseJson<StoredLibrary>(libraryRaw);
                const linkable = (library?.setlists ?? []).map(linkableFromLibrary);
                const linkedEventIds = eventsForSetlist(setlistId, state.events, linkable).map((ev) => ev.id);
                resolvedOpenRequests = teams.resolveContiRequests(teamId, setlistId, linkedEventIds);
            }
        }

        const notices = contiNotices({
            kind,
            setlistId,
            before,
            after,
            library: libraryRaw,
            detailsOf: (id) => docs.raw(teamId, `${setlistDetailsPrefix(teamId)}${encodeURIComponent(id)}`),
            planning: state,
            members,
            editor: user,
        });
        if (!notices.length) {
            if (resolvedOpenRequests) events.publish(teamId, 'planning.changed', { by: user.id });
            return;
        }
        const created = teams.addNotices(teamId, notices.map((item) => ({ title: item.title, body: item.body, target: 'conti' as const, entityId: item.setlistId, recipientIds: item.recipientIds })));
        events.publish(teamId, 'planning.changed', { by: user.id });
        deliverNotices(events, teamId, created, user.id, push?.());
    };
}

/**
 * 단일 서버 1분 주기 콘티 마감 알림 검사기.
 * 모든 온라인 팀의 다가오는 예배 중 콘티가 아직 확정되지 않은 일정을 검사해 마감 전/지남/12시간 후 알림을 보냅니다.
 */
export function runDeadlineSweep(
    teams: TeamRepository,
    docs: TeamDocs,
    events: TeamEvents,
    push?: NoticePush | null,
    now: Date = new Date(),
): number {
    let totalSent = 0;
    const nowIso = now.toISOString();
    for (const teamId of teams.listAllTeamIds()) {
        try {
            const { state, members } = teams.planningSnapshot(teamId);
            if (!state.events.length || !members.length) continue;
            const library = parseJson<StoredLibrary>(docs.raw(teamId, libraryKey(teamId)));
            const linkableSetlists = (library?.setlists ?? []).map(linkableFromLibrary);
            const confirmedSetlistIds = new Set<string>();
            for (const setlist of library?.setlists ?? []) {
                const details = parseJson<{ status?: string }>(docs.raw(teamId, `${setlistDetailsPrefix(teamId)}${encodeURIComponent(setlist.id)}`));
                if (details?.status === 'confirmed') confirmedSetlistIds.add(setlist.id);
            }
            const due = evaluateScheduledDeadlineNotices({ state, members, confirmedSetlistIds, linkableSetlists, now });
            if (!due.length) continue;
            const created = teams.recordDeadlineNotices(teamId, due, nowIso);
            if (!created.length) continue;
            totalSent += created.length;
            events.publish(teamId, 'planning.changed', { by: 'system:deadline' });
            deliverNotices(events, teamId, created, 'system:deadline', push);
        } catch (error) {
            console.error('[deadline-sweep]', teamId, error);
        }
    }
    return totalSent;
}
