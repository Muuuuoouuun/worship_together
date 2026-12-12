import { getOnlineTeamName } from '@/lib/server/teams';
import { DEMO_SESSION_ID } from '@/lib/constants';
import ClientSessionLoader from '@/components/session/ClientSessionLoader';
import { getSessionDetail } from '@/lib/data';
import { legacySessionAccess } from '@/lib/server/legacyAccess';
import { notFound } from 'next/navigation';

type PageProps = {
    params: Promise<{ id: string }>;
    searchParams: Promise<{ setlist?: string; team?: string }>;
};

export default async function SessionPage({ params, searchParams }: PageProps) {
    const [{ id }, query] = await Promise.all([params, searchParams]);
    // 데모 세션은 누구나, 그 밖의 세션은 로그인한 그 팀의 팀원만 (아니면 찾을 수 없음)
    const access = await legacySessionAccess();
    const detail = await getSessionDetail(id, access);
    if (!detail?.session.team_id) notFound();
    const onlineTeamName = await getOnlineTeamName(query.team);
    // 익명 연습 화면에는 현재 계정 정보를 포함하지 않습니다.
    const actor = onlineTeamName || id !== DEMO_SESSION_ID ? access.user?.id : undefined;
    return <ClientSessionLoader actor={actor} onlineTeamName={onlineTeamName} detail={detail} setlistId={typeof query.setlist === 'string' ? query.setlist : undefined} requestedTeamId={typeof query.team === 'string' ? query.team : undefined} />;
}
