'use client';

import { useId, useState, type FormEvent } from 'react';
import { CalendarDays, Check, ChevronDown, Heart, LockKeyhole, MapPin, MessageCircle, ShieldCheck, Trash2, UsersRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { Modal } from '@/components/ui/Modal';
import { cn } from '@/lib/utils';
import { planningDate } from '@/types/planning';
import { COMMUNITY_LIMITS as limit, type CommunityItem, type CommunityInput } from '@/types/community';
import { audiences, boards, isActivity } from './communityCopy';

type Props = {
    item: CommunityItem;
    pending: boolean;
    checkedAt: number;
    onSave: (action: CommunityInput) => Promise<boolean>;
};

const stamp = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'numeric', day: 'numeric' });
const small = 'text-xs leading-relaxed text-muted-foreground';
const paragraphs = 'whitespace-pre-wrap text-[15px] leading-7 [overflow-wrap:anywhere]';

export default function CommunityPost({ item, pending, checkedAt, onSave }: Props) {
    const heading = useId();
    const [deleting, setDeleting] = useState<CommunityInput | null>(null);
    const [reply, setReply] = useState('');
    const { id, kind, visibility, participants, closed, joined } = item;
    const board = boards[kind];
    const activity = isActivity(kind);
    const full = item.capacity !== null && participants.length >= item.capacity;
    const started = item.startsAt && Date.parse(item.startsAt) <= checkedAt;
    const Audience = visibility === 'private' ? LockKeyhole : visibility === 'leaders' ? ShieldCheck : UsersRound;
    const ReactIcon = joined ? Check : activity ? UsersRound : Heart;
    const deletePost = deleting?.op === 'delete';

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!pending && reply.trim() && await onSave({ op: 'reply', id, kind, body: reply.trim() })) setReply('');
    }

    return <article aria-labelledby={heading} className="min-w-0 space-y-3 py-6 first:pt-2 [overflow-wrap:anywhere]">
        <header className="space-y-2">
            <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1', small)}>
                <span className="font-semibold text-foreground">{item.author}{item.mine && ' · 나'}</span>
                <time dateTime={item.createdAt}>{stamp.format(new Date(item.createdAt))}</time>
                <span className="inline-flex items-center gap-1"><Audience aria-hidden="true" size={13} />{audiences[visibility]}</span>
                {(closed || full) && <span className="rounded-full bg-muted px-2 py-1 font-medium text-foreground">
                    {started ? '시작됨' : closed ? '마감' : '정원 마감'}
                </span>}
            </div>
            <h3 id={heading} className="text-lg font-semibold leading-snug tracking-tight">{item.title}</h3>
        </header>
        {(item.startsAt || item.location) && <div className="space-y-1.5 rounded-2xl bg-muted px-4 py-3 text-sm">
            {item.startsAt && <p className="flex items-start gap-2">
                <CalendarDays className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <time dateTime={item.startsAt}>{planningDate(item.startsAt)} · 한국 시간</time>
            </p>}
            {item.location && <p className="flex items-start gap-2">
                <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{item.location}
            </p>}
        </div>}
        <p className={paragraphs}>{item.body}</p>
        {visibility !== 'private' && <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {!closed && (joined || !full) && <Button type="button" variant={joined ? 'secondary' : 'outline'}
                disabled={pending} aria-pressed={joined}
                onClick={() => void onSave({ op: joined ? 'leave' : 'join', kind, id })}>
                <ReactIcon aria-hidden="true" />{joined ? board.joined : board.join}
            </Button>}
            <details className="group min-w-0 text-sm">
                <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 font-medium text-muted-foreground [&::-webkit-details-marker]:hidden">
                    {kind === 'care' ? '함께 기도' : kind === 'reflection' ? '공감' : '참여'} {participants.length}{item.capacity ? ` / ${item.capacity}` : ''}명
                    <ChevronDown size={14} className="group-open:rotate-180" aria-hidden="true" />
                </summary>
                <p className="pb-2 text-sm">{participants.join(' · ') || '아직 참여한 팀원이 없어요.'}</p>
            </details>
        </div>}
        {visibility !== 'private' && <details className="group/replies rounded-2xl bg-muted/60 px-4">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
                <MessageCircle aria-hidden="true" size={15} />댓글 {item.replies.length}개
                <ChevronDown aria-hidden="true" size={16} className="ml-auto group-open/replies:rotate-180" />
            </summary>
            <div className="space-y-3 pb-4">
                {item.replies.map(comment => (
                    <div key={comment.id} className="border-t border-border py-2">
                        <p className={cn('flex flex-wrap items-center gap-x-2', small)}>
                            <span className="font-semibold text-foreground">{comment.author}</span>
                            <time dateTime={comment.createdAt}>{stamp.format(new Date(comment.createdAt))}</time>
                            {comment.canDelete && <Button type="button" size="icon" variant="ghost" disabled={pending}
                                className="ml-auto text-destructive" aria-label={`${comment.author}님의 댓글 삭제`}
                                onClick={() => setDeleting({ op: 'deleteReply', id, kind, replyId: comment.id })}>
                                <Trash2 aria-hidden="true" />
                            </Button>}
                        </p>
                        <p className={cn(paragraphs, 'text-sm')}>{comment.body}</p>
                    </div>
                ))}
                {!closed && item.replies.length < limit.replies ? (
                    <form method="post" className="space-y-2" onSubmit={submit}>
                        <label className="grid gap-1.5 text-xs font-medium text-muted-foreground">이 글을 읽을 수 있는 사람에게 댓글 남기기
                            <Textarea value={reply} onChange={event => setReply(event.target.value)} disabled={pending} rows={2}
                                autoComplete="off" required maxLength={limit.reply} className="min-h-16 font-normal" />
                        </label>
                        <div className="flex justify-end"><Button type="submit" disabled={pending || !reply.trim()}>댓글 등록</Button></div>
                    </form>
                ) : <p className={small}>{closed ? '마감된 글이에요.' : '댓글을 더 남길 수 없어요.'}</p>}
            </div>
        </details>}
        {item.canManage && <div className="flex flex-wrap items-center justify-end gap-1">
            {visibility !== 'private' && !started && <Button type="button" disabled={pending} variant="ghost" className="text-xs text-muted-foreground"
                onClick={() => void onSave({ op: closed ? 'reopen' : 'close', id, kind })}>{closed ? '다시 열기' : kind === 'care' ? '돌봄 마치기' : activity ? '모집 마감' : '나눔 마감'}</Button>}
            <Button type="button" variant="ghost" disabled={pending} onClick={() => setDeleting({ op: 'delete', id, kind })}
                className="text-xs text-destructive"><Trash2 aria-hidden="true" />글 삭제</Button>
        </div>}
        {deleting && <Modal open onOpenChange={open => { if (!pending && !open) setDeleting(null); }}
            title={deletePost ? '글을 삭제할까요?' : '댓글을 삭제할까요?'}
            description={deletePost ? '댓글과 참여 기록도 함께 삭제됩니다. 되돌릴 수 없어요.' : '삭제한 댓글은 되돌릴 수 없어요.'}>
            <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" disabled={pending} onClick={() => setDeleting(null)}>취소</Button>
                <Button type="button" variant="destructive" disabled={pending} onClick={async () => {
                    await onSave(deleting);
                    setDeleting(null);
                }}>삭제하기</Button>
            </div>
        </Modal>}
    </article>;
}
