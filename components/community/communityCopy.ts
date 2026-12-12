import { HeartHandshake, HandHeart, BadgeCheck, UsersRound, type LucideIcon } from 'lucide-react';
import type { CommunityKind, CommunityVisibility } from '@/types/community';
import type { Tone } from '@/components/ui/tones';

interface BoardCopy {
    title: string;
    tab: string;
    href: string;
    description: string;
    create: string;
    empty: string;
    hint: string;
    join: string;
    joined: string;
    icon: LucideIcon;
    tone: Tone;
}

export const boards: Record<CommunityKind, BoardCopy> = {
    reflection: {
        title: '팀 커뮤니티', tab: '나눔', href: '/community', icon: HeartHandshake, tone: 'mint',
        description: '예배 후 마음에 남은 한 장면을 팀원들과 나눠요.',
        create: '나눔 쓰기', empty: '첫 나눔을 남겨 보세요', hint: '어떤 순간이 감사했나요? 다음 예배에 함께 해 볼 것도 좋아요.',
        join: '공감해요', joined: '공감했어요',
    },
    care: {
        title: '케어', tab: '케어', href: '/care', icon: HandHeart, tone: 'peach',
        description: '기도제목이나 도움이 필요한 일을 원하는 사람에게만 전해요.',
        create: '기도·돌봄 글쓰기', empty: '아직 보이는 기도제목이 없어요', hint: '나만 보도록 기록하거나, 함께 기도할 사람을 정해 도움을 요청해 보세요.',
        join: '함께 기도할게요', joined: '기도로 함께해요',
    },
    service: {
        title: '섬김', tab: '섬김', href: '/serve', icon: BadgeCheck, tone: 'sky',
        description: '예배 안내, 행사 준비 등 함께할 봉사를 찾고 지원해요.',
        create: '봉사 모집', empty: '등록된 봉사 자리가 없어요', hint: '시간과 장소, 준비할 일과 필요한 인원을 알려 주세요.',
        join: '지원하기', joined: '지원 취소',
    },
    group: {
        title: '그룹', tab: '그룹', href: '/groups', icon: UsersRound, tone: 'lilac',
        description: '같은 팀 안에서 소그룹과 사역 모임을 열고 참여해요.',
        create: '모임 만들기', empty: '아직 모임이 없어요', hint: '어떤 모임인가요? 첫 만남과 평소 모이는 시간을 안내해 주세요.',
        join: '참여하기', joined: '참여 취소',
    },
};

export const audiences: Record<CommunityVisibility, string> = {
    private: '나만 보기', leaders: '나와 관리자·인도자', team: '팀 전체',
};

export const isActivity = (kind: CommunityKind) => kind === 'service' || kind === 'group';
