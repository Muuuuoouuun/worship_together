'use client';

import { useState, type FormEvent } from 'react';
import { Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Modal } from '@/components/ui/Modal';
import { COMMUNITY_LIMITS as limit, type CommunityInput, type CommunityKind, type CommunityVisibility } from '@/types/community';
import { worshipDateFromInput } from '@/lib/worshipDate';
import { audiences, boards, isActivity } from './communityCopy';

type Props = {
    kind: CommunityKind;
    teamName: string;
    submitting: boolean;
    error: string;
    onClose: () => void;
    onSave: (input: CommunityInput) => Promise<boolean>;
};

const label = 'grid min-w-0 gap-1.5 text-sm font-semibold';
const input = 'font-normal';

export default function CommunityComposer({ kind, teamName, submitting, error, onClose, onSave }: Props) {
    const board = boards[kind];
    const activity = isActivity(kind);
    const [visibility, setVisibility] = useState<CommunityVisibility>(kind === 'care' ? 'private' : 'team');
    const [validation, setValidation] = useState('');
    const [length, setLength] = useState(0);

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (submitting) return;
        const data = new FormData(event.currentTarget);
        const value = (name: string) => String(data.get(name) ?? '').trim();
        const title = value('title');
        const body = value('body');
        if (!title || !body) return setValidation('제목과 내용을 모두 입력해 주세요.');
        const post: Extract<CommunityInput, { op: 'create' }> = { op: 'create', kind, title, body, visibility };
        if (activity) {
            if (value('start')) {
                const date = worshipDateFromInput(value('start'));
                if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) return setValidation('지금보다 늦은 시작 시각을 입력해 주세요.');
                post.startsAt = date.toISOString();
            }
            if (value('place')) post.location = value('place');
            if (value('capacity')) post.capacity = Number(value('capacity'));
        }
        setValidation('');
        if (await onSave(post)) onClose();
    }

    return <Modal open onOpenChange={open => { if (!open && !submitting) onClose(); }} title={board.create}
        description={<span className="[overflow-wrap:anywhere]">{teamName}</span>}>
        <form className="grid min-w-0 gap-4" method="post" onSubmit={submit} autoComplete="off">
            {!activity && <div>
                <label className={label}>공개 범위
                    <Select value={visibility} className={input} onChange={event => setVisibility(event.target.value as CommunityVisibility)}>
                        {(['private', 'leaders', 'team'] as const).map(key => <option key={key} value={key}>{audiences[key]}</option>)}
                    </Select>
                </label>
                <p className="mt-2 flex gap-2 text-xs leading-relaxed text-muted-foreground" role="status">
                    <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    {visibility === 'private' ? '앱에서는 본인만 읽을 수 있어요. 이 팀의 서버에 저장됩니다.'
                        : visibility === 'leaders' ? '작성자와 현재 팀 관리자 · 인도자만 글과 댓글을 볼 수 있어요.'
                        : '이 팀에 새로 참여하는 사람도 글과 댓글을 볼 수 있어요.'}
                </p>
            </div>}
            <label className={label}>{kind === 'group' ? '모임 이름' : kind === 'service' ? '봉사 이름' : '제목'}
                <Input name="title" className={input} required maxLength={limit.title} />
            </label>
            {activity && <>
                <label className={label}>{kind === 'service' ? '봉사 시작 일시' : '첫 모임 일시 (선택)'} · 한국 시간
                    <Input name="start" type="datetime-local" required={kind === 'service'} className={input} />
                </label>
                <div className="grid min-w-0 gap-4 sm:grid-cols-[1fr_8rem]">
                    <label className={label}>장소 (선택)<Input name="place" className={input} maxLength={limit.location} /></label>
                    <label className={label}>정원 (선택)<Input name="capacity" className={input} inputMode="numeric" type="number" min={1} max={limit.capacity} step={1} placeholder="제한 없음" /></label>
                </div>
            </>}
            <label className={label}>{activity ? '안내' : '내용'}
                <Textarea name="body" className={input} required rows={4} maxLength={limit.body} placeholder={board.hint} onChange={event => setLength(event.target.value.length)} />
                <span className="text-right text-xs font-normal tabular-nums text-muted-foreground">{length} / {limit.body}</span>
            </label>
            {activity && <p className="text-xs leading-relaxed text-muted-foreground">팀 전체에 게시되며 지원한 팀원의 이름도 함께 보여요.</p>}
            {(validation || error) && <p role="alert" className="text-sm text-destructive">{validation || error}</p>}
            <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="outline" disabled={submitting} onClick={onClose}>취소</Button>
                <Button type="submit" variant="brand" disabled={submitting}>
                    {submitting ? '저장 중…' : visibility === 'private' ? '나만 보도록 저장' : visibility === 'leaders' ? '관리자·인도자와 공유' : '팀에 게시하기'}
                </Button>
            </div>
        </form>
    </Modal>;
}
