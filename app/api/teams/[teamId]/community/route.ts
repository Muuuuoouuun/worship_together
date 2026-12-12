import type { NextRequest } from 'next/server';
import { apiUser, json, unauthorized } from '@/lib/server/api';
import { CommunityError, CommunityRepository, readCommunityRequest } from '@/lib/server/community';
import { getTeamRepository } from '@/lib/server/teams';
import { matchesTeamActor } from '@/lib/teamDocProtocol';
import { isSqliteBusy, SqliteBusyError, SQLITE_BUSY_MESSAGE } from '@/lib/server/sqliteRetry';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ teamId: string }> };

// 기도와 돌봄 요청의 원문이 오류 메시지나 로그에 노출되지 않게 고정된 문구만 사용합니다.
function failure(error: unknown) {
    if (error instanceof CommunityError) return json({ error: error.message }, error.status);
    if (isSqliteBusy(error) || error instanceof SqliteBusyError) return json({ error: SQLITE_BUSY_MESSAGE }, 503);
    return json({ error: '처리하지 못했어요. 잠시 후 다시 시도해 주세요.' }, 500);
}

export async function GET(request: NextRequest, ctx: Context) {
    try {
        const user = await apiUser();
        if (!user) return unauthorized();
        if (!matchesTeamActor(request.headers, user.id, 'GET')) return json({ error: '로그인 계정이 바뀌었어요. 화면을 새로고침해 주세요.' }, 403);
        const { teamId } = await ctx.params;
        const query = request.nextUrl.searchParams;
        const community = new CommunityRepository(getTeamRepository());
        return json(community.list(teamId, user.id, query.get('kind'), query.get('cursor')));
    } catch (error) { return failure(error); }
}

export async function POST(request: NextRequest, ctx: Context) {
    try {
        const user = await apiUser();
        if (!user) return unauthorized();
        if (!matchesTeamActor(request.headers, user.id, 'POST')) return json({ error: '로그인 계정이 바뀌었어요. 화면을 새로고침해 주세요.' }, 403);
        const { teamId } = await ctx.params;
        const input = await readCommunityRequest(request);
        const community = new CommunityRepository(getTeamRepository());
        return json(community.mutate(teamId, user.id, input));
    } catch (error) { return failure(error); }
}
