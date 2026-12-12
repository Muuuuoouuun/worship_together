import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { isSameOriginRequest } from '../nativeAuth';
import { can, isAdmin } from '../permissions';
import { isPlaceholderMember } from '../../types/team';
import {
    COMMUNITY_KINDS, COMMUNITY_LIMITS as limits, COMMUNITY_VISIBILITIES,
    type CommunityInput, type CommunityItem, type CommunityKind, type CommunityResult,
} from '../../types/community';
import { writeTransaction } from './sqliteRetry';
import type { TeamRepository } from './teamRepository';

export class CommunityError extends Error {
    constructor(readonly status: number, message: string) { super(message); }
}

const kindSchema = z.enum(COMMUNITY_KINDS);
const text = (size: number) => z.string().trim().min(1).max(size).refine(value => !value.includes('\0'));
const itemRef = { kind: kindSchema, id: z.uuid() };
const inputSchema = z.discriminatedUnion('op', [
    z.strictObject({
        op: z.literal('create'), kind: kindSchema, title: text(limits.title), body: text(limits.body),
        visibility: z.enum(COMMUNITY_VISIBILITIES), location: text(limits.location).optional(),
        startsAt: z.iso.datetime({ offset: true }).optional(), capacity: z.number().int().min(1).max(limits.capacity).optional(),
    }),
    z.strictObject({ ...itemRef, op: z.enum(['join', 'leave', 'close', 'reopen', 'delete']) }),
    z.strictObject({ ...itemRef, op: z.literal('reply'), body: text(limits.reply) }),
    z.strictObject({ ...itemRef, op: z.literal('deleteReply'), replyId: z.uuid() }),
]);
const cursorSchema = z.tuple([z.iso.datetime(), z.uuid()]);
const invalid = () => new CommunityError(400, '입력한 내용을 확인해 주세요.');
const missing = () => new CommunityError(404, '글을 찾지 못했어요.');
const denied = () => new CommunityError(403, '이 작업을 할 권한이 없어요.');

// 전송 길이 헤더가 없는 요청도 읽는 도중에 제한합니다. JSON 파서의 오류에는 본문이 섞일 수 있습니다.
export async function readCommunityRequest(request: Request, serviceUrl = process.env.NEXTAUTH_URL): Promise<unknown> {
    const origin = request.headers.get('origin');
    const secFetchSite = request.headers.get('sec-fetch-site');
    const host = request.headers.get('host')?.toLowerCase();
    const site = new URL(serviceUrl || request.url);
    if ((host && host !== site.host) || !(origin === null
        ? secFetchSite === 'same-origin' && host === site.host
        : isSameOriginRequest({ origin, secFetchSite }, [site.origin]))) throw denied();
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
        throw new CommunityError(415, 'JSON 형식으로 보내 주세요.');
    }
    const tooBig = () => new CommunityError(413, '요청이 너무 커요. 내용을 줄여 주세요.');
    const maxBytes = 16 * 1024;
    if (Number(request.headers.get('content-length')) > maxBytes) throw tooBig();
    const reader = request.body?.getReader();
    if (!reader) throw invalid();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.length;
            if (size > maxBytes) {
                await reader.cancel().catch(() => {});
                throw tooBig();
            }
            chunks.push(value);
        }
        return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    } catch (error) {
        if (error instanceof CommunityError) throw error;
        throw invalid();
    } finally {
        reader.releaseLock();
    }
}

type Scope = { teamId: string; userId: string; kind: CommunityKind; leader: number; admin: boolean; canCreate: boolean };
type ItemRow = Pick<CommunityItem, 'id' | 'title' | 'body' | 'visibility' | 'author' | 'createdAt' | 'startsAt' | 'location' | 'capacity'>
    & { authorId: string; closed: number };

// 목록과 개별 변경에 같은 조건을 적용합니다. 권한이 없는 글은 페이지 개수에도 포함되지 않습니다.
const visibleItems = `
    SELECT i.id, i.title, i.body, i.visibility, i.author_id AS authorId, coalesce(m.name, '탈퇴한 팀원') AS author,
           i.created_at AS createdAt, i.starts_at AS startsAt, i.location, i.capacity, i.closed
    FROM community_items i LEFT JOIN online_members m ON m.team_id = i.team_id AND m.user_id = i.author_id
    WHERE i.team_id = @teamId AND i.kind = @kind
      AND (i.author_id = @userId OR i.visibility = 'team' OR (i.visibility = 'leaders' AND @leader = 1))`;
const activity = (kind: CommunityKind) => kind === 'service' || kind === 'group';
const started = (item: Pick<ItemRow, 'startsAt'>, now: number) => item.startsAt !== null && Date.parse(item.startsAt) <= now;
const initialized = new WeakSet<TeamRepository>();

export class CommunityRepository {
    private readonly db;
    constructor(private readonly teams: TeamRepository) {
        this.db = teams.database;
        if (initialized.has(teams)) return;
        writeTransaction(this.db, () => this.db.exec(`
            CREATE TABLE IF NOT EXISTS community_items (
                team_id TEXT NOT NULL REFERENCES online_teams(id) ON DELETE CASCADE, id TEXT NOT NULL,
                kind TEXT NOT NULL, visibility TEXT NOT NULL, author_id TEXT NOT NULL,
                title TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL,
                starts_at TEXT, location TEXT, capacity INTEGER, closed INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (team_id, id)
            );
            CREATE INDEX IF NOT EXISTS community_pages ON community_items(team_id, kind, created_at DESC, id DESC);
            CREATE TABLE IF NOT EXISTS community_participants (
                team_id TEXT NOT NULL, item_id TEXT NOT NULL, user_id TEXT NOT NULL,
                PRIMARY KEY (team_id, item_id, user_id),
                FOREIGN KEY (team_id, item_id) REFERENCES community_items(team_id, id) ON DELETE CASCADE,
                FOREIGN KEY (team_id, user_id) REFERENCES online_members(team_id, user_id) ON DELETE CASCADE
            );
            CREATE INDEX IF NOT EXISTS community_members ON community_participants(team_id, user_id);
            CREATE TABLE IF NOT EXISTS community_replies (
                team_id TEXT NOT NULL, item_id TEXT NOT NULL, id TEXT NOT NULL, author_id TEXT NOT NULL,
                body TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (team_id, item_id, id),
                FOREIGN KEY (team_id, item_id) REFERENCES community_items(team_id, id) ON DELETE CASCADE
            );
        `));
        initialized.add(teams);
    }

    private scope(teamId: string, userId: string, kind: CommunityKind): Scope {
        const member = this.teams.membership(teamId, userId);
        if (!member || isPlaceholderMember(userId)) throw denied();
        const admin = isAdmin(member);
        const canCreate = !activity(kind) || can(member, this.teams.policy(teamId), 'planningManage');
        return { teamId, userId, kind, leader: Number(admin || member.role === 'leader'), admin, canCreate };
    }

    list(teamId: string, userId: string, kind: unknown, cursor?: string | null): CommunityResult {
        const category = kindSchema.safeParse(kind);
        if (!category.success) throw invalid();
        const after = cursor == null ? null : cursorSchema.safeParse(cursor.split(','));
        if (after && !after.success) throw invalid();
        // 명단, 글, 댓글을 한 시점의 읽기 트랜잭션에서 조회합니다.
        return this.db.transaction(() => this.page(this.scope(teamId, userId, category.data), after?.data))();
    }

    private page(scope: Scope, after?: [string, string]): CommunityResult {
        const { teamId, userId, kind, admin, canCreate } = scope;
        const now = Date.now();
        const rows = this.db.prepare(`${visibleItems}
            AND (@date IS NULL OR (i.created_at, i.id) < (@date, @id))
            ORDER BY i.created_at DESC, i.id DESC LIMIT @size`)
            .all({ ...scope, date: after?.[0] ?? null, id: after?.[1] ?? null, size: limits.page + 1 }) as ItemRow[];
        const items: CommunityItem[] = rows.slice(0, limits.page).map(({ authorId, closed, ...row }) => ({
            ...row, kind, mine: authorId === userId, canManage: admin || authorId === userId,
            closed: Boolean(closed) || started(row, now), joined: false, participants: [], replies: [],
        }));
        const last = items[items.length - 1];
        const nextCursor = rows.length > limits.page ? `${last.createdAt},${last.id}` : null;
        if (!items.length) return { items, canCreate, nextCursor };

        const byId = new Map(items.map(item => [item.id, item]));
        const args = [teamId, ...byId.keys()];
        const ids = items.map(() => '?').join(',');
        const people = this.db.prepare(`
            SELECT p.item_id AS itemId, p.user_id AS userId, m.name FROM community_participants p
            JOIN online_members m ON m.team_id = p.team_id AND m.user_id = p.user_id
            WHERE p.team_id = ? AND p.item_id IN (${ids}) ORDER BY p.rowid`)
            .all(...args) as { itemId: string; userId: string; name: string }[];
        for (const person of people) {
            const item = byId.get(person.itemId)!;
            item.participants.push(person.name);
            if (person.userId === userId) item.joined = true;
        }
        const replies = this.db.prepare(`
            SELECT r.item_id AS itemId, r.id, r.author_id AS authorId, coalesce(m.name, '탈퇴한 팀원') AS author,
                   r.body, r.created_at AS createdAt FROM community_replies r
            LEFT JOIN online_members m ON m.team_id = r.team_id AND m.user_id = r.author_id
            WHERE r.team_id = ? AND r.item_id IN (${ids}) ORDER BY r.rowid`)
            .all(...args) as { itemId: string; id: string; authorId: string; author: string; body: string; createdAt: string }[];
        for (const { itemId, authorId, ...reply } of replies) {
            const item = byId.get(itemId)!;
            item.replies.push({ ...reply, canDelete: item.canManage || authorId === userId });
        }
        return { items, canCreate, nextCursor };
    }

    mutate(teamId: string, userId: string, value: unknown): CommunityResult {
        const parsed = inputSchema.safeParse(value);
        if (!parsed.success) throw invalid();
        const input = parsed.data;
        // BEGIN IMMEDIATE 안에서 권한과 잔여 인원을 확인합니다. 다른 연결에서 마지막 자리를 함께 차지할 수 없습니다.
        return writeTransaction(this.db, () => {
            const scope = this.scope(teamId, userId, input.kind);
            if (input.op === 'create') this.create(scope, input);
            else this.change(scope, input);
            return this.page(scope);
        });
    }

    private create(scope: Scope, input: Extract<CommunityInput, { op: 'create' }>) {
        if (!scope.canCreate) throw denied();
        const { kind, visibility, title, body, location, capacity } = input;
        const now = Date.now();
        const start = input.startsAt === undefined ? null : Date.parse(input.startsAt);
        if (activity(kind)) {
            if (visibility !== 'team') throw invalid();
            if ((kind === 'service' && start === null) || (start !== null && !(start > now))) {
                throw new CommunityError(400, '시작 일시는 지금 이후로 정해 주세요.');
            }
        } else if (start !== null || location !== undefined || capacity !== undefined) throw invalid();

        this.db.prepare(`INSERT INTO community_items
            (team_id, id, kind, visibility, author_id, title, body, created_at, starts_at, location, capacity)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(scope.teamId, randomUUID(), kind, visibility, scope.userId,
                title, body, new Date(now).toISOString(), start === null ? null : new Date(start).toISOString(), location ?? null, capacity ?? null);
    }

    private change(scope: Scope, input: Exclude<CommunityInput, { op: 'create' }>) {
        const { teamId, userId, admin } = scope;
        const { id, op } = input;
        const item = this.db.prepare(`${visibleItems} AND i.id = @id`).get({ ...scope, id }) as ItemRow | undefined;
        if (!item) throw missing();
        const manage = admin || item.authorId === userId;
        const now = Date.now();
        if (op === 'deleteReply') {
            const reply = this.db.prepare('SELECT author_id FROM community_replies WHERE team_id = ? AND item_id = ? AND id = ?')
                .get(teamId, id, input.replyId) as { author_id: string } | undefined;
            if (!reply) throw missing();
            if (!manage && reply.author_id !== userId) throw denied();
            this.db.prepare('DELETE FROM community_replies WHERE team_id = ? AND item_id = ? AND id = ?').run(teamId, id, input.replyId);
            return;
        }
        if (op === 'delete' || op === 'close' || op === 'reopen') {
            if (!manage) throw denied();
            if (op === 'reopen' && started(item, now)) throw new CommunityError(409, '이미 시작한 일정이에요.');
            if (op === 'delete') this.db.prepare('DELETE FROM community_items WHERE team_id = ? AND id = ?').run(teamId, id);
            else this.db.prepare('UPDATE community_items SET closed = ? WHERE team_id = ? AND id = ?').run(Number(op === 'close'), teamId, id);
            return;
        }
        if (item.closed || started(item, now)) throw new CommunityError(409, '이미 마감된 글이에요.');
        if (op === 'reply') {
            const count = this.db.prepare('SELECT count(*) FROM community_replies WHERE team_id = ? AND item_id = ?').pluck().get(teamId, id) as number;
            if (count >= limits.replies) throw new CommunityError(409, '댓글은 100개까지 남길 수 있어요.');
            this.db.prepare('INSERT INTO community_replies (team_id, item_id, id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?, ?)')
                .run(teamId, id, randomUUID(), userId, input.body, new Date(now).toISOString());
        } else if (op === 'leave') {
            this.db.prepare('DELETE FROM community_participants WHERE team_id = ? AND item_id = ? AND user_id = ?').run(teamId, id, userId);
        } else {
            const { total, joined } = this.db.prepare(`SELECT count(*) AS total, count(*) FILTER (WHERE user_id = ?) AS joined
                FROM community_participants WHERE team_id = ? AND item_id = ?`).get(userId, teamId, id) as { total: number; joined: number };
            if (joined) return;
            if (item.capacity !== null && total >= item.capacity) throw new CommunityError(409, '참여 인원이 가득 찼어요.');
            this.db.prepare('INSERT INTO community_participants (team_id, item_id, user_id) VALUES (?, ?, ?)').run(teamId, id, userId);
        }
    }
}
