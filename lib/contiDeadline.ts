import { isPlaceholderMember, type TeamMember } from '../types/team';
import {
    DEFAULT_DEADLINE_SETTINGS,
    planningDate,
    type ContiDeadlineSettings,
    type PlanningNotification,
    type PlanningState,
    type TeamSchedule,
} from '../types/planning';
import { linkedSetlistId, type LinkableSetlist } from './serviceLink';

/*
 * 콘티 마감 알림 · 인도자 콘티 요청 도메인 규칙 (docs/setlist-deadline-notifications.md).
 * - 기본 마감: 예배일 이전 가장 가까운 화요일 23:59 (한국 시간, 예배가 화요일이면 1주 전 화요일)
 * - 야간 시간(23:00–07:00 KST): 모든 예약 마감 알림을 07:00 이후에 발송
 * - 예약 알림 단계: 마감 하루 전 21:00(인도자) → 마감 3시간 전(인도자) → 마감 지남(인도자·배정 팀원) → 마감 후 12시간(관리자)
 * - 독촉 제한: 같은 팀원은 같은 예배에 3시간에 1회, 인도자 알림은 3시간 단위로 묶어 발송
 */

export const ANONYMOUS_AUTHOR_ID = 'anonymous';
export const ANONYMOUS_LABEL = '팀원 1명';
export const NUDGE_COOLDOWN_MS = 3 * 60 * 60 * 1000;
export const NUDGE_PRESETS = [
    '콘티 언제쯤 올라올까요?',
    '미리 연습하고 싶어요',
    '곡 제목만 먼저 알려주셔도 좋아요',
    'Key와 BPM이 궁금해요',
] as const;

export const DEADLINE_WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const;

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export function normalizeDeadlineSettings(value?: Partial<ContiDeadlineSettings> | null): ContiDeadlineSettings {
    const weekday = typeof value?.weekday === 'number' && Number.isInteger(value.weekday) && value.weekday >= 0 && value.weekday <= 6
        ? value.weekday
        : DEFAULT_DEADLINE_SETTINGS.weekday;
    const time = typeof value?.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value.time)
        ? value.time
        : DEFAULT_DEADLINE_SETTINGS.time;
    return {
        enabled: value?.enabled ?? DEFAULT_DEADLINE_SETTINGS.enabled,
        weekday,
        time,
        quietHoursEnabled: value?.quietHoursEnabled ?? DEFAULT_DEADLINE_SETTINGS.quietHoursEnabled,
        escalateToAdmin: value?.escalateToAdmin ?? DEFAULT_DEADLINE_SETTINGS.escalateToAdmin,
        allowAnonymous: value?.allowAnonymous ?? DEFAULT_DEADLINE_SETTINGS.allowAnonymous,
    };
}

/** UTC timestamp → KST 날짜 구성요소 (year, month 1..12, day, weekday 0..6, hour, minute) */
export function kstParts(dateOrIso: Date | string) {
    const ms = typeof dateOrIso === 'string' ? Date.parse(dateOrIso) : dateOrIso.getTime();
    const shifted = new Date(ms + KST_OFFSET_MS);
    return {
        year: shifted.getUTCFullYear(),
        month: shifted.getUTCMonth() + 1,
        day: shifted.getUTCDate(),
        weekday: shifted.getUTCDay(),
        hour: shifted.getUTCHours(),
        minute: shifted.getUTCMinutes(),
        ymd: shifted.toISOString().slice(0, 10),
    };
}

/** KST 날짜(YYYY-MM-DD)와 시각(HH:mm) → ISO 문자열(+09:00) */
export function kstIso(ymd: string, time: string): string {
    return `${ymd}T${time}:00+09:00`;
}

function addYmdDays(ymd: string, deltaDays: number): string {
    const [y, m, d] = ymd.split('-').map(Number);
    const utc = Date.UTC(y, m - 1, d) + deltaDays * DAY_MS;
    return new Date(utc).toISOString().slice(0, 10);
}

/**
 * 예배일 이전의 가장 가까운 목표 요일(기본 화요일) 마감 시각(KST ISO).
 * 예배일과 목표 요일이 같으면(예: 화요 예배) 1주 전 같은 요일로 계산합니다.
 */
export function defaultDeadlineForService(startsAtIso: string, settings?: Partial<ContiDeadlineSettings> | null): string {
    const cfg = normalizeDeadlineSettings(settings);
    const service = kstParts(startsAtIso);
    let back = (service.weekday - cfg.weekday + 7) % 7;
    if (back === 0) back = 7;
    const deadlineYmd = addYmdDays(service.ymd, -back);
    return kstIso(deadlineYmd, cfg.time);
}

/** 일정별 오버라이드가 있으면 그것을, 없으면 팀 기본 규칙 마감 시각을 반환합니다. */
export function effectiveDeadlineAt(event: Pick<TeamSchedule, 'startsAt' | 'contiDeadlineAt'>, settings?: Partial<ContiDeadlineSettings> | null): string {
    if (event.contiDeadlineAt && !Number.isNaN(Date.parse(event.contiDeadlineAt))) {
        return event.contiDeadlineAt;
    }
    return defaultDeadlineForService(event.startsAt, settings);
}

/** 한국 시간 밤 시간(23:00 ~ 06:59) 여부 */
export function isQuietHourKst(now: Date = new Date()): boolean {
    const { hour } = kstParts(now);
    return hour >= 23 || hour < 7;
}

/** 인도자 예정 시간 프리셋을 현재 KST 시각 기준 ISO로 계산합니다. */
export function buildEtaPresets(now: Date = new Date()): Array<{ id: string; label: string; until: string; untilLabel: string }> {
    const parts = kstParts(now);
    const today = parts.ymd;
    const tomorrow = addYmdDays(today, 1);
    const presets: Array<{ id: string; label: string; until: string; untilLabel: string }> = [];
    if (parts.hour < 18) {
        presets.push({ id: 'titles', label: '곡 제목부터 먼저 공유할게요', until: kstIso(today, '18:00'), untilLabel: '오늘 18:00' });
    }
    if (parts.hour < 23) {
        presets.push({ id: 'tonight', label: '오늘 밤 안에 올릴게요', until: kstIso(today, '23:59'), untilLabel: '오늘 23:59' });
    }
    presets.push({ id: 'morning', label: '내일 오전까지 올릴게요', until: kstIso(tomorrow, '12:00'), untilLabel: '내일 12:00' });
    return presets;
}

export type DeadlinePhase = 'before' | 'soon' | 'overdue' | 'done';

export interface DeadlineSnapshot {
    phase: DeadlinePhase;
    deadlineAt: string;
    deadlineLabel: string;
    statusText: string;
    etaActive: boolean;
    etaMessage: string | null;
    etaUntil: string | null;
}

export function formatDeadlineRelative(diffMs: number): string {
    const absHours = Math.max(1, Math.round(Math.abs(diffMs) / HOUR_MS));
    if (absHours >= 24) {
        const days = Math.floor(absHours / 24);
        const rem = absHours % 24;
        return rem > 0 ? `${days}일 ${rem}시간` : `${days}일`;
    }
    return `${absHours}시간`;
}

/** 화면에 표시할 콘티 마감 상태 스냅샷 */
export function computeDeadlineSnapshot(input: {
    event: Pick<TeamSchedule, 'startsAt' | 'contiDeadlineAt' | 'contiEta'>;
    confirmed: boolean;
    confirmedAt?: string | null;
    settings?: Partial<ContiDeadlineSettings> | null;
    now?: Date;
}): DeadlineSnapshot {
    const now = input.now ?? new Date();
    const deadlineAt = effectiveDeadlineAt(input.event, input.settings);
    const deadlineMs = Date.parse(deadlineAt);
    const nowMs = now.getTime();
    const deadlineLabel = planningDate(deadlineAt);
    const eta = input.event.contiEta;
    const etaActive = Boolean(eta && !Number.isNaN(Date.parse(eta.until)) && Date.parse(eta.until) > nowMs);

    if (input.confirmed) {
        const doneMs = input.confirmedAt ? Date.parse(input.confirmedAt) : nowMs;
        const lateMs = Number.isNaN(doneMs) ? 0 : doneMs - deadlineMs;
        const statusText = lateMs > 0 ? `마감 ${formatDeadlineRelative(lateMs)} 후 확정` : '콘티 확정';
        return {
            phase: 'done',
            deadlineAt,
            deadlineLabel,
            statusText,
            etaActive: false,
            etaMessage: null,
            etaUntil: null,
        };
    }

    const diffMs = deadlineMs - nowMs;
    if (diffMs <= 0) {
        return {
            phase: 'overdue',
            deadlineAt,
            deadlineLabel,
            statusText: `마감 ${formatDeadlineRelative(diffMs)} 지남`,
            etaActive,
            etaMessage: etaActive ? eta!.message : null,
            etaUntil: etaActive ? eta!.until : null,
        };
    }
    if (diffMs <= 24 * HOUR_MS) {
        return {
            phase: 'soon',
            deadlineAt,
            deadlineLabel,
            statusText: `마감까지 ${formatDeadlineRelative(diffMs)}`,
            etaActive,
            etaMessage: etaActive ? eta!.message : null,
            etaUntil: etaActive ? eta!.until : null,
        };
    }
    return {
        phase: 'before',
        deadlineAt,
        deadlineLabel,
        statusText: `마감까지 ${formatDeadlineRelative(diffMs)}`,
        etaActive,
        etaMessage: etaActive ? eta!.message : null,
        etaUntil: etaActive ? eta!.until : null,
    };
}

/** 일정의 콘티 담당 인도자 ID 목록 (일정 슬롯의 인도자 우선, 없으면 팀 인도자·관리자) */
export function deadlineLeaderIds(event: TeamSchedule, members: TeamMember[]): string[] {
    const isReachable = (id: string) => !isPlaceholderMember(id) && members.some((m) => m.userId === id);
    const slotLeaders = event.slots
        .filter((slot) => slot.role === 'leader' && slot.memberId && slot.attendance !== 'absent' && isReachable(slot.memberId))
        .map((slot) => slot.memberId!);
    if (slotLeaders.length) return [...new Set(slotLeaders)];
    return members
        .filter((m) => !isPlaceholderMember(m.userId) && (m.role === 'leader' || m.permission === 'owner'))
        .map((m) => m.userId);
}

/** 해당 일정에 배정된 팀원(불참·미가입 제외) */
export function deadlineDutyMemberIds(event: TeamSchedule, members: TeamMember[]): string[] {
    const isReachable = (id: string) => !isPlaceholderMember(id) && members.some((m) => m.userId === id);
    return [...new Set(
        event.slots
            .filter((slot) => slot.memberId && slot.attendance !== 'absent' && isReachable(slot.memberId))
            .map((slot) => slot.memberId!),
    )];
}

export interface ScheduledDeadlineNotice {
    dispatchKey: string;
    title: string;
    body: string;
    urgent: boolean;
    target: PlanningNotification['target'];
    entityId: string;
    recipientIds: string[];
}

/**
 * 단일 서버 1분 스케줄러가 호출하는 순수 평가 함수.
 * 아직 콘티가 확정되지 않은 다가오는 예배의 마감 알림 단계를 검사해 발송할 알림만 돌려줍니다.
 */
export function evaluateScheduledDeadlineNotices(input: {
    state: PlanningState;
    members: TeamMember[];
    confirmedSetlistIds: Set<string>;
    linkableSetlists: LinkableSetlist[];
    now?: Date;
}): ScheduledDeadlineNotice[] {
    const now = input.now ?? new Date();
    const settings = normalizeDeadlineSettings(input.state.deadlineSettings);
    if (!settings.enabled) return [];
    // 밤 시간(23:00–07:00 KST)에는 예약 마감 알림을 보내지 않고 07:00 이후에 보냅니다.
    if (settings.quietHoursEnabled && isQuietHourKst(now)) return [];

    const nowMs = now.getTime();
    const sent = input.state.deadlineDispatchLog ?? {};
    const adminIds = input.members
        .filter((m) => !isPlaceholderMember(m.userId) && m.permission === 'owner')
        .map((m) => m.userId);
    const out: ScheduledDeadlineNotice[] = [];

    for (const event of input.state.events) {
        if (event.cancelled || event.kind !== 'worship') continue;
        const startMs = Date.parse(event.startsAt);
        if (Number.isNaN(startMs) || startMs <= nowMs) continue;
        // 14일 이상 먼 미래 예배는 아직 마감 대상이 아닙니다.
        if (startMs - nowMs > 14 * DAY_MS) continue;

        const linkedId = linkedSetlistId(event, input.linkableSetlists);
        if (linkedId && input.confirmedSetlistIds.has(linkedId)) continue;

        // 인도자가 예정 시간을 알린 경우 그 시각까지는 마감 알림을 멈춥니다.
        if (event.contiEta && Date.parse(event.contiEta.until) > nowMs) continue;

        const deadlineAt = effectiveDeadlineAt(event, settings);
        const deadlineMs = Date.parse(deadlineAt);
        if (Number.isNaN(deadlineMs)) continue;

        const leaders = deadlineLeaderIds(event, input.members);
        const duty = deadlineDutyMemberIds(event, input.members);
        const deadlineText = planningDate(deadlineAt);
        const deadlineParts = kstParts(deadlineAt);
        const dayBefore21Ms = Date.parse(kstIso(addYmdDays(deadlineParts.ymd, -1), '21:00'));
        const before3hMs = deadlineMs - 3 * HOUR_MS;
        const admin12hMs = deadlineMs + 12 * HOUR_MS;
        const entityId = linkedId ?? event.id;
        const target: PlanningNotification['target'] = linkedId ? 'conti' : 'schedule';

        // 1) 마감 하루 전 21:00 (인도자) — 아직 마감 전이고 3시간 전 이전일 때만
        const dayBeforeKey = `${event.id}:day-before-21:${deadlineAt}`;
        if (!sent[dayBeforeKey] && nowMs >= dayBefore21Ms && nowMs < before3hMs && leaders.length) {
            out.push({
                dispatchKey: dayBeforeKey,
                title: '콘티 마감 하루 전이에요',
                body: `${event.title} · 마감 ${deadlineText} · 내일까지 콘티를 올려 주세요`,
                urgent: false,
                target,
                entityId,
                recipientIds: leaders,
            });
            continue;
        }

        // 2) 마감 3시간 전 (인도자) — 아직 마감 전일 때
        const before3hKey = `${event.id}:before-3h:${deadlineAt}`;
        if (!sent[before3hKey] && nowMs >= before3hMs && nowMs < deadlineMs && leaders.length) {
            out.push({
                dispatchKey: before3hKey,
                title: '콘티 마감 3시간 전이에요',
                body: `${event.title} · 마감 ${deadlineText} · 곡 제목만 먼저 공유해도 돼요`,
                urgent: false,
                target,
                entityId,
                recipientIds: leaders,
            });
            continue;
        }

        // 3) 마감 지남 (인도자 긴급 + 배정 팀원) — 화 23:59 마감이면 수 07:00에 발송됨
        const overdueKey = `${event.id}:overdue:${deadlineAt}`;
        if (!sent[overdueKey] && nowMs >= deadlineMs) {
            const recipients = [...new Set([...leaders, ...duty])];
            if (recipients.length) {
                out.push({
                    dispatchKey: overdueKey,
                    title: '콘티 마감이 지났어요',
                    body: `${event.title} · 마감 ${deadlineText} · 아직 콘티가 확정되지 않았어요`,
                    urgent: true,
                    target,
                    entityId,
                    recipientIds: recipients,
                });
            }
        }

        // 4) 마감 후 12시간 미등록 (팀 관리자)
        const adminKey = `${event.id}:admin-12h:${deadlineAt}`;
        if (settings.escalateToAdmin && !sent[adminKey] && nowMs >= admin12hMs && adminIds.length) {
            out.push({
                dispatchKey: adminKey,
                title: '콘티가 마감 12시간째 미등록이에요',
                body: `${event.title} · 마감 ${deadlineText} · 인도자와 진행 상황을 확인해 주세요`,
                urgent: true,
                target,
                entityId,
                recipientIds: adminIds,
            });
        }
    }

    return out;
}
