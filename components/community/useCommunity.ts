'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CommunityInput, CommunityKind, CommunityResult } from '@/types/community';
import { TEAM_ACTOR_HEADER } from '@/lib/teamDocProtocol';

type Page = { entries: CommunityResult; cursors: string[]; checkedAt: number };
type Status = { error: string; pending: boolean; signIn: boolean };
const clean: Status = { error: '', pending: false, signIn: false };

/** Do not store the contents in team documents or the offline cache. Re-check access on return. */
export function useCommunity(teamId: string, kind: CommunityKind, actor: string) {
    const [page, setPage] = useState<Page | null>(null);
    const [status, setStatus] = useState<Status>(clean);
    const request = useRef<AbortController | null>(null);
    const cursorStack = useRef<string[]>([]);
    const endpoint = `/api/teams/${encodeURIComponent(teamId)}/community`;

    const load = useCallback(async (cursors: string[], input?: CommunityInput): Promise<boolean> => {
        if (request.current) return false;
        const controller = new AbortController();
        request.current = controller;
        const deadline = window.setTimeout(() => controller.abort(), 15000);
        const query = new URLSearchParams({ kind });
        if (cursors.length) query.set('cursor', cursors[cursors.length - 1]);
        const headers = { [TEAM_ACTOR_HEADER]: actor };
        const read = () => fetch(`${endpoint}?${query}`, { cache: 'no-store', headers, signal: controller.signal });
        setStatus({ ...clean, pending: true });
        let saved = false;
        try {
            let response = input ? await fetch(endpoint, {
                method: 'POST', cache: 'no-store', signal: controller.signal,
                headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(input),
            }) : await read();
            if (input && response.ok && cursors.length) {
                saved = true;
                response = await read();
            }
            if (!response.ok) {
                const result = await response.json().catch(() => null);
                if (request.current !== controller) return false;
                if (response.status === 401 || response.status === 403 || !input) setPage(null);
                setStatus({ pending: false, signIn: response.status === 401,
                    error: result?.error || '글을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.' });
                return saved;
            }
            const entries: CommunityResult = await response.json();
            if (request.current !== controller) return false;
            cursorStack.current = cursors;
            setPage({ entries, cursors, checkedAt: Date.now() });
            setStatus(clean);
            return true;
        } catch {
            if (request.current === controller) {
                setStatus({ ...clean, error: input ? '연결이 끊겼어요. 새로고침으로 저장 여부를 확인해 주세요.' : '서버에 연결할 수 없어요. 연결 후 다시 시도해 주세요.' });
                if (!input) setPage(null);
            }
            return saved;
        } finally {
            window.clearTimeout(deadline);
            if (request.current === controller) request.current = null;
        }
    }, [actor, endpoint, kind]);

    useEffect(() => {
        const refresh = () => {
            if (document.visibilityState === 'visible') void load(cursorStack.current);
        };
        // A deferred initial read also avoids duplicate requests in development Strict Mode.
        const initial = window.setTimeout(refresh, 0);
        window.addEventListener('online', refresh);
        document.addEventListener('visibilitychange', refresh);
        return () => {
            window.clearTimeout(initial);
            window.removeEventListener('online', refresh);
            document.removeEventListener('visibilitychange', refresh);
            request.current?.abort();
            request.current = null;
        };
    }, [load]);

    return {
        page, ...status,
        refresh: () => load(cursorStack.current),
        turn: (cursors: string[]) => load(cursors),
        mutate: (input: CommunityInput) => load(input.op === 'create' ? [] : cursorStack.current, input),
        clearError: () => setStatus(clean),
    };
}
