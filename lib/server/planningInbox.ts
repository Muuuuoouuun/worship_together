import { selectedTeam } from '../teamSelection';
import type { TeamRepository } from './teamRepository';

/** 일정 화면에서는 본문에 표시한 팀만 빼고, 다른 화면에서는 모든 팀을 셉니다. */
export function planningInbox(repository: TeamRepository, userId: string, viewingPlanningTeamId?: string, rememberedTeamId?: string) {
    const teams = repository.list(userId);
    const shown = viewingPlanningTeamId === undefined ? undefined : selectedTeam(teams, viewingPlanningTeamId, rememberedTeamId)?.id;
    const unread = teams.filter(team => team.id !== shown).flatMap(team => repository.planning(team.id, userId).notifications
        .filter(item => !item.readBy.includes(userId)).map(item => ({ ...item, teamId: team.id })));
    unread.sort((a, b) => Number(b.urgent) - Number(a.urgent) || Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return { count: unread.length, urgent: unread.filter(item => item.urgent).length, first: unread.at(0) };
}
