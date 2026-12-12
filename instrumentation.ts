// 서버가 재시작되어 팀원이 아직 접속하지 않아도 예배·마감 알림 타이머를 가동합니다.
// SQLite와 타이머는 lib/server/teams의 프로세스 단위 저장소를 공유합니다.
export async function register() {
    if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_PHASE !== 'phase-production-build') {
        const { getTeamRepository } = await import('./lib/server/teams');
        getTeamRepository();
    }
}
