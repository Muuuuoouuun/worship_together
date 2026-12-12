import { applyPlanningCommand, parsePlanningState, planningForViewer } from './planning';
import { planningStorageKey } from './planningDemo';
import type { DeadlineSources } from './contiDeadline';
import { emptyPlanningState, type PlanningCommand, type PlanningNotification, type PlanningState } from '../types/planning';
import type { TeamActionResult, TeamMember } from '../types/team';

export type PlanningSource =
    | { kind: 'none' }
    | { kind: 'local'; teamId: string; members: TeamMember[]; userId: string }
    | { kind: 'online'; teamId: string; userId: string };

export type LocalDeadlines = () => Pick<DeadlineSources, 'setlists' | 'detailsOf'>;
type Context = { state: PlanningState; members: TeamMember[] };
type Snapshot = Context & {
    ready: boolean;
    loaded: boolean;
    busy: boolean;
    error: string;
    latestUrgent?: PlanningNotification;
};
type Actions = {
    load: (teamId: string) => Promise<TeamActionResult<Context>>;
    save: (teamId: string, command: PlanningCommand) => Promise<TeamActionResult<PlanningState>>;
    notify: () => void;
};

function readLocal(teamId: string) {
    return parsePlanningState(JSON.parse(localStorage.getItem(planningStorageKey(teamId)) ?? 'null'));
}

/** 화면의 팀·사용자 한 쌍에만 속합니다. 다른 화면과는 저장 완료 이벤트만 공유합니다. */
export function createPlanningStore(source: PlanningSource, actions: Actions) {
    let snapshot: Snapshot = {
        state: emptyPlanningState(), members: source.kind === 'local' ? source.members : [],
        ready: source.kind === 'none', loaded: false, busy: false, error: '',
    };
    const listeners = new Set<() => void>();
    let revision = 0;
    let loading = false;
    let lastPayload = '';

    function publish(changes: Partial<Snapshot>) {
        snapshot = { ...snapshot, ...changes };
        for (const listener of listeners) listener();
    }

    function receive({ state, members }: Context) {
        const seen = new Set(snapshot.state.notifications.map(item => item.id));
        const urgent = snapshot.loaded && source.kind !== 'none'
            ? state.notifications.find(item => item.urgent && !item.readBy.includes(source.userId) && !seen.has(item.id))
            : undefined;
        publish({ state, members, latestUrgent: urgent ?? snapshot.latestUrgent, ready: true, loaded: true, error: '' });
    }

    async function refresh() {
        if (source.kind === 'none' || !listeners.size || loading || snapshot.busy) return;
        const current = revision;
        loading = true;
        try {
            if (source.kind === 'online') {
                const result = await actions.load(source.teamId);
                if (current !== revision) return;
                if (!result.ok) throw new Error(result.error);
                // 같은 응답이 15초마다 와도 화면을 다시 그리지 않습니다.
                const payload = JSON.stringify(result.value);
                if (payload !== lastPayload || snapshot.error) {
                    lastPayload = payload;
                    receive(result.value);
                }
            } else {
                const state = planningForViewer(readLocal(source.teamId), source.members, source.userId);
                receive({ state, members: source.members });
            }
        } catch (cause) {
            if (current === revision) publish({ ready: true, error: cause instanceof Error ? cause.message : '팀 일정을 불러오지 못했어요.' });
        } finally {
            if (current === revision) loading = false;
        }
    }

    async function dispatch(command: PlanningCommand, loadLocalDeadlines: LocalDeadlines) {
        if (source.kind === 'none' || !listeners.size || !snapshot.loaded || snapshot.busy) return false;
        const current = ++revision; // 저장 전에 시작한 조회가 새 상태를 덮지 못하도록 합니다.
        loading = false;
        publish({ busy: true, error: '' });
        try {
            let state: PlanningState;
            if (source.kind === 'online') {
                const result = await actions.save(source.teamId, command);
                if (!result.ok) throw new Error(result.error);
                state = result.value;
            } else {
                const full = applyPlanningCommand(readLocal(source.teamId), source.members, source.userId, command, undefined, new Date(), loadLocalDeadlines);
                localStorage.setItem(planningStorageKey(source.teamId), JSON.stringify(full));
                state = planningForViewer(full, source.members, source.userId);
            }
            if (current === revision) {
                lastPayload = '';
                receive({ state, members: snapshot.members });
            }
            actions.notify();
            return current === revision;
        } catch (cause) {
            if (current === revision) publish({ error: cause instanceof Error ? cause.message : '저장하지 못했어요. 다시 시도해주세요.' });
            return false;
        } finally {
            if (current === revision) publish({ busy: false });
        }
    }

    function subscribe(listener: () => void) {
        listeners.add(listener);
        if (listeners.size === 1) void refresh();
        return () => {
            listeners.delete(listener);
            if (!listeners.size) {
                revision += 1;
                loading = false;
                if (snapshot.busy) snapshot = { ...snapshot, busy: false };
            }
        };
    }

    return { getSnapshot: () => snapshot, subscribe, refresh, dispatch };
}
