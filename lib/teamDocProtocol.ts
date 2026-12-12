/** 브라우저에 대기 중이던 편집을 시작한 계정입니다. 실제 권한은 서버의 로그인과 팀 명단으로 확인합니다. */
export const TEAM_ACTOR_HEADER = 'X-Worship-Actor';

export function matchesTeamActor(headers: Pick<Headers, 'get'>, userId: string, method: 'GET' | 'PUT' | 'POST'): boolean {
    const expected = headers.get(TEAM_ACTOR_HEADER);
    return expected === null ? method === 'GET' : expected === userId;
}

/** 화면을 연 뒤 로그인 계정이 바뀌어도 다른 계정의 예배를 이전 팀 자료와 함께 열지 않습니다. */
export function matchesLiveViewer(
    detail: { session: { id: string; teamId: string }; me: { userId: string } },
    sessionId: string, userId: string, teamIds: readonly string[],
): boolean {
    return Boolean(userId) && detail.session?.id === sessionId && detail.me?.userId === userId && teamIds.includes(detail.session.teamId);
}
