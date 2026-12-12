export const COMMUNITY_KINDS = ['reflection', 'care', 'service', 'group'] as const;
export const COMMUNITY_VISIBILITIES = ['private', 'leaders', 'team'] as const;
export const COMMUNITY_LIMITS = {
    title: 80, body: 2000, reply: 600, location: 120, capacity: 100, replies: 100, page: 30,
} as const;

export type CommunityKind = typeof COMMUNITY_KINDS[number];
export type CommunityVisibility = typeof COMMUNITY_VISIBILITIES[number];

export interface CommunityReply {
    id: string;
    author: string;
    body: string;
    createdAt: string;
    canDelete: boolean;
}

export interface CommunityItem {
    id: string;
    kind: CommunityKind;
    title: string;
    body: string;
    visibility: CommunityVisibility;
    author: string;
    mine: boolean;
    createdAt: string;
    startsAt: string | null;
    location: string | null;
    capacity: number | null;
    closed: boolean;
    canManage: boolean;
    joined: boolean;
    participants: string[];
    replies: CommunityReply[];
}

export interface CommunityResult {
    items: CommunityItem[];
    canCreate: boolean;
    nextCursor: string | null;
}

export type CommunityInput =
    | { op: 'create'; kind: CommunityKind; title: string; body: string; visibility: CommunityVisibility;
        startsAt?: string; location?: string; capacity?: number }
    | { op: 'join' | 'leave' | 'close' | 'reopen' | 'delete'; kind: CommunityKind; id: string }
    | { op: 'reply'; kind: CommunityKind; id: string; body: string }
    | { op: 'deleteReply'; kind: CommunityKind; id: string; replyId: string };
