'use client';

import { useEffect, useState, useTransition } from 'react';
import { AlarmClock, EyeOff, Moon, ShieldAlert } from 'lucide-react';
import { loadPlanningContext, updateTeamPlanning } from '@/actions/planningActions';
import { DEADLINE_WEEKDAYS, normalizeDeadlineSettings } from '@/lib/contiDeadline';
import { showAppToast } from '@/lib/appToast';
import { DEFAULT_DEADLINE_SETTINGS, type ContiDeadlineSettings } from '@/types/planning';
import type { TeamMember } from '@/types/team';
import { cn } from '@/lib/utils';

const TIME_OPTIONS = ['23:59', '22:00', '21:00', '18:00'];
const WEEKDAY_CHOICES = [1, 2, 3, 4, 5, 6];

/**
 * 팀 콘티 마감 알림 기본 규칙 설정 (팀·초대 화면).
 * 관리자만 바꿀 수 있고, 팀원은 현재 적용 중인 규칙을 확인합니다.
 */
export default function TeamDeadlineSettingsPanel({ teamId, me, titleClassName }: { teamId: string; me: TeamMember; titleClassName: string }) {
    const [settings, setSettings] = useState<ContiDeadlineSettings>(DEFAULT_DEADLINE_SETTINGS);
    const [loadedTeam, setLoadedTeam] = useState<string | null>(null);
    const [pending, startTransition] = useTransition();
    const admin = me.permission === 'owner';

    useEffect(() => {
        let active = true;
        void loadPlanningContext(teamId).then((result) => {
            if (!active) return;
            if (result.ok) {
                setSettings(normalizeDeadlineSettings(result.value.state.deadlineSettings));
                setLoadedTeam(teamId);
            }
        });
        return () => { active = false; };
    }, [teamId]);

    function update(patch: Partial<ContiDeadlineSettings>) {
        if (!admin || pending) return;
        const before = settings;
        const next = normalizeDeadlineSettings({ ...settings, ...patch });
        setSettings(next);
        startTransition(async () => {
            const result = await updateTeamPlanning(teamId, { type: 'deadline.settings', settings: next });
            if (!result.ok) {
                setSettings(before);
                showAppToast({ tone: 'danger', title: result.error });
                return;
            }
            showAppToast({
                group: 'deadline-settings',
                tone: 'success',
                title: '콘티 마감 규칙을 저장했어요',
                body: next.enabled ? `예배 전 ${DEADLINE_WEEKDAYS[next.weekday]}요일 ${next.time} 기준` : '자동 마감 알림을 껐어요',
                ttl: 2500,
            });
        });
    }

    const ready = loadedTeam === teamId;

    return (
        <section aria-labelledby="team-deadline-settings" className="min-w-0">
            <h2 id="team-deadline-settings" className={titleClassName}>콘티 마감 알림</h2>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {admin
                    ? '예배 전 콘티 마감 요일·시각과 자동 알림 규칙을 정해요. 일정별 마감은 콘티 화면에서 인도자도 따로 조정할 수 있어요.'
                    : '관리자가 정한 이 팀의 콘티 마감 기본 규칙이에요.'}
            </p>

            <div className={cn('mt-4 divide-y divide-border/70 border-y border-border/70', !ready && 'opacity-70')}>
                <ToggleSetting
                    icon={AlarmClock}
                    label="자동 마감 알림 사용"
                    detail={`예배 전 ${DEADLINE_WEEKDAYS[settings.weekday]}요일 ${settings.time} (한국 시간)까지 콘티가 확정되지 않으면 알립니다.`}
                    checked={settings.enabled}
                    disabled={!admin || pending || !ready}
                    onChange={(enabled) => update({ enabled })}
                />

                {settings.enabled && (
                    <>
                        <div className="space-y-3 py-4">
                            <p className="text-[14px] font-medium text-foreground">기본 마감 요일 · 시각</p>
                            <div className="flex flex-wrap items-center gap-2">
                                <div role="radiogroup" aria-label="기본 마감 요일" className="flex flex-wrap gap-1.5">
                                    {WEEKDAY_CHOICES.map((day) => {
                                        const active = settings.weekday === day;
                                        return (
                                            <button
                                                key={day}
                                                type="button"
                                                role="radio"
                                                aria-checked={active}
                                                disabled={!admin || pending || !ready}
                                                onClick={() => update({ weekday: day })}
                                                className={cn(
                                                    'inline-flex h-10 min-w-10 items-center justify-center rounded-full px-3 text-xs font-semibold transition-colors disabled:cursor-default',
                                                    active ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground hover:bg-muted/80',
                                                )}
                                            >
                                                {DEADLINE_WEEKDAYS[day]}
                                            </button>
                                        );
                                    })}
                                </div>
                                <label className="inline-flex items-center gap-1.5">
                                    <span className="sr-only">기본 마감 시각</span>
                                    <select
                                        aria-label="기본 마감 시각"
                                        value={settings.time}
                                        disabled={!admin || pending || !ready}
                                        onChange={(e) => update({ time: e.target.value })}
                                        className="h-10 rounded-full border border-border bg-card px-3.5 text-xs font-semibold text-foreground disabled:opacity-60"
                                    >
                                        {TIME_OPTIONS.map((t) => (
                                            <option key={t} value={t}>{t}</option>
                                        ))}
                                    </select>
                                </label>
                            </div>
                        </div>

                        <ToggleSetting
                            icon={Moon}
                            label="밤 시간(23:00–07:00) 알림 모아 보내기"
                            detail="밤에 지난 마감 알림은 아침 7시에 한 번에 발송해요."
                            checked={settings.quietHoursEnabled}
                            disabled={!admin || pending || !ready}
                            onChange={(quietHoursEnabled) => update({ quietHoursEnabled })}
                        />

                        <ToggleSetting
                            icon={ShieldAlert}
                            label="마감 12시간 후 관리자 알림"
                            detail="마감 후 12시간 동안 콘티가 올라오지 않으면 팀 관리자에게 알려요."
                            checked={settings.escalateToAdmin}
                            disabled={!admin || pending || !ready}
                            onChange={(escalateToAdmin) => update({ escalateToAdmin })}
                        />

                        <ToggleSetting
                            icon={EyeOff}
                            label="이름 숨김 콘티 요청 허용"
                            detail="팀원이 부담 없이 요청할 수 있도록 인도자·관리자에게 ‘팀원 1명’으로 표시해요."
                            checked={settings.allowAnonymous}
                            disabled={!admin || pending || !ready}
                            onChange={(allowAnonymous) => update({ allowAnonymous })}
                        />
                    </>
                )}
            </div>
        </section>
    );
}

function ToggleSetting({
    icon: Icon,
    label,
    detail,
    checked,
    disabled,
    onChange,
}: {
    icon: typeof AlarmClock;
    label: string;
    detail: string;
    checked: boolean;
    disabled: boolean;
    onChange: (value: boolean) => void;
}) {
    return (
        <div className="flex items-start gap-3 py-4">
            <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-2xl bg-muted text-foreground">
                <Icon size={16} aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
                <p className="text-[14px] font-medium text-foreground">{label}</p>
                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{detail}</p>
            </div>
            <button
                type="button"
                role="switch"
                aria-checked={checked}
                aria-label={label}
                disabled={disabled}
                onClick={() => onChange(!checked)}
                className={cn(
                    'relative inline-flex h-11 w-14 shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-60',
                )}
            >
                <span className={cn('relative block h-6 w-11 rounded-full transition-colors', checked ? 'bg-primary' : 'bg-input')}>
                    <span className={cn('absolute top-0.5 block size-5 rounded-full bg-card shadow-sm transition-all', checked ? 'left-[1.375rem]' : 'left-0.5')} />
                </span>
            </button>
        </div>
    );
}
