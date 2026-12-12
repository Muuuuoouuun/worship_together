'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { selectTeam } from '@/actions/teamActions';
import { showAppToast } from '@/lib/appToast';
import { createTeamLinkSync, linkedTeamId } from '@/lib/teamSelection';

/**
 * 알림 · 초대 · 공유 링크의 ?team= 이 지금 팀과 다르면 그 팀으로 바꿉니다.
 * 그래야 이 화면만이 아니라 사이드바 · 홈 · 다른 화면도 같은 팀을 봅니다.
 */
export default function TeamParamSync({ currentId, teamIds }: { currentId: string; teamIds: string[] }) {
    const params = useSearchParams();
    const pathname = usePathname();
    const router = useRouter();
    const [sync] = useState(() => createTeamLinkSync(selectTeam));
    const mounted = useRef(false);

    useEffect(() => {
        mounted.current = true;
        const requested = linkedTeamId(params);
        const applyLink = async () => {
            const result = await sync(requested, currentId, teamIds);
            if (!mounted.current || !result) return;
            if (result.ok) router.refresh();
            else showAppToast({ group: 'team-switch', tone: 'danger', title: result.error });
        };
        void applyLink();
        // 오프라인에서 연 링크는 연결이 돌아올 때 같은 화면에서도 다시 시도합니다.
        if (requested) window.addEventListener('online', applyLink);
        return () => {
            mounted.current = false;
            window.removeEventListener('online', applyLink);
        };
    }, [sync, params, currentId, teamIds, pathname, router]);

    return null;
}
