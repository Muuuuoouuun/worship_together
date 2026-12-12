import Link from 'next/link';
import { ArrowRight, LockKeyhole } from 'lucide-react';
import { getViewer } from '@/lib/server/viewer';
import { COMMUNITY_KINDS, type CommunityKind } from '@/types/community';
import { cn } from '@/lib/utils';
import { buttonVariants } from '@/components/ui/button';
import PageHeader from '@/components/ui/PageHeader';
import { TONE_BLOCK } from '@/components/ui/tones';
import CommunityBoard from './CommunityBoard';
import { boards } from './communityCopy';

export default async function CommunityRoutePage({ kind, teamId }: { kind: CommunityKind; teamId?: string }) {
    const viewer = await getViewer(teamId);
    const team = viewer?.team;
    const board = boards[kind];
    return (
        <div className="mx-auto w-full max-w-3xl space-y-6">
            <PageHeader eyebrow={team?.name} title={board.title} description={board.description} className="[overflow-wrap:anywhere]" />
            <nav aria-label="나눔과 돌봄" className="grid grid-cols-4 gap-1 rounded-2xl bg-muted p-1">
                {COMMUNITY_KINDS.map(key => {
                    const { icon: Icon, tab, href } = boards[key];
                    return <Link key={key} href={team ? `${href}?team=${encodeURIComponent(team.id)}` : href}
                        aria-current={kind === key ? 'page' : undefined}
                        className={cn('flex min-h-11 items-center justify-center gap-1.5 rounded-xl text-sm font-semibold transition-colors',
                            kind === key ? 'bg-card text-brand shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
                        <Icon className="hidden size-4 sm:block" aria-hidden="true" />{tab}
                    </Link>;
                })}
            </nav>
            {team ? (
                <CommunityBoard key={`${viewer.user.id}:${team.id}:${kind}`} kind={kind} actor={viewer.user.id} teamId={team.id} teamName={team.name} />
            ) : (
                <section className={cn('rounded-3xl p-6 sm:p-8', TONE_BLOCK[board.tone])}>
                    <LockKeyhole className="size-6 text-brand" aria-hidden="true" />
                    <h2 className="mt-4 text-lg font-semibold">{viewer ? '함께할 팀을 선택해 주세요' : '팀원만 이용할 수 있는 공간이에요'}</h2>
                    <p className="mt-2 max-w-md text-sm leading-relaxed text-muted-foreground [word-break:keep-all]">
                        {viewer ? '초대 코드가 있다면 팀에 참여하세요. 직접 새 팀을 만들어도 좋아요.' : '로그인하고 팀에 참여하면 글을 읽고 남길 수 있어요. 비공개 글은 작성자만 볼 수 있어요.'}
                    </p>
                    <Link className={cn(buttonVariants(), 'mt-5')} href={viewer ? '/welcome?step=team' : `/login?callbackUrl=${encodeURIComponent(board.href)}`}>
                        {viewer ? '팀 만들기 · 참여' : '로그인'}<ArrowRight aria-hidden="true" />
                    </Link>
                </section>
            )}
        </div>
    );
}
