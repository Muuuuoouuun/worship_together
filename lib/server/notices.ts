import { CONTI_CONFIRMED_TITLE, contiNotices, readContiLibrary } from '../contiNotices';
import { ANONYMOUS_AUTHOR, deadlineTargets, dueDeadlineNotices, type SetlistDetailsLike } from '../contiDeadline';
import { leaderIds } from '../planning';
import { isPlaceholderMember } from '../../types/team';
import type { PlanningCommand, PlanningNotification } from '../../types/planning';
import type { TeamEvents } from './teamEvents';
import type { TeamRepository } from './teamRepository';
import type { TeamDocs, DocSavedHook } from './teamDocs';

/*
 * 새 알림을 받는 사람에게 보내는 한 곳.
 * 일정 명령 · 공지 · 콘티 확정이 만든 알림을 팀 소식(planning.notice, 받는 사람에게만)으로 흘려보내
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

/** 요청 본문은 권한을 확인해 따로 읽습니다. 팀 소식의 작성자 정보로 익명 요청·답글·취소를 역추적할 수 없게 합니다. */
export function planningEventActor(command: PlanningCommand, userId: string): string {
    return command.type === 'conti.nudge' || command.type.startsWith('request.') ? ANONYMOUS_AUTHOR : userId;
}

/**
 * 알림마다 따로 보냅니다. 한 알림의 소식(planning.notice) 저장이 실패해도(잠금 충돌 등)
 * 그 알림의 푸시와 뒤따르는 알림은 그대로 나갑니다 — 열린 화면은 알림 배지의 주기 확인으로 따라잡습니다.
 */
export function deliverNotices(events: Pick<TeamEvents, 'publish'>, teamId: string, created: PlanningNotification[], byId: string, push?: NoticePush | null) {
    // 알림 목록은 최신이 앞이므로, 만든 순서대로 보내려고 뒤집습니다.
    for (const item of [...created].reverse()) {
        // 밤 시간에 생긴 알림은 아침에 예약 알림 확인이 보냅니다 (앱 안 목록에는 이미 보임).
        // 전송 중 07:00이 지나도 중복되지 않게 예약 확인이 DB에서 표시를 지운 뒤에만 보냅니다.
        if (item.deliverAt) continue;
        const audience = item.recipientIds.filter((id) => !isPlaceholderMember(id));
        if (!audience.length) continue;
        const payload: NoticePayload = { id: item.id, teamId, title: item.title, body: item.body, urgent: item.urgent, target: item.target, entityId: item.entityId, slotId: item.slotId ?? null, by: byId };
        try { events.publish(teamId, 'planning.notice', payload, audience); } catch (error) { console.error('[notices] publish', item.id, error); }
        try { push?.(audience, payload); } catch (error) { console.error('[notices] push', item.id, error); }
    }
}

const setlistDetailsPrefix = (teamId: string) => `worship:setlist-details:v1:${encodeURIComponent(teamId)}:`;
const libraryKey = (teamId: string) => `worship-together:library:v1:${encodeURIComponent(teamId)}`;
const parseJson = <T,>(json: string | null): T | null => {
    if (!json) return null;
    try { return JSON.parse(json) as T; } catch { return null; }
};
/** 팀 공유 자료의 콘티 목록과 콘티 세부 (마감 대상 계산용) */
export function contiSources(docs: Pick<TeamDocs, 'raw'> | undefined, teamId: string, library?: string | null) {
    const setlists = readContiLibrary(library === undefined ? docs?.raw(teamId, libraryKey(teamId)) ?? null : library)?.setlists ?? [];
    const detailsOf = (setlistId: string) => {
        const details = parseJson<SetlistDetailsLike>(docs?.raw(teamId, `${setlistDetailsPrefix(teamId)}${encodeURIComponent(setlistId)}`) ?? null);
        return details ? { status: details.status, owner: typeof details.owner === 'string' ? details.owner : null } : null;
    };
    return { setlists, detailsOf };
}

/**
 * 콘티 마감 예약 알림 (서버가 1분마다). 팀마다 보낼 때가 된 마감 알림을 만들고,
 * 밤이라 미뤄 둔 알림까지 받는 사람에게 보냅니다.
 */
export function sweepDeadlines(teams: TeamRepository, docs: TeamDocs, events: Pick<TeamEvents, 'publish'>, push?: () => NoticePush | null, now = Date.now()) {
    for (const teamId of teams.teamIds()) {
        try {
            const created = teams.sweepDeadlines(teamId, ({ state, members }) => {
                const { setlists, detailsOf } = contiSources(docs, teamId);
                const admins = members.filter(member => member.permission === 'owner').map(member => member.userId);
                return dueDeadlineNotices({ events: state.events, setlists, detailsOf, members, state, now, managerIds: admins, leaderIds: leaderIds(members) });
            }, now);
            if (!created.length) continue;
            try { events.publish(teamId, 'planning.changed', { by: 'system' }); } catch (error) { console.error('[notices] planning.changed', error); }
            deliverNotices(events, teamId, created, 'system', push?.());
        } catch (error) {
            console.error('[deadline] sweep', teamId, error);
        }
    }
}

/** 콘티가 저장되면 확정 · 변경 알림을 만듭니다 (lib/contiNotices). */
export function contiSaveHook(teams: TeamRepository, docs: TeamDocs, events: Pick<TeamEvents, 'publish'>, push?: () => NoticePush | null): DocSavedHook {
    return ({ teamId, user, key, kind, before, after }) => {
        if (kind !== 'setlist-details' && kind !== 'library') return;
        const { state, members } = teams.planningSnapshot(teamId);
        const notices = contiNotices({
            kind,
            setlistId: kind === 'setlist-details' ? decodeURIComponent(key.slice(setlistDetailsPrefix(teamId).length)) : undefined,
            before,
            after,
            library: kind === 'library' ? after : docs.raw(teamId, libraryKey(teamId)),
            detailsOf: (setlistId) => docs.raw(teamId, `${setlistDetailsPrefix(teamId)}${encodeURIComponent(setlistId)}`),
            planning: state,
            members,
            editor: user,
        });
        // 확정되면 그 예배 콘티에 대한 요청(독촉)을 완료하고, 요청한 사람도 확정 알림을 받게 합니다.
        const confirmed = notices.find((item) => item.title === CONTI_CONFIRMED_TITLE);
        if (confirmed) {
            const { setlists, detailsOf } = contiSources(docs, teamId, kind === 'library' ? after : undefined);
            const keys = deadlineTargets({ events: state.events, setlists, detailsOf, members, state }).filter((target) => target.setlistId === confirmed.setlistId).map((target) => target.key);
            // 일정 없이 요청한 뒤 예배 일정에 연결된 콘티의 이전 요청도 마칩니다.
            keys.push(`setlist:${confirmed.setlistId}`);
            const authors = teams.resolveNudges(teamId, keys).filter((id) => id !== user.id && members.some(member => member.userId === id));
            confirmed.recipientIds = [...new Set([...confirmed.recipientIds, ...authors])];
        }
        if (!notices.length) return;
        const created = teams.addNotices(teamId, notices.filter(item => item.recipientIds.length).map((item) => ({ title: item.title, body: item.body, target: 'conti' as const, entityId: item.setlistId, recipientIds: item.recipientIds })));
        // 알림은 이미 저장됐습니다. 화면 새로고침 소식이 실패해도 알림 · 푸시는 보냅니다.
        try { events.publish(teamId, 'planning.changed', { by: user.id }); } catch (error) { console.error('[notices] planning.changed', error); }
        deliverNotices(events, teamId, created, user.id, push?.());
    };
}
