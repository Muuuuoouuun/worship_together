'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { loadPlanningContext, updateTeamPlanning } from '@/actions/planningActions';
import { applyPlanningCommand, planningForViewer } from '@/lib/planning';
import { PLANNING_CHANGED_EVENT, planningStorageKey } from '@/lib/planningDemo';
import { createPlanningStore, type LocalDeadlines, type PlanningSource } from '@/lib/planningStore';
import type { PlanningCommand, PlanningState } from '@/types/planning';
import type { TeamMember } from '@/types/team';
import type { ContiSetlist } from './model';
import { deadlineDocuments } from './planningBridge';

export type { PlanningSource } from '@/lib/planningStore';

export interface PlanningConnection {
    state: PlanningState;
    members: TeamMember[];
    ready: boolean;
    busy: boolean;
    error: string;
    dispatch: (command: PlanningCommand) => Promise<boolean>;
    refresh: () => Promise<void>;
}

const ONLINE_POLL_MS = 15000;
const actions = {
    load: loadPlanningContext,
    save: updateTeamPlanning,
    notify: () => window.dispatchEvent(new Event(PLANNING_CHANGED_EVENT)),
};

export function usePlanning(source: PlanningSource, loadLocalDeadlines: LocalDeadlines) {
    const kind = source.kind;
    const teamId = source.kind === 'none' ? '' : source.teamId;
    const userId = source.kind === 'none' ? '' : source.userId;
    const members = source.kind === 'local' ? source.members : null;
    // 서버가 같은 팀의 새 props를 보내도 진행 중인 저장은 유지합니다.
    // 팀·사용자나 체험용 권한 명단이 바뀌면 첫 렌더부터 별개의 스냅샷을 씁니다.
    const store = useMemo(() => createPlanningStore(
        kind === 'none' ? { kind } : members ? { kind: 'local', teamId, userId, members } : { kind: 'online', teamId, userId },
        actions,
    ), [kind, teamId, userId, members]);
    const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

    useEffect(() => {
        if (kind === 'none') return;
        const visible = () => {
            if (document.visibilityState === 'visible') void store.refresh();
        };
        const storage = (event: StorageEvent) => {
            if (event.key === planningStorageKey(teamId) || event.key === null) void store.refresh();
        };
        const timer = kind === 'online' ? setInterval(visible, ONLINE_POLL_MS) : undefined;
        window.addEventListener('focus', visible);
        document.addEventListener('visibilitychange', visible);
        if (kind === 'local') window.addEventListener('storage', storage);
        window.addEventListener(PLANNING_CHANGED_EVENT, visible);
        return () => {
            clearInterval(timer);
            window.removeEventListener('focus', visible);
            document.removeEventListener('visibilitychange', visible);
            window.removeEventListener('storage', storage);
            window.removeEventListener(PLANNING_CHANGED_EVENT, visible);
        };
    }, [kind, teamId, store]);

    const dispatch = useCallback((command: PlanningCommand) => store.dispatch(command, loadLocalDeadlines), [store, loadLocalDeadlines]);
    return useMemo(() => ({ ...snapshot, dispatch, refresh: store.refresh }), [snapshot, dispatch, store]);
}

/** 시안 페이지용: 저장소 없이 메모리에서만 같은 규칙으로 동작합니다. */
export function useMemoryPlanning(initial: PlanningState, members: TeamMember[], userId: string, now: Date, setlists: ContiSetlist[]): PlanningConnection {
    const [full, setFull] = useState(initial);
    const [error, setError] = useState('');
    // 규칙 위반은 setState 안이 아니라 밖에서 던져야 여기서 잡아 화면에 보여줄 수 있습니다.
    const fullRef = useRef(full);
    const dispatch = useCallback(async (command: PlanningCommand): Promise<boolean> => {
        try {
            const next = applyPlanningCommand(fullRef.current, members, userId, command, undefined, now, () => deadlineDocuments(setlists));
            fullRef.current = next;
            setFull(next);
            setError('');
            return true;
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : '저장하지 못했어요.');
            return false;
        }
    }, [members, userId, now, setlists]);
    const refresh = useCallback(async () => {}, []);
    return useMemo(
        () => ({ state: planningForViewer(full, members, userId), members, ready: true, busy: false, error, dispatch, refresh }),
        [full, members, userId, error, dispatch, refresh],
    );
}
