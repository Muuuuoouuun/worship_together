import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TeamRepository } from '../lib/server/teamRepository';
import { TeamEvents } from '../lib/server/teamEvents';
import { TeamDocs } from '../lib/server/teamDocs';
import { contiSaveHook, deliverNotices, sweepDeadlines } from '../lib/server/notices';
import { deadlineTargets } from '../lib/contiDeadline';
import { applyPlanningCommand } from '../lib/planning';

/*
 * 콘티 마감 예약 알림이 서버에서 실제로 받는 사람에게 가는지,
 * 확정하면 콘티 요청이 완료되고 요청한 사람도 확정 알림을 받는지.
 */

const leader = { id: 'deadline-leader', name: '박은혜' };
const keys = { id: 'deadline-keys', name: '정다윗' };
const vocal = { id: 'deadline-vocal', name: '이소망' };
const HOUR = 3600_000;

function seed() {
    const repo = new TeamRepository(':memory:');
    const team = repo.create('마감 테스트 팀', leader);
    const { code } = repo.createInvite(team.id, leader.id);
    repo.join(code, keys);
    repo.join(code, vocal);
    repo.assignRole(team.id, leader.id, leader.id, 'leader');
    repo.assignRole(team.id, leader.id, keys.id, 'keyboard');
    repo.assignRole(team.id, leader.id, vocal.id, 'vocal');
    const events = new TeamEvents(repo.database);
    const docs = new TeamDocs(repo.database, repo, events);
    docs.afterSave = contiSaveHook(repo, docs, events);
    const delivered: { type: string; audience: string[] | null; title?: string }[] = [];
    events.subscribe(team.id, (event) => delivered.push({ type: event.type, audience: event.audience, title: (event.payload as { title?: string }).title }));
    // 열흘 뒤 예배: 인도 박은혜, 건반 정다윗 (보컬은 배치 안 됨)
    const startsAt = new Date(Date.now() + 10 * 24 * HOUR);
    // 한국 시간 11시. 수요일 예배도 마감 다음 날 아침 발송 시각보다 늦게 시작하게 합니다.
    startsAt.setUTCHours(2, 0, 0, 0);
    const event = repo.updatePlanning(team.id, leader.id, { type: 'event.save', input: { title: '주일 2부 예배', kind: 'worship', startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + 2 * HOUR).toISOString(), location: '본당', notes: '' } }).events[0];
    repo.updatePlanning(team.id, leader.id, { type: 'slot.save', eventId: event.id, role: 'leader', memberId: leader.id });
    repo.updatePlanning(team.id, leader.id, { type: 'slot.save', eventId: event.id, role: 'keyboard', memberId: keys.id });
    const { state, members } = repo.planningSnapshot(team.id);
    const target = deadlineTargets({ events: state.events, setlists: [], detailsOf: () => null, members, state })[0];
    return { repo, docs, events, delivered, teamId: team.id, event, target };
}

test('마감이 지나면 아침에 인도자 · 배치된 팀원에게 한 번만 알리고, 밤에 미룬 알림은 아침에 보냄', () => {
    const { repo, docs, events, delivered, teamId, target } = seed();
    try {
        const deadline = Date.parse(target.deadlineAt);
        sweepDeadlines(repo, docs, events, undefined, deadline + 9 * HOUR);
        const notices = delivered.filter((item) => item.type === 'planning.notice');
        assert.deepEqual(notices.map((item) => [item.title, item.audience]), [
            ['콘티 마감이 지났어요', [leader.id]],
            ['아직 콘티가 올라오지 않았어요', [keys.id]],
        ]);
        sweepDeadlines(repo, docs, events, undefined, deadline + 9 * HOUR + 60_000);
        assert.equal(delivered.filter((item) => item.type === 'planning.notice').length, 2, '같은 알림은 다시 보내지 않음');

        // 밤에 미뤄 둔 알림(deliverAt)은 그 시각이 지나면 보냄
        const row = repo.database.prepare('SELECT state_json FROM online_planning WHERE team_id = ?').get(teamId) as { state_json: string };
        const state = JSON.parse(row.state_json);
        state.notifications.unshift({ id: 'deferred-1', title: '정다윗님이 콘티를 요청했어요', body: '주일 2부 예배', urgent: false, target: 'schedule', entityId: 'x', recipientIds: [leader.id], readBy: [], createdAt: new Date(deadline).toISOString(), deliverAt: new Date(deadline + 10 * HOUR).toISOString() });
        repo.database.prepare('UPDATE online_planning SET state_json = ? WHERE team_id = ?').run(JSON.stringify(state), teamId);
        sweepDeadlines(repo, docs, events, undefined, deadline + 9 * HOUR + 120_000);
        assert.equal(delivered.filter((item) => item.title === '정다윗님이 콘티를 요청했어요').length, 0);
        sweepDeadlines(repo, docs, events, undefined, deadline + 10 * HOUR);
        assert.deepEqual(delivered.filter((item) => item.title === '정다윗님이 콘티를 요청했어요').map((item) => item.audience), [[leader.id]]);
        assert.equal(repo.planning(teamId, leader.id).notifications.find((item) => item.id === 'deferred-1')?.deliverAt, undefined);
    } finally {
        repo.close();
    }
});

test('콘티를 확정하면 요청이 완료되고, 배치 안 된 요청자도 확정 알림을 받음 · 이후 마감 알림 없음', () => {
    const { repo, docs, events, delivered, teamId, event, target } = seed();
    try {
        const { state, members } = repo.planningSnapshot(teamId);
        const night = applyPlanningCommand(state, members, vocal.id, { type: 'conti.nudge', deadlineKey: target.key, title: '주일 2부 예배', serviceAt: event.startsAt, setlistId: '', leaderId: leader.id, message: '미리 연습하고 싶어요', anonymous: true }, undefined, new Date(target.deadlineAt));
        assert.ok(night.notifications[0].deliverAt);
        repo.database.prepare('UPDATE online_planning SET state_json = ? WHERE team_id = ?').run(JSON.stringify(night), teamId);
        assert.equal(repo.planning(teamId, leader.id).requests[0].status, 'open');
        const enc = encodeURIComponent(teamId);
        docs.put(teamId, leader, `worship-together:library:v1:${enc}`, JSON.stringify({ version: 1, songs: [{ id: 'a', title: '곡 A' }], setlists: [{ id: 'set-1', title: '주님 오실 때까지', worship_date: event.startsAt, song_order: ['a'] }] }), 0);
        docs.put(teamId, leader, `worship:setlist-details:v1:${enc}:set-1`, JSON.stringify({ status: 'confirmed', overrides: {} }), 0);
        const confirmed = delivered.find((item) => item.title === '콘티가 확정됐어요')!;
        assert.deepEqual([...confirmed.audience!].sort(), [keys.id, vocal.id].sort());
        assert.equal(repo.planning(teamId, vocal.id).requests[0].status, 'resolved');
        assert.equal(repo.planning(teamId, leader.id).notifications.some(item => item.deliverAt), false);
        assert.throws(() => repo.applyPlanning(teamId, vocal.id, { type: 'conti.nudge', deadlineKey: target.key, title: '주일 2부 예배', serviceAt: event.startsAt, setlistId: 'set-1', leaderId: leader.id, message: '재요청', anonymous: false }, docs), /이미 확정/);
        const before = delivered.length;
        sweepDeadlines(repo, docs, events, undefined, Date.parse(target.deadlineAt) + 9 * HOUR);
        assert.equal(delivered.length, before, '확정된 콘티에는 마감 알림 없음');
    } finally {
        repo.close();
    }
});

test('서버가 저장된 일정과 담당자를 확인하고, 사라진 예배나 예배 뒤 예정 시각은 거부', () => {
    const { repo, docs, teamId, event, target } = seed();
    try {
        const command = { type: 'conti.nudge', deadlineKey: target.key, title: '오래된 화면의 제목', serviceAt: event.startsAt, setlistId: '', leaderId: leader.id, message: '곡 제목을 알고 싶어요', anonymous: false };
        assert.throws(() => repo.applyPlanning(teamId, vocal.id, { ...command, leaderId: keys.id }, docs), /담당 인도자/);
        assert.throws(() => repo.applyPlanning(teamId, vocal.id, { ...command, deadlineKey: 'event:missing' }, docs), /예배 또는 콘티/);
        assert.throws(() => repo.applyPlanning(teamId, leader.id, { type: 'conti.eta', deadlineKey: target.key, title: event.title, until: event.endsAt, label: '예배 후' }, docs), /예배 시작 전/);
        const { created } = repo.applyPlanning(teamId, vocal.id, command, docs);
        assert.deepEqual(created[0].recipientIds, [leader.id]);
        assert.equal(created[0].body, `${event.title} · ${command.message}`);
        repo.updatePlanning(teamId, leader.id, { type: 'event.cancel', eventId: event.id });
        assert.throws(() => repo.applyPlanning(teamId, keys.id, command, docs), /예배 또는 콘티/);
    } finally { repo.close(); }
});

test('아침 전송 시 이미 읽었거나 팀을 나간 사람은 제외하고 중복 발송을 막음', () => {
    const { repo, docs, events, delivered, teamId, target } = seed();
    try {
        const deadline = Date.parse(target.deadlineAt);
        const { state } = repo.planningSnapshot(teamId);
        const deferred = { id: 'overnight', title: '아침 알림', body: '팀 공지', urgent: false, target: 'schedule' as const, entityId: 'x', recipientIds: [leader.id, keys.id, vocal.id], readBy: [leader.id], createdAt: target.deadlineAt, deliverAt: new Date(deadline + 8 * HOUR).toISOString() };
        state.notifications.unshift(deferred);
        repo.database.prepare('UPDATE online_planning SET state_json = ? WHERE team_id = ?').run(JSON.stringify(state), teamId);
        repo.leaveTeam(teamId, vocal.id);
        deliverNotices(events, teamId, [deferred], 'system');
        assert.equal(delivered.length, 0, '예약 알림은 확정된 예약 확인 단계에서만 전송');
        for (const offset of [8, 9]) sweepDeadlines(repo, docs, events, undefined, deadline + offset * HOUR);
        assert.deepEqual(delivered.filter(item => item.title === deferred.title).map(item => item.audience), [[keys.id]]);
        assert.deepEqual(repo.planning(teamId, leader.id).notifications.find(item => item.id === deferred.id)?.readBy, [leader.id]);
    } finally { repo.close(); }
});

test('화면 갱신 소식 전송이 실패해도 예약 알림과 푸시는 각각 한 번만 발송', t => {
    const { repo, docs, events, delivered, target } = seed();
    try {
        const logged = t.mock.method(console, 'error', () => {});
        const publish = events.publish.bind(events);
        t.mock.method(events, 'publish', (...args: Parameters<typeof events.publish>) => {
            if (args[1] === 'planning.changed') throw new Error('갱신 실패');
            return publish(...args);
        });
        const pushed: string[][] = [];
        for (const offset of [8, 9]) sweepDeadlines(repo, docs, events, () => ids => { pushed.push(ids); }, Date.parse(target.deadlineAt) + offset * HOUR);
        assert.equal(logged.mock.callCount(), 1);
        assert.deepEqual(pushed, [[leader.id], [keys.id]]);
        assert.deepEqual(delivered.map(item => item.audience), pushed);
    } finally { repo.close(); }
});

test('한 번에 300건 넘는 예약 알림도 다음 확인 때 다시 보내지 않음', () => {
    const { repo, teamId, target } = seed();
    try {
        const now = Date.parse(target.deadlineAt) + 8 * HOUR;
        const batch = Array.from({ length: 310 }, (_, index) => ({
            logId: `event:${index}|overdue|${target.deadlineAt}`, serviceAt: target.serviceAt,
            title: '콘티 마감', body: '', urgent: true, recipientIds: [leader.id], target: 'deadline' as const, entityId: `event:${index}`,
        }));
        const check = (time: number) => repo.sweepDeadlines(teamId, ({ state }) => {
            const sent = new Set(state.deadline?.log?.map(item => item.id));
            return batch.filter(item => !sent.has(item.logId));
        }, time);
        assert.equal(check(now).length, batch.length);
        assert.equal(check(now + 60_000).length, 0);
        assert.equal(repo.planning(teamId, leader.id).deadline?.log, undefined);
    } finally { repo.close(); }
});

test('확정한 사람 외에 참석자가 없어도 전체로 확대하지 않고 요청한 사람만 알림', () => {
    const { repo, docs, teamId, event, target, delivered } = seed();
    try {
        const slot = repo.planning(teamId, keys.id).events[0].slots.find(item => item.memberId === keys.id)!;
        repo.updatePlanning(teamId, keys.id, { type: 'attendance.set', eventId: event.id, slotId: slot.id, attendance: 'absent', reason: '출장' });
        repo.applyPlanning(teamId, vocal.id, { type: 'conti.nudge', deadlineKey: target.key, title: event.title, serviceAt: event.startsAt, setlistId: '', leaderId: leader.id, message: '미리 연습할게요', anonymous: true }, docs);
        const key = `worship:setlist-details:v1:${teamId}:set-1`;
        docs.put(teamId, leader, `worship-together:library:v1:${teamId}`, JSON.stringify({ version: 1, songs: [{ id: 'a', title: '곡 A' }], setlists: [{ id: 'set-1', title: '주일', worship_date: event.startsAt, song_order: ['a'] }] }), 0);
        const draft = docs.put(teamId, leader, key, JSON.stringify({ status: 'draft', overrides: {} }), 0);
        assert.ok(draft.ok);
        assert.equal(delivered.filter(item => item.type === 'planning.notice').length, 0);
        docs.put(teamId, leader, key, JSON.stringify({ status: 'confirmed', overrides: {} }), draft.version);
        assert.deepEqual(delivered.filter(item => item.type === 'planning.notice').map(item => item.audience), [[vocal.id]]);
        assert.equal(repo.planning(teamId, vocal.id).requests[0].status, 'resolved');
    } finally { repo.close(); }
});

test('일정 없는 최대 길이 콘티의 마감 요청도 저장되고 잘못된 날짜나 중복 항목은 다른 알림을 막지 않음', () => {
    const { repo, docs, teamId, event, events, delivered } = seed();
    try {
        const setlistId = 's'.repeat(200);
        const serviceAt = new Date(Date.parse(event.startsAt) + 14 * 24 * HOUR).toISOString();
        const setlist = { id: setlistId, title: '다음 예배', worship_date: serviceAt, song_order: [] };
        const library = { version: 1, songs: [], setlists: [null, { ...setlist, id: 'invalid', worship_date: 'invalid' }, setlist, setlist] };
        docs.put(teamId, leader, `worship-together:library:v1:${teamId}`, JSON.stringify(library), 0);
        const deadlineKey = `setlist:${setlistId}`;
        const command = { type: 'conti.nudge', deadlineKey, title: setlist.title, serviceAt, setlistId, leaderId: null, message: '제목이 궁금해요', anonymous: false };
        repo.applyPlanning(teamId, keys.id, command, docs);
        assert.equal(repo.planning(teamId, leader.id).requests[0].deadlineKey, deadlineKey);
        const deadline = new Date(Date.parse(serviceAt) - 24 * HOUR);
        repo.applyPlanning(teamId, leader.id, { type: 'deadline.override', deadlineKey, at: deadline.toISOString() }, docs);
        sweepDeadlines(repo, docs, events, undefined, deadline.getTime() + HOUR);
        assert.equal(delivered.filter(item => item.title === '콘티 마감이 지났어요').length, 1);
        assert.equal(repo.planning(teamId, leader.id).notifications[0].entityId, deadlineKey);
    } finally { repo.close(); }
});
