import { redirect } from 'next/navigation';
import { localSessionHref } from '@/lib/routes';

type PageProps = {
    params: Promise<{ id: string }>;
    searchParams: Promise<{ setlist?: string; team?: string }>;
};

/**
 * 구 /session/[id]/team 경로는 통합 예배 화면(/session/[id])으로 쿼리를 유지하며 바로 이동합니다.
 */
export default async function LegacyTeamSessionRedirect({ params, searchParams }: PageProps) {
    const [{ id }, query] = await Promise.all([params, searchParams]);
    redirect(localSessionHref({
        sessionId: id,
        setlistId: typeof query.setlist === 'string' ? query.setlist : undefined,
        teamId: typeof query.team === 'string' ? query.team : undefined,
    }));
}
