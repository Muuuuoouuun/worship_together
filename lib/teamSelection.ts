import type { TeamActionResult } from '../types/team';

/** 일정 페이지의 searchParams처럼 중복된 team 값은 무시합니다. */
export function linkedTeamId(params: Pick<URLSearchParams, 'getAll'>) {
    const ids = params.getAll('team');
    return ids.length === 1 ? ids[0].slice(0, 200) : undefined;
}

/** 화면과 배지 모두 가입한 팀 중 링크 → 서버에 기억한 팀 → 첫 팀 순서로 선택합니다. */
export function selectedTeam<T extends { id: string }>(teams: readonly T[], requested?: string | null, remembered?: string): T | null {
    return teams.find(team => team.id === requested) ?? teams.find(team => team.id === remembered) ?? teams[0] ?? null;
}

/** 같은 주소를 보는 동안만 중복 요청을 막습니다. 수동 전환 시 쿠키가 주소보다 먼저 바뀔 수 있습니다. */
export function createTeamLinkSync(select: (id: string) => Promise<TeamActionResult>) {
    let visit: { teamId: string } | null = null;
    return async (requested: string | undefined, currentId: string, teamIds: readonly string[]) => {
        if (!requested || !teamIds.includes(requested)) {
            visit = null;
            return;
        }
        if (visit?.teamId === requested) return;
        const attempt = { teamId: requested };
        visit = attempt;
        if (requested === currentId) return;

        let result: TeamActionResult;
        try { result = await select(requested); }
        catch { result = { ok: false, error: '팀을 바꾸지 못했어요. 연결을 확인하고 다시 시도해주세요.' }; }
        if (visit !== attempt) return;
        if (!result.ok) visit = null;
        return result;
    };
}
