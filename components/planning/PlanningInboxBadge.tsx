'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Bell, Inbox } from 'lucide-react';
import { loadPlanningInbox } from '@/actions/planningActions';
import { linkedTeamId } from '@/lib/teamSelection';
import { cn } from '@/lib/utils';

export default function PlanningInboxBadge() {
    const pathname = usePathname();
    const requested = linkedTeamId(useSearchParams());
    // 주소에 팀이 없으면 서버가 HttpOnly 쿠키로 본문에 표시한 팀을 찾습니다.
    const viewing = pathname === '/dashboard/planning' ? requested ?? '' : undefined;
    return <InboxPoller key={viewing === undefined ? 'all' : `planning:${viewing}`} viewing={viewing} />;
}

function InboxPoller({ viewing }: { viewing?: string }) {
    const [inbox, setInbox] = useState<{ count: number; urgent: number; teamId?: string; target?: string; title?: string } | null>(null);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        let active = true, pending = false;
        async function refresh() {
            if (pending || document.visibilityState !== 'visible') return;
            pending = true;
            try {
                const result = await loadPlanningInbox(viewing);
                if (active) { if (result.ok) { setInbox(result.value); setFailed(false); } else setFailed(true); }
            } catch { if (active) setFailed(true); }
            finally { pending = false; }
        }
        void refresh();
        const timer = setInterval(() => void refresh(), 15000);
        window.addEventListener('focus', refresh);
        document.addEventListener('visibilitychange', refresh);
        window.addEventListener('worship-planning-changed', refresh);
        return () => { active = false; clearInterval(timer); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); window.removeEventListener('worship-planning-changed', refresh); };
    }, [viewing]);
    if (!inbox?.count && !failed) return null;
    const href = `/dashboard/planning?team=${encodeURIComponent(inbox?.teamId ?? '')}&tab=${inbox?.target ?? 'schedule'}&inbox=1`;
    const label = failed ? '알림 연결 확인 필요' : inbox?.urgent ? `긴급 미확인 ${inbox.urgent}건` : `새 알림 ${inbox?.count}건`;
    const detail = failed ? '눌러서 다시 확인해주세요' : inbox?.title;
    // 같은 알림을 한 번만 조회하고, 작은 화면에서는 헤더 안에 두어 입력란을 가리지 않습니다.
    const count = inbox?.urgent || inbox?.count || 0;
    return <aside className="shrink-0 lg:fixed lg:bottom-6 lg:left-[calc(16rem+1.5rem)] lg:z-40 lg:max-w-[min(24rem,calc(100vw-49rem))]" aria-label="팀 준비 알림">
        <Link href={href} title={[label, detail].filter(Boolean).join(' · ')} className="relative flex h-11 min-w-0 items-center justify-center gap-2.5 rounded-full border border-border bg-card text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40 active:scale-[0.98] motion-reduce:transform-none max-lg:w-11 lg:pl-1.5 lg:pr-4 lg:shadow-lg lg:shadow-black/5 dark:lg:shadow-black/40">
            <span className="lg:hidden" aria-hidden="true">
                <Inbox size={18} />
                <span className={cn('absolute -right-0.5 -top-0.5 min-w-4 rounded-full px-1 text-center text-[10px] font-bold leading-4', failed || inbox?.urgent ? 'bg-destructive text-destructive-foreground' : 'bg-brand text-brand-foreground')}>
                    {failed ? '!' : count > 99 ? '99+' : count}
                </span>
            </span>
            <span className="relative hidden size-8 shrink-0 items-center justify-center rounded-full bg-muted lg:flex">
                <Bell size={16} aria-hidden="true" className={failed ? 'text-muted-foreground' : 'text-foreground'} />
                {!failed && Boolean(inbox?.urgent) && <span aria-hidden="true" className="absolute right-1 top-1 size-2 rounded-full bg-secondary ring-2 ring-muted" />}
            </span>
            <span className="min-w-0 items-baseline gap-1.5 max-lg:sr-only lg:flex">
                <span role="status" className={cn('shrink-0 text-[13px] font-semibold', !failed && inbox?.urgent ? 'text-secondary' : 'text-foreground')}>{label}</span>
                {detail && <span className="min-w-0 truncate text-xs text-muted-foreground">{detail}</span>}
            </span>
        </Link>
    </aside>;
}
