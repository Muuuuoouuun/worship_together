import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { TeamRepository } from '../lib/server/teamRepository';
import { CommunityError, CommunityRepository, readCommunityRequest } from '../lib/server/community';
import { COMMUNITY_LIMITS as limits, type CommunityInput } from '../types/community';

const admin = { id: 'account-admin', name: '관리자' };
const leader = { id: 'account-leader', name: '인도자' };
const writer = { id: 'account-writer', name: '작성자' };
const reader = { id: 'account-reader', name: '팀원' };
const post = { op: 'create', kind: 'care', title: '함께해요', body: '테스트 본문', visibility: 'team' } as const;
const start = () => new Date(Date.now() + 3_600_000).toISOString();
const status = (code: number) => (error: unknown) => error instanceof CommunityError && error.status === code;

function fixture(t: TestContext, filename = ':memory:') {
    const teams = new TeamRepository(filename);
    t.after(() => teams.close());
    const board = new CommunityRepository(teams);
    const teamId = teams.create('테스트', admin).id;
    const { token } = teams.createInvite(teamId, admin.id);
    for (const person of [leader, writer, reader]) teams.join(token, person);
    teams.assignRole(teamId, admin.id, leader.id, 'leader');
    const save = (user: typeof admin, input: CommunityInput) => board.mutate(teamId, user.id, input);
    return { teams, board, teamId, save };
}

test('private requests are visible only to their author, including when an admin knows the item ID', t => {
    const { board, teamId, save } = fixture(t);
    const [item] = save(writer, { ...post, visibility: 'private' }).items;
    assert.equal(item.mine, true);
    assert.equal(item.canManage, true);
    for (const user of [admin, leader, reader]) {
        assert.deepEqual(board.list(teamId, user.id, 'care'), { items: [], canCreate: true, nextCursor: null });
        for (const op of ['join', 'leave', 'close', 'reopen', 'delete'] as const) {
            assert.throws(() => save(user, { op, kind: item.kind, id: item.id }), status(404));
        }
        assert.throws(() => save(user, { op: 'reply', kind: item.kind, id: item.id, body: '댓글' }), status(404));
    }
    assert.throws(() => save(writer, { op: 'join', kind: 'reflection', id: item.id }), status(404));
});

test('leaders visibility checks current roles independently of a broad planning policy', t => {
    const { board, teamId, teams, save } = fixture(t);
    teams.setPolicy(teamId, admin.id, { planningManage: 'everyone' });
    const [item] = save(writer, { ...post, visibility: 'leaders' }).items;
    const read = (who: typeof admin) => board.list(teamId, who.id, 'care').items;
    assert.equal(read(reader).length, 0);
    assert.equal(read(leader)[0].canManage, false);
    assert.equal(read(admin)[0].canManage, true);
    assert.equal(read(writer)[0].author, writer.name);
    teams.assignRole(teamId, admin.id, leader.id, 'vocal');
    assert.equal(read(leader).length, 0);
    assert.throws(() => save(leader, { op: 'join', kind: 'care', id: item.id }), status(404));
    teams.setMemberPermission(teamId, admin.id, reader.id, 'owner');
    assert.equal(read(reader)[0].canManage, true);
    teams.removeMember(teamId, admin.id, reader.id);
    assert.throws(() => read(reader), status(403));
    assert.throws(() => save(reader, { op: 'delete', kind: 'care', id: item.id }), status(403));
});

test('team scope is enforced for writes and reads, including users in both teams and unclaimed seats', t => {
    const { board, teamId, teams, save } = fixture(t);
    const [item] = save(admin, post).items;
    const second = teams.create('다른 팀', admin).id;
    assert.deepEqual(board.list(second, admin.id, 'care').items, []);
    assert.throws(() => board.mutate(second, admin.id, { op: 'delete', kind: 'care', id: item.id }), status(404));
    assert.throws(() => board.list(second, reader.id, 'care'), status(403));
    const seat = teams.addMemberDirect(teamId, admin.id, '초대 전', 'leader');
    assert.throws(() => board.list(teamId, seat.userId, 'care'), status(403));
    assert.throws(() => board.mutate(teamId, seat.userId, post), status(403));
    assert.equal(board.list(teamId, reader.id, 'care').items.length, 1);
});

test('reflection reactions are idempotent, use current team names and disappear on departure', t => {
    const { board, teamId, teams, save } = fixture(t);
    const [item] = save(writer, { ...post, kind: 'reflection' }).items;
    const action = { op: 'join', kind: item.kind, id: item.id } as const;
    assert.equal(save(reader, action).items[0].joined, true);
    assert.deepEqual(save(reader, action).items[0].participants, [reader.name]);
    assert.deepEqual(save(reader, { ...action, op: 'leave' }).items[0].participants, []);
    save(reader, action);
    teams.ensureUser(reader);
    teams.updateProfile(reader.id, '새 이름');
    const [entry] = board.list(teamId, writer.id, item.kind).items;
    assert.deepEqual(entry.participants, ['새 이름']);
    assert.equal(entry.joined, false);
    assert.doesNotMatch(JSON.stringify(entry), /account-|authorId|userId|teamId/);
    teams.leaveTeam(teamId, reader.id);
    assert.deepEqual(board.list(teamId, writer.id, item.kind).items[0].participants, []);
});

test('reply moderation is scoped to the post, the reply author, the post author and the admin', t => {
    const { board, teamId, save } = fixture(t);
    const [item] = save(writer, post).items;
    const key = { kind: item.kind, id: item.id };
    const [entry] = save(reader, { ...key, op: 'reply', body: '  함께할게요  ' }).items;
    const [reply] = entry.replies;
    assert.equal(reply.body, '함께할게요');
    assert.equal(reply.author, reader.name);
    assert.equal(reply.canDelete, true);
    const remove = { op: 'deleteReply', ...key, replyId: reply.id } as const;
    for (const user of [admin, writer, leader]) {
        const result = board.list(teamId, user.id, 'care').items[0];
        assert.equal(result.replies[0].canDelete, user !== leader);
        assert.doesNotMatch(JSON.stringify(result), /account-|authorId|userId|teamId/);
    }
    assert.throws(() => save(leader, remove), status(403));
    const second = save(writer, { ...post, title: '두 번째' }).items.find(row => row.id !== item.id)!;
    assert.throws(() => save(admin, { ...remove, id: second.id }), status(404));
    save(writer, remove);
    assert.throws(() => save(reader, remove), status(404));
    for (const user of [admin, reader]) {
        const before = save(reader, { ...key, op: 'reply', body: '댓글' }).items.find(row => row.id === item.id)!;
        const result = save(user, { ...remove, replyId: before.replies[0].id });
        assert.equal(result.items.find(row => row.id === item.id)!.replies.length, 0);
    }
});

test('the current planningManage policy controls service and group creation', t => {
    const { board, teamId, teams, save } = fixture(t);
    for (const kind of ['service', 'group'] as const) {
        const activity = { ...post, kind, startsAt: start(), location: '  현관 ', capacity: 4 };
        assert.equal(board.list(teamId, reader.id, kind).canCreate, false);
        assert.throws(() => save(reader, activity), status(403));
        assert.equal(save(leader, activity).items[0].location, '현관');
        teams.setPolicy(teamId, admin.id, { planningManage: 'admins' });
        assert.throws(() => save(leader, activity), status(403));
        assert.equal(save(admin, activity).canCreate, true);
        teams.setPolicy(teamId, admin.id, { planningManage: 'everyone' });
        assert.equal(save(reader, activity).canCreate, true);
        teams.setPolicy(teamId, admin.id, {});
    }
});

test('activities are team-wide, service has a future start, group can be ongoing', t => {
    const { board, teamId, save } = fixture(t);
    assert.throws(() => save(admin, { ...post, kind: 'service' }), status(400));
    for (const kind of ['service', 'group'] as const) {
        assert.throws(() => save(admin, { ...post, kind, startsAt: start(), visibility: 'private' }), status(400));
        for (const startsAt of ['yesterday', '2001-02-03T00:00:00Z', '2100-02-30T01:00:00Z']) {
            assert.throws(() => save(admin, { ...post, kind, startsAt }), status(400));
        }
    }
    const [group] = save(admin, { ...post, kind: 'group' }).items;
    assert.equal(group.startsAt, null);
    assert.equal(group.capacity, null);
    assert.equal(group.location, null);
    assert.equal(board.list(teamId, reader.id, 'group').items[0].canManage, false);
    assert.throws(() => save(reader, { op: 'close', id: group.id, kind: 'group' }), status(403));
});

test('closing or reaching the start prevents joining, leaving and posting a reply', t => {
    const { board, teamId, teams, save } = fixture(t);
    const [item] = save(leader, { ...post, kind: 'service', startsAt: start() }).items;
    const key = { id: item.id, kind: item.kind };
    const expectClosed = () => {
        assert.equal(board.list(teamId, reader.id, item.kind).items[0].closed, true);
        assert.throws(() => save(reader, { ...key, op: 'join' }), status(409));
        assert.throws(() => save(writer, { ...key, op: 'leave' }), status(409));
        assert.throws(() => save(reader, { ...key, op: 'reply', body: '댓글' }), status(409));
    };
    save(writer, { ...key, op: 'join' });
    save(leader, { ...key, op: 'close' });
    expectClosed();
    assert.equal(save(admin, { ...key, op: 'reopen' }).items[0].closed, false);
    teams.database.prepare('UPDATE community_items SET starts_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), item.id);
    expectClosed();
    assert.throws(() => save(admin, { ...key, op: 'reopen' }), status(409));
});

test('two simultaneous SQLite connections compete for the last spot without overbooking', async t => {
    const folder = mkdtempSync(join(tmpdir(), 'wt-community-'));
    const file = join(folder, 'test.sqlite');
    const { teamId, board, save, teams } = fixture(t, file);
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    const [item] = save(admin, { ...post, kind: 'group', capacity: 1 }).items;
    const action = { op: 'join', kind: item.kind, id: item.id } as const;
    const gate = new SharedArrayBuffer(4);
    const enter = (user: typeof writer) => new Promise<number>((resolve, reject) => {
        const worker = new Worker(`
            const { parentPort, workerData } = require('node:worker_threads');
            require('tsx/cjs');
            const { TeamRepository } = require('./lib/server/teamRepository.ts');
            const { CommunityRepository } = require('./lib/server/community.ts');
            const { teamId, userId, file, action, gate } = workerData;
            const teams = new TeamRepository(file);
            const board = new CommunityRepository(teams);
            const barrier = new Int32Array(gate);
            if (Atomics.add(barrier, 0, 1) === 0) Atomics.wait(barrier, 0, 1, 5000);
            else Atomics.notify(barrier, 0);
            let status = 200;
            try { board.mutate(teamId, userId, action); }
            catch (error) { status = error.status; }
            finally { teams.close(); }
            parentPort.postMessage(status);
        `, { eval: true, workerData: { file, teamId, action, gate, userId: user.id } });
        worker.once('message', resolve);
        worker.once('error', reject);
    });
    const results = await Promise.all([enter(writer), enter(reader)]);
    assert.deepEqual([...results].sort(), [200, 409]);
    const [winner, other] = results[0] === 200 ? [writer, reader] : [reader, writer];
    assert.deepEqual(save(winner, action).items[0].participants, [winner.name]);
    teams.removeMember(teamId, admin.id, winner.id);
    assert.equal(save(other, action).items[0].joined, true);
    assert.deepEqual(board.list(teamId, admin.id, 'group').items[0].participants, [other.name]);
});

test('pagination counts visible rows, handles matching timestamps and a removed cursor, and preserves older posts', t => {
    const { board, teamId, teams, save } = fixture(t);
    for (let i = 0; i < limits.page + 5; i++) save(writer, { ...post, title: '나눔 ' + i });
    teams.database.prepare('UPDATE community_items SET created_at = ?').run('2026-01-01T00:00:00.000Z');
    for (let i = 0; i < limits.page + 1; i++) save(writer, { ...post, title: '비공개', visibility: 'private' });
    const page = (cursor?: string | null) => board.list(teamId, reader.id, post.kind, cursor);
    const first = page();
    assert.equal(first.items.length, limits.page);
    assert.ok(first.nextCursor);
    save(writer, { op: 'delete', kind: post.kind, id: first.items[limits.page - 1].id });
    const second = page(first.nextCursor);
    assert.equal(second.items.length, 5);
    assert.equal(second.nextCursor, null);
    const all = [...first.items, ...second.items];
    assert.equal(new Set(all.map(item => item.id)).size, limits.page + 5);
    assert.ok(all.every(item => item.title.startsWith('나눔')));
    assert.throws(() => page('invalid'), status(400));
    assert.throws(() => board.list(teamId, writer.id, 'invalid'), status(400));
});

test('strict input validation rejects malformed, oversized or unrelated fields without echoing private text', t => {
    const { board, teamId, save } = fixture(t);
    const invalid = [
        {}, { ...post, title: '  ' }, { ...post, body: '  ' }, { ...post, authorId: admin.id }, { ...post, teamId },
        { ...post, startsAt: start() }, { ...post, location: '현관' }, { ...post, capacity: 4 }, { ...post, body: 'a\0b' },
        { ...post, title: '가'.repeat(limits.title + 1) }, { ...post, body: '가'.repeat(limits.body + 1) },
        { ...post, kind: 'group', location: '가'.repeat(limits.location + 1) }, { ...post, visibility: 'all' },
        ...[0, -1, 1.5, '1', limits.capacity + 1].map(capacity => ({ ...post, kind: 'group', capacity })),
    ];
    for (const input of invalid) {
        assert.throws(() => board.mutate(teamId, writer.id, input), error => status(400)(error) && !String(error).includes(post.body));
    }
    assert.deepEqual(board.list(teamId, writer.id, post.kind).items, []);
    const [entry] = save(writer, post).items;
    assert.throws(() => save(writer, { op: 'reply', id: entry.id, kind: post.kind, body: '가'.repeat(limits.reply + 1) }), status(400));
});

test('reply limits never discard previous messages and team deletion cascades through all three tables', t => {
    const { teams, teamId, save, board } = fixture(t);
    const [item] = save(writer, post).items;
    const reply = { op: 'reply', kind: post.kind, id: item.id } as const;
    for (let i = 0; i < limits.replies; i++) save(reader, { ...reply, body: String(i) });
    assert.throws(() => save(writer, { ...reply, body: '추가' }), status(409));
    const [result] = board.list(teamId, writer.id, post.kind).items;
    assert.equal(result.replies.length, limits.replies);
    assert.equal(result.replies[0].body, '0');
    save(reader, { op: 'join', kind: post.kind, id: item.id });
    teams.deleteTeam(teamId, admin.id);
    for (const table of ['community_items', 'community_participants', 'community_replies']) {
        assert.equal(teams.database.prepare(`SELECT count(*) FROM ${table}`).pluck().get(), 0);
    }
});

test('only matching origins or a same-origin browser request with matching host are accepted', async () => {
    const site = 'https://team.example';
    const request = (headers: Record<string, string>, body = JSON.stringify(post)) =>
        readCommunityRequest(new Request(site, { method: 'POST', body, headers: { 'content-type': 'application/json', ...headers } }), site);
    assert.deepEqual(await request({ origin: site }), post);
    assert.deepEqual(await request({ host: 'team.example', 'sec-fetch-site': 'same-origin' }), post);
    await assert.rejects(request({}), status(403));
    await assert.rejects(request({ host: 'team.example' }), status(403));
    await assert.rejects(request({ origin: 'null', 'sec-fetch-site': 'same-origin' }), status(403));
    await assert.rejects(request({ origin: 'https://other.example', host: 'team.example' }), status(403));
    await assert.rejects(request({ origin: site, 'sec-fetch-site': 'same-site' }), status(403));
    await assert.rejects(request({ host: 'other.example', 'sec-fetch-site': 'same-origin' }), status(403));
    await assert.rejects(request({ origin: site, 'content-type': 'text/plain' }), status(415));
    await assert.rejects(request({ origin: site, 'content-length': '99999' }), status(413));
    await assert.rejects(request({ origin: site }, '가'.repeat(6000)), status(413));
    await assert.rejects(request({ origin: site }, '{invalid'), status(400));
});
