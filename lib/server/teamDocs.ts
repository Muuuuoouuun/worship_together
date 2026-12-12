import type Database from 'better-sqlite3';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { can } from '../permissions';
import { sanitizeSetlistDetails } from '../setlistDetailsStorage';
import type { TeamIdentity } from '../../types/team';
import type { TeamRepository } from './teamRepository';
import type { TeamEvents } from './teamEvents';
import { writeTransaction } from './sqliteRetry';

/*
 * 팀 공유 자료. 온라인 팀의 콘티 · 곡 보관함 · 송폼 · 곡 링크는 서버가 원본이고, 각 기기의 브라우저 저장소는 사본입니다.
 * 화면은 지금처럼 브라우저 저장소를 읽고 쓰며, 동기화(lib/teamDocSync)가 바뀐 문서를 여기로 올리고 받아 옵니다.
 * 문서 키는 브라우저 저장소 키를 그대로 쓰되, 이 팀의 키인지 · 어떤 종류인지 서버가 다시 확인합니다.
 */

export type TeamDocKind = 'library' | 'setlist-details' | 'song-form' | 'song-links' | 'sheet';

export interface TeamDoc {
    key: string;
    kind: TeamDocKind;
    json: string;
    version: number;
    updatedAt: string;
    updatedByName: string;
}

/** denied: 권한이 없어 저장하지 않음 (conflict 가 있으면 그 서버 사본으로 되돌리면 됩니다) */
export type PutResult = { ok: true; version: number } | { ok: false; conflict: TeamDoc | null; error?: string; denied?: boolean };

const MAX_DOC_BYTES = 1_000_000;
const MAX_TEAM_BYTES = 30_000_000;
/** 팀 공유본 악보는 페이지 이미지가 들어 있어 따로 셉니다 */
const MAX_SHEET_BYTES = 25_000_000;
const MAX_TEAM_SHEET_BYTES = 500_000_000;

export function classifyDocKey(teamId: string, key: string): TeamDocKind | null {
    if (typeof key !== 'string' || key.length > 400) return null;
    const team = encodeURIComponent(teamId);
    if (key === `worship-together:library:v1:${team}`) return 'library';
    if (key === `worship-together:song-links:v1:${team}`) return 'song-links';
    if (key.startsWith(`worship:setlist-details:v1:${team}:`) && key.length > `worship:setlist-details:v1:${team}:`.length) return 'setlist-details';
    if (key.startsWith(`worship-together:song-form:v1:${team}:`) && key.length > `worship-together:song-form:v1:${team}:`.length) return 'song-form';
    if (key.startsWith(`worship-together:sheet:v1:${team}:`) && key.length > `worship-together:sheet:v1:${team}:`.length) return 'sheet';
    return null;
}

const addedComment = z.strictObject({
    id: z.string().min(1).max(80),
    songId: z.string().min(1).max(200),
    author: z.string().min(1).max(40),
    text: z.string().max(300).refine(value => value.trim().length > 0),
    createdAt: z.iso.datetime({ offset: true }),
});

function metadata(doc: Record<string, unknown>) {
    const fields = { ...doc };
    delete fields.comments;
    delete fields.updatedAt;
    return fields;
}

/** 코멘트만 추가할 때는 기존 콘티를 그대로 두고 새 코멘트만 붙입니다. */
function appendComments(before: string | null, after: string, teamId: string, key: string, author: string): string | null {
    try {
        const setlistId = decodeURIComponent(key.slice(`worship:setlist-details:v1:${encodeURIComponent(teamId)}:`.length));
        const prev = before ? JSON.parse(before) : { teamId, setlistId, overrides: {} };
        const next = JSON.parse(after);
        if (!prev || !next || !Array.isArray(next.comments) || next.comments.length > 300) return null;
        const previous = prev.comments ?? [];
        if (!Array.isArray(previous) || next.comments.length <= previous.length) return null;
        if (next.updatedAt !== undefined && (typeof next.updatedAt !== 'string' || !Number.isFinite(Date.parse(next.updatedAt)))) return null;
        // 읽을 때 빈 메모 등이 null 로 채워집니다. 서버 원본을 읽은 결과만 비교 대상으로
        // 허용합니다. 제출본을 정리하면 잘못된 BPM이나 새 필드가 사라져 편집을 놓칠 수 있습니다.
        const submitted = metadata(next);
        if (!isDeepStrictEqual(metadata(prev), submitted)) {
            const view = sanitizeSetlistDetails(prev, teamId, setlistId);
            if (!view || !isDeepStrictEqual(metadata(JSON.parse(JSON.stringify(view))), submitted)) return null;
        }
        const remaining = new Map<string, unknown>();
        for (const comment of next.comments) {
            if (typeof comment?.id !== 'string' || remaining.has(comment.id)) return null;
            remaining.set(comment.id, comment);
        }
        for (const comment of previous) {
            if (!isDeepStrictEqual(remaining.get(comment.id), comment)) return null;
            remaining.delete(comment.id);
        }
        for (const item of remaining.values()) {
            const parsed = addedComment.safeParse(item);
            if (!parsed.success || parsed.data.author !== author) return null;
        }
        return JSON.stringify({ ...prev, comments: [...previous, ...remaining.values()], updatedAt: next.updatedAt ?? prev.updatedAt });
    } catch {
        return null;
    }
}

/** 저장한 뒤 부르는 곳 (콘티 확정 · 변경 알림). 실패해도 저장은 그대로입니다. */
export type DocSavedHook = (info: { teamId: string; user: TeamIdentity; key: string; kind: TeamDocKind; before: string | null; after: string }) => void;

export class TeamDocs {
    afterSave: DocSavedHook | null = null;

    constructor(private db: Database.Database, private teams: TeamRepository, private events: TeamEvents) {
        this.db.exec(`
            CREATE TABLE IF NOT EXISTS online_docs (
                team_id TEXT NOT NULL REFERENCES online_teams(id) ON DELETE CASCADE,
                doc_key TEXT NOT NULL,
                kind TEXT NOT NULL,
                json TEXT NOT NULL,
                version INTEGER NOT NULL,
                updated_at TEXT NOT NULL,
                updated_by TEXT NOT NULL,
                updated_by_name TEXT NOT NULL,
                PRIMARY KEY(team_id, doc_key)
            );
            CREATE INDEX IF NOT EXISTS online_docs_version ON online_docs(team_id, version);
        `);
    }

    private member(teamId: string, userId: string) {
        const member = this.teams.membership(teamId, userId);
        if (!member) throw new Error('이 팀에 접근할 수 없습니다.');
        return member;
    }

    /** 서버 안에서 읽는 문서 내용 (권한 검사 없음) */
    raw(teamId: string, key: string): string | null {
        return (this.db.prepare('SELECT json FROM online_docs WHERE team_id = ? AND doc_key = ?').get(teamId, key) as { json: string } | undefined)?.json ?? null;
    }

    /** since 이후에 바뀐 문서. cursor 는 다음에 넘길 값 */
    list(teamId: string, userId: string, since = 0): { docs: TeamDoc[]; cursor: number } {
        this.member(teamId, userId);
        const rows = this.db.prepare('SELECT doc_key AS key, kind, json, version, updated_at AS updatedAt, updated_by_name AS updatedByName FROM online_docs WHERE team_id = ? AND version > ? ORDER BY version').all(teamId, Math.max(0, Math.floor(since) || 0)) as TeamDoc[];
        const cursor = (this.db.prepare('SELECT coalesce(max(version), 0) AS v FROM online_docs WHERE team_id = ?').get(teamId) as { v: number }).v;
        return { docs: rows, cursor };
    }

    /**
     * baseVersion 은 이 기기가 마지막으로 받은 그 문서의 version (처음이면 0).
     * 그 사이 다른 사람이 저장했으면 저장하지 않고 서버 문서를 돌려줍니다 — 기기가 합친 뒤 다시 올립니다.
     */
    put(teamId: string, user: TeamIdentity, key: string, json: unknown, baseVersion: unknown): PutResult {
        this.member(teamId, user.id);
        const kind = classifyDocKey(teamId, key);
        if (!kind) return { ok: false, conflict: null, error: '이 팀의 자료가 아닙니다.' };
        if (typeof json !== 'string' || json.length > (kind === 'sheet' ? MAX_SHEET_BYTES : MAX_DOC_BYTES)) return { ok: false, conflict: null, error: kind === 'sheet' ? '악보가 너무 큽니다. 페이지 수를 줄여 주세요.' : '자료가 너무 큽니다.' };
        try { JSON.parse(json); } catch { return { ok: false, conflict: null, error: '자료 형식이 올바르지 않습니다.' }; }
        // 저장은 BEGIN IMMEDIATE 트랜잭션 하나로 하고, 소식 · 알림(afterSave)은 커밋한 뒤에 보냅니다 —
        // 되돌려진 저장의 소식이 다른 화면에 가지 않고, 잠금 충돌로 다시 시도해도 소식이 두 번 나가지 않습니다.
        const outcome = writeTransaction(this.db, (): { result: PutResult; saved?: { version: number; before: string | null; after: string; name: string } } => {
            const member = this.member(teamId, user.id);
            const current = this.db.prepare('SELECT doc_key AS key, kind, json, version, updated_at AS updatedAt, updated_by_name AS updatedByName FROM online_docs WHERE team_id = ? AND doc_key = ?').get(teamId, key) as TeamDoc | undefined;
            if ((current?.version ?? 0) !== (Number(baseVersion) || 0)) return { result: { ok: false, conflict: current ?? null } };
            if (current?.json === json) return { result: { ok: true, version: current.version } };
            const policy = this.teams.policy(teamId);
            const comment = kind === 'setlist-details' ? appendComments(current?.json ?? null, json, teamId, key, member.name) : null;
            if (comment === null && !can(member, policy, 'contiEdit')) return { result: { ok: false, conflict: current ?? null, error: '콘티를 편집할 권한이 없습니다. 코멘트는 남길 수 있어요.', denied: true } };
            const after = comment ?? json;
            if (comment && after.length > MAX_DOC_BYTES) return { result: { ok: false, conflict: null, error: '자료가 너무 큽니다.' } };
            const sheets = kind === 'sheet';
            const total = (this.db.prepare(`SELECT coalesce(sum(length(json)), 0) AS n FROM online_docs WHERE team_id = ? AND doc_key <> ? AND kind ${sheets ? '=' : '<>'} 'sheet'`).get(teamId, key) as { n: number }).n;
            if (total + after.length > (sheets ? MAX_TEAM_SHEET_BYTES : MAX_TEAM_BYTES)) return { result: { ok: false, conflict: null, error: '팀 저장 공간이 가득 찼습니다.' } };
            const version = (this.db.prepare('SELECT coalesce(max(version), 0) + 1 AS v FROM online_docs WHERE team_id = ?').get(teamId) as { v: number }).v;
            const now = new Date().toISOString();
            this.db.prepare(`INSERT INTO online_docs(team_id, doc_key, kind, json, version, updated_at, updated_by, updated_by_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(team_id, doc_key) DO UPDATE SET json = excluded.json, version = excluded.version, updated_at = excluded.updated_at, updated_by = excluded.updated_by, updated_by_name = excluded.updated_by_name`)
                .run(teamId, key, kind, after, version, now, user.id, member.name);
            return { result: { ok: true, version }, saved: { version, before: current?.json ?? null, after, name: member.name } };
        });
        if (outcome.saved) {
            const { version, before, after, name } = outcome.saved;
            // 저장은 이미 끝났으므로 소식을 못 보내도 저장 실패로 알리지 않습니다 (다른 기기는 다음 동기화 때 받아 갑니다).
            try { this.events.publish(teamId, 'docs.changed', { key, kind, version, by: user.id, byName: name }); } catch (error) { console.error('[docs] event', error); }
            try { this.afterSave?.({ teamId, user: { id: user.id, name }, key, kind, before, after }); } catch (error) { console.error('[docs] afterSave', error); }
        }
        return outcome.result;
    }
}
