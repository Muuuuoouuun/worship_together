'use client';

import { useMemo, useState } from 'react';
import { AlarmClock, Check, Clock, EyeOff, Hand, SlidersHorizontal, Undo2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { buttonVariants } from '@/components/ui/button';
import { planningDate, type ContiDeadlineSettings } from '@/types/planning';
import {
    ANONYMOUS_AUTHOR_ID,
    ANONYMOUS_LABEL,
    buildEtaPresets,
    computeDeadlineSnapshot,
    kstParts,
    normalizeDeadlineSettings,
    NUDGE_COOLDOWN_MS,
    NUDGE_PRESETS,
    type DeadlinePhase,
} from '@/lib/contiDeadline';
import { useConti } from './context';
import type { ServiceDay } from './planningBridge';
import { PlanningError, pill, pillOn, useDispatch } from './planningUi';
import { Avatar, Eyebrow, TONE_BLOCK, TONE_ICON, body, chip, ink, line, sub } from './ui';
import type { ContiSetlist, Tone } from './model';

const PHASE_STYLE: Record<DeadlinePhase, { tone: Tone; text: string }> = {
    before: { tone: 'sky', text: 'text-sky-700 dark:text-sky-300' },
    soon: { tone: 'sand', text: 'text-amber-700 dark:text-amber-400' },
    overdue: { tone: 'peach', text: 'text-orange-700 dark:text-orange-400' },
    done: { tone: 'mint', text: 'text-emerald-700 dark:text-emerald-400' },
};

function toLocalDatetimeInput(iso: string): string {
    const p = kstParts(iso);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/**
 * 이번 주 예배의 콘티 마감 상태 · 팀원 요청(이름 숨김 지원) · 인도자 예정 시간 답변 카드.
 * docs/setlist-deadline-notifications.md 정책을 실제 Planning 명령과 연결합니다.
 */
export default function ContiDeadlineCard({ setlist }: { setlist: ContiSetlist | null }) {
    const { planning, today } = useConti();
    const { send, busy } = useDispatch();

    // 이번 주 콘티와 연결된 예배(또는 오늘 이후 가장 가까운 예배)를 찾습니다.
    const service: ServiceDay | null = useMemo(() => {
        if (!planning.ready || !planning.services.length) return null;
        if (setlist) {
            const linked = planning.services.find((s) => s.setlistId === setlist.id)
                ?? planning.services.find((s) => s.date === setlist.date);
            if (linked) return linked;
        }
        return planning.services.find((s) => s.date >= today) ?? null;
    }, [planning.ready, planning.services, setlist, today]);

    const settings: ContiDeadlineSettings = useMemo(
        () => normalizeDeadlineSettings(planning.deadlineSettings),
        [planning.deadlineSettings],
    );

    const [composerOpen, setComposerOpen] = useState(false);
    const [preset, setPreset] = useState<string>(NUDGE_PRESETS[0]);
    const [extra, setExtra] = useState('');
    const [anonymous, setAnonymous] = useState(false);
    const [adjustOpen, setAdjustOpen] = useState(false);
    const [customDeadline, setCustomDeadline] = useState('');

    if (!service || !settings.enabled) return null;

    const confirmed = setlist?.status === 'confirmed';
    if (confirmed) return null;

    const now = new Date();
    const serviceStartsAt = service.startsAt ?? `${service.date}T${service.time || '11:00'}:00+09:00`;
    const snapshot = computeDeadlineSnapshot({
        event: {
            startsAt: serviceStartsAt,
            contiDeadlineAt: service.contiDeadlineAt,
            contiEta: service.contiEta,
        },
        confirmed: false,
        settings,
        now,
    });

    const viewer = planning.viewer;
    const isAssigned = Boolean(
        viewer && (
            service.assignments.length === 0 ||
            service.assignments.some((slot) => slot.memberId === viewer.id && slot.status !== 'declined')
        ),
    );
    const isLeaderOrManager = Boolean(
        viewer && (
            viewer.canManage ||
            viewer.role === 'leader' ||
            service.assignments.some((slot) => slot.role === 'leader' && slot.memberId === viewer.id && slot.status !== 'declined')
        ),
    );

    const openNudges = planning.requests.filter(
        (req) => req.source === 'request' && req.kind === 'reminder' && !req.done && req.eventId === service.eventId,
    );
    const myRecentNudge = openNudges.find(
        (req) => req.mine && now.getTime() - Date.parse(req.createdAt) < NUDGE_COOLDOWN_MS,
    );
    const etaPresets = buildEtaPresets(now);
    const etaAuthorName = service.contiEta
        ? planning.roster.find((m) => m.id === service.contiEta?.byId)?.name ?? '인도자'
        : null;
    const style = PHASE_STYLE[snapshot.phase];
    const canAct = Boolean(planning.actions) && !busy;

    async function sendNudge() {
        if (!service || !canAct) return;
        const message = extra.trim() ? `${preset} ${extra.trim()}` : preset;
        const ok = await send({
            type: 'conti.nudge',
            eventId: service.eventId,
            setlistId: setlist?.id ?? service.setlistId ?? undefined,
            setlistTitle: setlist?.service ?? service.setlistTitle ?? service.title,
            body: message,
            anonymous: settings.allowAnonymous ? anonymous : false,
        });
        if (ok) {
            setExtra('');
            setComposerOpen(false);
        }
    }

    async function saveCustomDeadline() {
        if (!service || !customDeadline || !canAct) return;
        const iso = `${customDeadline}:00+09:00`;
        const ok = await send({ type: 'event.setDeadline', eventId: service.eventId, deadlineAt: iso });
        if (ok) setAdjustOpen(false);
    }

    return (
        <section aria-label="콘티 마감 상태" className={cn('space-y-4 rounded-3xl p-5', TONE_BLOCK[style.tone])}>
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <Eyebrow>
                        콘티 마감 · <span className={cn('font-semibold', style.text)}>{snapshot.statusText}</span>
                    </Eyebrow>
                    <h3 className={cn('mt-1 text-[16px] font-semibold tracking-tight', ink)}>
                        {snapshot.phase === 'overdue'
                            ? '아직 확정된 콘티가 없어요'
                            : snapshot.phase === 'soon'
                                ? '곧 콘티 마감이에요'
                                : `${service.title} 콘티 준비 중`}
                    </h3>
                    <p className={cn('mt-1 flex items-center gap-1.5 text-xs', body)}>
                        <Clock size={13} aria-hidden="true" />
                        마감 {snapshot.deadlineLabel}
                        {service.contiDeadlineAt ? ' (일정별 조정됨)' : ''}
                    </p>
                </div>
                <AlarmClock size={20} className={cn('shrink-0', TONE_ICON[style.tone])} aria-hidden="true" />
            </div>

            <PlanningError />

            {snapshot.etaActive && snapshot.etaMessage && snapshot.etaUntil && (
                <div className="rounded-2xl bg-card/85 px-4 py-3 text-xs leading-relaxed ring-1 ring-border/70">
                    <p className={cn('font-semibold', ink)}>{etaAuthorName}님이 예정 시간을 알려줬어요</p>
                    <p className={cn('mt-1 text-[13px]', body)}>{snapshot.etaMessage}</p>
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                        <span className={sub}>예정 {planningDate(snapshot.etaUntil)}까지 요청과 마감 알림을 멈춰요</span>
                        {isLeaderOrManager && (
                            <button
                                type="button"
                                disabled={!canAct}
                                onClick={() => void send({ type: 'conti.setEta', eventId: service.eventId, until: null })}
                                className={cn('text-xs font-medium underline underline-offset-2', sub)}
                            >
                                해제
                            </button>
                        )}
                    </div>
                </div>
            )}

            {/* 배정된 팀원: 콘티 요청(독촉) 보내기 / 취소 */}
            {isAssigned && !isLeaderOrManager && (
                <div className="space-y-3 border-t border-foreground/10 pt-3.5">
                    {myRecentNudge ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                                <p className={cn('font-semibold', ink)}>
                                    콘티 요청을 보냈어요
                                    {myRecentNudge.anonymous && <span className={cn('ml-1 font-normal', sub)}>· 이름 숨김으로 보냄</span>}
                                </p>
                                <p className={cn('mt-0.5 truncate', body)}>{myRecentNudge.body}</p>
                                <p className={cn('mt-0.5 text-[11px]', sub)}>3시간 뒤 다시 요청할 수 있어요 · 콘티가 확정되면 자동 완료돼요</p>
                            </div>
                            <button
                                type="button"
                                disabled={!canAct}
                                onClick={() => void send({ type: 'request.delete', requestId: myRecentNudge.id })}
                                className={pill}
                            >
                                <Undo2 size={13} aria-hidden="true" /> 요청 취소
                            </button>
                        </div>
                    ) : snapshot.etaActive ? (
                        <p className={cn('text-xs', sub)}>인도자가 알려 준 예정 시간까지는 추가 요청을 멈춰요.</p>
                    ) : composerOpen ? (
                        <div className="space-y-3">
                            <div className="flex flex-wrap gap-1.5" role="group" aria-label="보낼 말 고르기">
                                {NUDGE_PRESETS.map((item) => (
                                    <button
                                        key={item}
                                        type="button"
                                        aria-pressed={preset === item}
                                        onClick={() => setPreset(item)}
                                        className={preset === item ? pillOn : pill}
                                    >
                                        {item}
                                    </button>
                                ))}
                            </div>
                            <label className={cn('flex h-11 items-center rounded-full border bg-card/90 px-4', line)}>
                                <span className="sr-only">덧붙일 말</span>
                                <input
                                    value={extra}
                                    onChange={(e) => setExtra(e.target.value)}
                                    maxLength={200}
                                    placeholder="덧붙일 말 (선택, 최대 200자)"
                                    className={cn('min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground/70', ink)}
                                />
                            </label>
                            {settings.allowAnonymous && (
                                <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-2xl bg-card/70 px-3.5 py-2 text-xs">
                                    <span className="flex items-center gap-2">
                                        <EyeOff size={15} className={sub} aria-hidden="true" />
                                        <span className={ink}>
                                            이름 숨기고 보내기 <span className={sub}>({ANONYMOUS_LABEL}으로 표시)</span>
                                        </span>
                                    </span>
                                    <input
                                        type="checkbox"
                                        checked={anonymous}
                                        onChange={(e) => setAnonymous(e.target.checked)}
                                        className="size-4 accent-primary"
                                    />
                                </label>
                            )}
                            <div className="flex flex-wrap gap-2">
                                <button
                                    type="button"
                                    disabled={!canAct}
                                    onClick={() => void sendNudge()}
                                    className={cn(buttonVariants({ size: 'sm' }), 'flex-1')}
                                >
                                    <Hand size={14} aria-hidden="true" /> 요청 보내기
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setComposerOpen(false)}
                                    className={buttonVariants({ variant: 'outline', size: 'sm' })}
                                >
                                    닫기
                                </button>
                            </div>
                        </div>
                    ) : (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className={cn('text-xs', sub)}>
                                {snapshot.phase === 'overdue'
                                    ? '마감이 지나 인도자에게 콘티를 요청할 수 있어요.'
                                    : '급하게 확인이 필요하면 마감 전에도 요청할 수 있어요.'}
                            </p>
                            <button
                                type="button"
                                disabled={!canAct}
                                onClick={() => setComposerOpen(true)}
                                className={buttonVariants({ variant: snapshot.phase === 'overdue' ? 'default' : 'outline', size: 'sm' })}
                            >
                                <Hand size={14} aria-hidden="true" /> 콘티 요청하기
                            </button>
                        </div>
                    )}
                </div>
            )}

            {/* 인도자 · 관리자: 기다리는 팀원, 예정 시간 답변, 일정별 마감 조정 */}
            {isLeaderOrManager && (
                <div className="space-y-3 border-t border-foreground/10 pt-3.5">
                    {openNudges.length > 0 && (
                        <div className="space-y-2">
                            <p className={cn('text-xs font-semibold', ink)}>
                                기다리는 팀원 {openNudges.length}명
                            </p>
                            <ul className="space-y-2">
                                {openNudges.slice(0, 5).map((req) => (
                                    <li key={req.id} className="flex items-start gap-2.5 rounded-2xl bg-card/80 px-3 py-2.5 text-xs">
                                        {req.authorId === ANONYMOUS_AUTHOR_ID ? (
                                            <span
                                                aria-hidden="true"
                                                className={cn('inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold', chip, sub)}
                                            >
                                                ?
                                            </span>
                                        ) : (
                                            <Avatar name={req.author ?? '팀원'} size="xs" />
                                        )}
                                        <div className="min-w-0 flex-1">
                                            <p className="flex items-center justify-between gap-2">
                                                <span className={cn('font-semibold', ink)}>{req.author ?? ANONYMOUS_LABEL}</span>
                                                <span className={sub}>{req.ago}</span>
                                            </p>
                                            <p className={cn('mt-0.5', body)}>{req.body}</p>
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}

                    <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className={cn('text-xs font-medium', body)}>예정 시간 알려주기</p>
                            <button
                                type="button"
                                onClick={() => {
                                    if (!adjustOpen) setCustomDeadline(toLocalDatetimeInput(snapshot.deadlineAt));
                                    setAdjustOpen((v) => !v);
                                }}
                                className={cn('inline-flex items-center gap-1 text-xs font-medium underline-offset-2 hover:underline', sub)}
                            >
                                <SlidersHorizontal size={12} aria-hidden="true" />
                                마감 시각 조정
                            </button>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                            {etaPresets.map((opt) => {
                                const active = snapshot.etaActive && snapshot.etaMessage === opt.label;
                                return (
                                    <button
                                        key={opt.id}
                                        type="button"
                                        disabled={!canAct}
                                        aria-pressed={active}
                                        onClick={() => void send({ type: 'conti.setEta', eventId: service.eventId, until: opt.until, message: opt.label })}
                                        className={active ? pillOn : pill}
                                    >
                                        {active && <Check size={12} aria-hidden="true" />}
                                        {opt.label}
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {adjustOpen && (
                        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-card/85 p-3 ring-1 ring-border/70">
                            <label className="min-w-0 flex-1">
                                <span className="sr-only">이 예배의 콘티 마감 시각 (한국 시간)</span>
                                <input
                                    type="datetime-local"
                                    value={customDeadline}
                                    onChange={(e) => setCustomDeadline(e.target.value)}
                                    className={cn('h-10 w-full rounded-xl border bg-background px-3 text-xs', line, ink)}
                                />
                            </label>
                            <button
                                type="button"
                                disabled={!canAct || !customDeadline}
                                onClick={() => void saveCustomDeadline()}
                                className={buttonVariants({ size: 'sm' })}
                            >
                                저장
                            </button>
                            {service.contiDeadlineAt && (
                                <button
                                    type="button"
                                    disabled={!canAct}
                                    onClick={() => void send({ type: 'event.setDeadline', eventId: service.eventId, deadlineAt: null }).then((ok) => { if (ok) setAdjustOpen(false); })}
                                    className={buttonVariants({ variant: 'outline', size: 'sm' })}
                                >
                                    기본값
                                </button>
                            )}
                        </div>
                    )}
                </div>
            )}
        </section>
    );
}
