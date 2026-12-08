import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getViewer } from '@/lib/server/viewer';
import Onboarding from '@/components/onboarding/Onboarding';

import { loginHref, welcomeHref } from '@/lib/routes';

export const metadata: Metadata = { title: '시작하기', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/**
 * 처음 로그인한 사람의 시작 화면: 팀에서 보일 이름 → 새 팀 만들기 또는 초대 코드로 참여.
 * 팀 바꾸기의 '새 팀 만들기 · 초대 코드로 참여' 도 여기로 옵니다 (?step=team).
 */
export default async function WelcomePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
    const [viewer, params] = await Promise.all([getViewer(), searchParams]);
    const step = typeof params.step === 'string' ? params.step : '';
    const code = typeof params.code === 'string' ? params.code : '';
    if (!viewer) {
        redirect(loginHref(welcomeHref({ step: step || undefined, code: code || undefined })));
    }
    return (
        <Onboarding
            name={viewer.profile.name}
            hasTeams={viewer.teams.length > 0}
            startAtTeam={step === 'team' || viewer.teams.length > 0 || Boolean(code)}
            initialCode={code}
        />
    );
}
