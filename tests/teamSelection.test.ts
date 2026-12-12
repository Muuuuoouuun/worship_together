import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTeamLinkSync, linkedTeamId, selectedTeam } from '../lib/teamSelection';
import type { TeamActionResult } from '../types/team';

const teams = ['A', 'B', 'C'];
const success: TeamActionResult = { ok: true, value: undefined };

test('B 링크 → A 수동 전환 → 같은 B 링크는 매번 전환하되, 같은 링크 재렌더는 중복 요청하지 않는다', async () => {
    const calls: string[] = [];
    const sync = createTeamLinkSync(async id => { calls.push(id); return success; });
    const link = linkedTeamId(new URLSearchParams('team=B&tab=schedule'));
    await Promise.all([sync(link, 'A', teams), sync(link, 'A', teams)]);
    await sync(link, 'B', teams);
    await sync(link, 'A', teams); // 수동 전환 시 주소보다 쿠키가 먼저 갱신된 경우
    await sync(undefined, 'A', teams);
    assert.deepEqual(calls, ['B']);
    await sync(link, 'A', teams);
    assert.deepEqual(calls, ['B', 'B']);
});

test('팀 변경 거절과 통신 오류 모두 같은 링크를 다시 선택할 수 있다', async () => {
    let attempts = 0;
    const sync = createTeamLinkSync(async () => {
        attempts += 1;
        if (attempts === 1) return { ok: false, error: '저장 실패' };
        if (attempts === 2) throw new Error('offline');
        return success;
    });
    assert.equal((await sync('B', 'A', teams))?.ok, false);
    assert.equal((await sync('B', 'A', teams))?.ok, false);
    assert.equal((await sync('B', 'A', teams))?.ok, true);
    assert.equal(attempts, 3);
});

test('이전 링크의 늦은 실패는 새 팀의 선택 상태를 지우지 않는다', async () => {
    let rejectFirst!: (error: Error) => void;
    const first = new Promise<TeamActionResult>((_, reject) => { rejectFirst = reject; });
    const calls: string[] = [];
    const sync = createTeamLinkSync(async id => { calls.push(id); return id === 'B' ? first : success; });
    const old = sync('B', 'A', teams);
    assert.equal((await sync('C', 'A', teams))?.ok, true);
    rejectFirst(new Error('offline'));
    assert.equal(await old, undefined);
    await sync('C', 'A', teams);
    assert.deepEqual(calls, ['B', 'C']);
});

test('현재 팀, 비소속 팀, 중복된 team 값은 자동 전환하지 않는다', async () => {
    const calls: string[] = [];
    const sync = createTeamLinkSync(async id => { calls.push(id); return success; });
    for (const query of ['team=A', 'team=D', 'team=B&team=C', 'team=', '']) {
        await sync(linkedTeamId(new URLSearchParams(query)), 'A', teams);
    }
    assert.deepEqual(calls, []);
    assert.equal(selectedTeam([], 'A', 'B'), null);
});
