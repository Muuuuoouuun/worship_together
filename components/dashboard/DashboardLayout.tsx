import React, { Suspense } from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import ThemeToggle from '@/components/ui/ThemeToggle';
import { DesktopInstall } from '@/components/ui/PwaInstallPrompt';
import LogoMark from '@/components/brand/LogoMark';
import AppToaster from '@/components/app/AppToaster';
import TeamConnection, { type TeamConnectionInput } from '@/components/app/TeamConnection';
import TeamSwitcher from '@/components/app/TeamSwitcher';
import TeamParamSync from '@/components/app/TeamParamSync';
import { can, isAdmin } from '@/lib/permissions';
import { getViewer } from '@/lib/server/viewer';
import AccountMenu from '@/components/auth/AccountMenu';
import PlanningInbox from '@/components/planning/PlanningInbox';
import LiveSessionMiniBar from '@/components/session/LiveSessionMiniBar';
import MobileNav from './MobileNav';
import SidebarNav from './SidebarNav';

function Brand({ compact = false }: { compact?: boolean }) {
    return (
        <Link href="/dashboard" className="inline-flex min-h-11 min-w-0 items-center gap-2.5 rounded-xl transition-opacity hover:opacity-80">
            <LogoMark bold={compact} className={compact ? 'size-7' : 'size-9'} />
            <span className="min-w-0">
                <span className={compact ? 'block truncate text-[13px] min-[350px]:text-[15px] font-bold tracking-tight text-foreground' : 'block text-[17px] font-bold tracking-tight text-foreground'}>Worship Together</span>
                {!compact && <span className="block text-[11px] text-muted-foreground">함께 준비하는 예배</span>}
            </span>
        </Link>
    );
}

function HomeMark() {
    return (
        <Link href="/dashboard" aria-label="Worship Together 홈" className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl transition-opacity hover:opacity-80">
            <LogoMark bold className="size-7" />
        </Link>
    );
}

/**
 * 앱 공통 틀(사이드바·모바일 헤더·하단 내비·라이브 미니바·알림 자리).
 * app/(app)/layout.tsx 에서 한 번만 그리므로 화면을 옮겨도 다시 만들어지지 않습니다.
 * 본문 폭과 여백도 여기서 한 번만 정합니다.
 * 로그인한 사람은 지금 팀과 실시간으로 이어지고(TeamConnection), 팀이 없으면 시작 화면(/welcome)으로 갑니다.
 */
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
    const viewer = await getViewer();
    if (viewer && !viewer.teams.length && !viewer.profile.onboardedAt) redirect('/welcome');
    const connection: TeamConnectionInput | null = viewer?.team && viewer.member
        ? {
            userId: viewer.user.id,
            userName: viewer.profile.name,
            teamId: viewer.team.id,
            teamName: viewer.team.name,
            teams: viewer.teams.map((team) => ({ id: team.id, name: team.name })),
            isAdmin: isAdmin(viewer.member),
            canRun: can(viewer.member, viewer.policy, 'sessionRun'),
            canEditConti: can(viewer.member, viewer.policy, 'contiEdit'),
            policy: viewer.policy,
        }
        : null;
    const switcher = (variant: 'sidebar' | 'compact') => connection ? (
        <Suspense fallback={null}>
            <TeamSwitcher teams={connection.teams} currentId={connection.teamId} variant={variant} />
        </Suspense>
    ) : null;
    return (
        <TeamConnection key={connection?.userId ?? 'guest'} value={connection}>
        <a href="#main-content" className="sr-only fixed left-4 top-4 z-[100] rounded-xl bg-primary px-4 py-3 text-primary-foreground focus:not-sr-only">본문으로 건너뛰기</a>
        <div className="flex min-h-screen bg-background text-foreground [--app-header-h:calc(env(safe-area-inset-top)+3.5rem)] lg:[--app-header-h:0px]">
            {/* 데스크톱 사이드바 */}
            <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col border-r border-border/70 bg-card lg:flex">
                <div className="space-y-3 px-4 pb-4 pt-[max(1.5rem,env(safe-area-inset-top))]">
                    <div className="px-2">
                        <Brand />
                    </div>
                    {switcher('sidebar')}
                </div>
                <SidebarNav />
                <DesktopInstall />
                <div className="flex flex-col items-start gap-2 border-t border-border/70 p-4 [&_details>div]:bottom-[calc(100%+8px)] [&_details>div]:left-0 [&_details>div]:right-auto [&_details>div]:top-auto">
                    <ThemeToggle />
                    <Suspense fallback={<p role="status" className="min-h-10 py-2 text-sm text-muted-foreground">계정 확인 중…</p>}>
                        <AccountMenu />
                    </Suspense>
                </div>
            </aside>

            <div className="flex min-w-0 flex-1 flex-col lg:ml-64">
                {/* 모바일 상단 헤더 */}
                <header className="sticky top-0 z-30 border-b border-border/70 bg-card/90 pt-[env(safe-area-inset-top)] backdrop-blur-md lg:contents">
                    <div className="safe-area-x flex h-14 items-center gap-1 sm:gap-2 lg:contents">
                        <div className="mr-auto flex min-w-0 items-center lg:hidden">
                            {connection ? (
                                <div className="-ml-2 flex min-w-0 items-center">
                                    <HomeMark />
                                    {switcher('compact')}
                                </div>
                            ) : <Brand compact />}
                        </div>
                        <Suspense fallback={null}>
                            <PlanningInbox />
                        </Suspense>
                        <div className="flex shrink-0 items-center gap-1 sm:gap-2 lg:hidden">
                            <ThemeToggle />
                            <Suspense fallback={<div className="size-10 animate-pulse rounded-full bg-muted" />}>
                                <AccountMenu />
                            </Suspense>
                        </div>
                    </div>
                </header>

                {/* 본문: 모든 화면이 같은 폭·여백을 씁니다 */}
                {/* 서비스 워커는 로그인 정보가 없는 화면만 오프라인용으로 보관합니다. */}
                <main id="main-content" data-wt-offline={viewer ? undefined : 'guest'} tabIndex={-1} className="w-full flex-1 px-4 pb-[calc(9rem+env(safe-area-inset-bottom))] pt-5 outline-none sm:px-6 sm:pt-6 lg:px-10 lg:pb-24 lg:pt-10">
                    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">{children}</div>
                </main>

                <LiveSessionMiniBar />
                <MobileNav />
            </div>
            <AppToaster />
            {connection ? (
                <Suspense fallback={null}>
                    <TeamParamSync key={connection.userId} currentId={connection.teamId} teamIds={connection.teams.map((team) => team.id)} />
                </Suspense>
            ) : null}
        </div>
        </TeamConnection>
    );
}
