'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, Plus, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { TONE_BLOCK } from '@/components/ui/tones';
import { cn } from '@/lib/utils';
import type { CommunityInput, CommunityKind } from '@/types/community';
import { boards } from './communityCopy';
import { useCommunity } from './useCommunity';
import CommunityComposer from './CommunityComposer';
import CommunityPost from './CommunityPost';

type Props = { kind: CommunityKind; actor: string; teamId: string; teamName: string };

export default function CommunityBoard({ kind, actor, teamId, teamName }: Props) {
    const { page, error, signIn, refresh, turn, mutate, pending, clearError } = useCommunity(teamId, kind, actor);
    const [compose, setCompose] = useState(false);
    const [notice, setNotice] = useState('');
    const board = boards[kind];
    const Icon = board.icon;

    async function save(input: CommunityInput) {
        setNotice('');
        const success = await mutate(input);
        if (success) {
            const notices = {
                create: '글을 저장했습니다.', join: '참여를 기록했습니다.', leave: '참여를 취소했습니다.',
                close: '글을 마감했습니다.', reopen: '글을 다시 열었습니다.', delete: '글을 삭제했습니다.',
                reply: '댓글을 남겼습니다.', deleteReply: '댓글을 삭제했습니다.',
            };
            setNotice(notices[input.op]);
        }
        return success;
    }

    function switchPage(cursors: string[]) {
        setNotice('');
        void turn(cursors).then(ok => {
            if (ok) document.getElementById('community-list')?.focus();
        });
    }

    return <section className="space-y-4" aria-labelledby="community-list">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 tabIndex={-1} id="community-list" className="scroll-mt-20 text-lg font-semibold tracking-tight outline-none">최근 글</h2>
            <div className="flex gap-2">
                <Button type="button" variant="outline" size="icon" aria-label="목록 새로고침" disabled={pending}
                    onClick={() => { setNotice(''); void refresh(); }}>
                    <RefreshCw aria-hidden="true" className={pending ? 'motion-safe:animate-spin' : ''} />
                </Button>
                {page?.entries.canCreate && <Button type="button" variant="brand" disabled={pending}
                    onClick={() => { clearError(); setNotice(''); setCompose(true); }}>
                    <Plus aria-hidden="true" />{board.create}
                </Button>}
            </div>
        </div>
        {!!notice && !error && <p role="status" className="text-sm font-medium text-brand">{notice}</p>}
        {error && !compose && <p role="alert" className="text-sm leading-relaxed text-destructive">
            {error} {signIn && <Link className="font-semibold underline" href={`/login?callbackUrl=${encodeURIComponent(board.href)}`}>다시 로그인</Link>}
        </p>}
        {!page && !error && <p role="status" className="py-8 text-center text-sm text-muted-foreground">글을 불러오고 있어요…</p>}
        {page && !page.entries.items.length && <div className={cn('rounded-3xl p-6 sm:p-8', TONE_BLOCK[board.tone])}>
            <Icon className="size-7 text-brand" aria-hidden="true" />
            <p className="mt-5 text-lg font-semibold tracking-tight">{page.cursors.length ? '이 페이지의 마지막 글을 지웠어요' : board.empty}</p>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-muted-foreground [word-break:keep-all]">
                {page.cursors.length ? '이전 페이지에서 다른 글을 확인하세요.' : page.entries.canCreate ? board.hint : '일정 관리 권한이 있는 팀원이 글을 올리면 여기에서 신청할 수 있어요.'}
            </p>
        </div>}
        {page && <div className="divide-y divide-border/80" aria-busy={pending}>
            {page.entries.items.map(item => <CommunityPost key={item.id} item={item} pending={pending} onSave={save} checkedAt={page.checkedAt} />)}
        </div>}
        {page && (page.cursors.length > 0 || page.entries.nextCursor) && (
            <nav className="flex items-center justify-between gap-2 border-t border-border py-4" aria-label="글 목록 페이지">
                <Button type="button" variant="outline" disabled={pending || !page.cursors.length}
                    onClick={() => switchPage(page.cursors.slice(0, -1))}><ChevronLeft aria-hidden="true" />이전</Button>
                <span className="text-sm tabular-nums">{page.cursors.length + 1}쪽</span>
                <Button type="button" variant="outline" disabled={pending || !page.entries.nextCursor}
                    onClick={() => { if (page.entries.nextCursor) switchPage([...page.cursors, page.entries.nextCursor]); }}>다음<ChevronRight aria-hidden="true" /></Button>
            </nav>
        )}
        {compose && <CommunityComposer kind={kind} teamName={teamName} error={error} submitting={pending}
            onClose={() => { setCompose(false); if (error) clearError(); }} onSave={save} />}
    </section>;
}
