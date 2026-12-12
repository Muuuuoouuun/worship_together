'use client';

import { useLayoutEffect } from 'react';
import { registerOnlineTeams } from '@/lib/teamDocSync';

/** 자식 화면의 저장소 읽기(useEffect) 전에 서버가 확인한 계정으로 전환합니다. */
export function useTeamDocAccount(actor: string | null, teamIds: string[]) {
    const ids = teamIds.join(',');
    useLayoutEffect(() => registerOnlineTeams(ids.split(',').filter(Boolean), actor), [actor, ids]);
}
