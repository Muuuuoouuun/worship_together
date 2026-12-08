import assert from 'node:assert/strict';
import test from 'node:test';
import {
    ANONYMOUS_AUTHOR_ID,
    computeDeadlineSnapshot,
    defaultDeadlineForService,
    evaluateScheduledDeadlineNotices,
    isQuietHourKst,
} from '../lib/contiDeadline';
import { applyPlanningCommand, planningForViewer } from '../lib/planning';
import { emptyPlanningState, type PlanningState } from '../types/planning';
import type { TeamMember } from '../types/team';
import { TeamRepository } from '../lib/server/teamRepository';
import { TeamEvents } from '../lib/server/teamEvents';
import { TeamDocs } from '../lib/server/teamDocs';
import { contiSaveHook, runDeadlineSweep } from '../lib/server/notices';

const members: TeamMember[] = [
    { userId: 'u-admin', name: '김관리', role: 'member', permission: 'owner' },
    { userId: 'u-leader', name: '이인도', role: 'leader', permission: 'member' },
    { userId: 'u-keys', name: '박건반', role: 'keyboard', permission: 'member' },
    { userId: 'u-bass', name: '최베이스', role: 'bass', permission: 'member' },
    { userId: 'u-other', name: '정기타', role: 'guitar', permission: 'member' },
];

function stateWithSundayService(startsAt = '2026-10-18T11:00:00+09:00', endsAt = '2026-10-18T12:30:00+09:00'): PlanningState {
    let state = emptyPlanningState();
    state = applyPlanningCommand(state, members, 'u-admin', {
        type: 'event.save',
        input: { title: '주일 2부 예배', kind: 'worship', startsAt, endsAt, location: '본당', notes: '' },
    });
    const eventId = state.events[0].id;
    state = applyPlanningCommand(state, members, 'u-admin', { type: 'slot.save', eventId, role: 'leader', memberId: 'u-leader' });
    state = applyPlanningCommand(state, members, 'u-admin', { type: 'slot.save', eventId, role: 'keyboard', memberId: 'u-keys' });
    state = applyPlanningCommand(state, members, 'u-admin', { type: 'slot.save', eventId, role: 'bass', memberId: 'u-bass' });
    return state;
}

test('defaultDeadlineForService computes the nearest preceding Tuesday 23:59 KST', () => {
    // 주일 10/18 -> 10/13(화) 23:59 KST
    assert.equal(defaultDeadlineForService('2026-10-18T11:00:00+09:00'), '2026-10-13T23:59:00+09:00');
    // 수요예배 10/21 -> 10/20(화) 23:59 KST
    assert.equal(defaultDeadlineForService('2026-10-21T19:30:00+09:00'), '2026-10-20T23:59:00+09:00');
    // 화요예배 10/20 -> 1주 전 화요일 10/13 23:59 KST
    assert.equal(defaultDeadlineForService('2026-10-20T19:30:00+09:00'), '2026-10-13T23:59:00+09:00');
});

test('quiet hours defer overnight deadline alerts until 07:00 KST and fire each stage once', () => {
    assert.equal(isQuietHourKst(new Date('2026-10-14T00:05:00+09:00')), true);
    assert.equal(isQuietHourKst(new Date('2026-10-14T06:59:00+09:00')), true);
    assert.equal(isQuietHourKst(new Date('2026-10-14T07:00:00+09:00')), false);
    assert.equal(isQuietHourKst(new Date('2026-10-13T23:00:00+09:00')), true);

    const state = stateWithSundayService();
    const baseInput = { state, members, confirmedSetlistIds: new Set<string>(), linkableSetlists: [] };

    // 월 21:00 -> 인도자 마감 하루 전
    const mon = evaluateScheduledDeadlineNotices({ ...baseInput, now: new Date('2026-10-12T21:00:00+09:00') });
    assert.equal(mon.length, 1);
    assert.equal(mon[0].title, '콘티 마감 하루 전이에요');
    assert.deepEqual(mon[0].recipientIds, ['u-leader']);

    // 화 21:00 -> 인도자 마감 3시간 전
    const tue = evaluateScheduledDeadlineNotices({ ...baseInput, now: new Date('2026-10-13T21:00:00+09:00') });
    assert.equal(tue.length, 1);
    assert.equal(tue[0].title, '콘티 마감 3시간 전이에요');
    assert.deepEqual(tue[0].recipientIds, ['u-leader']);

    // 수 00:10 -> 야간 방해 금지로 발송 보류
    const night = evaluateScheduledDeadlineNotices({ ...baseInput, now: new Date('2026-10-14T00:10:00+09:00') });
    assert.equal(night.length, 0);

    // 수 07:00 -> 인도자(긴급) + 배정 팀원에게 마감 지남 발송
    const wedMorning = evaluateScheduledDeadlineNotices({ ...baseInput, now: new Date('2026-10-14T07:00:00+09:00') });
    assert.equal(wedMorning.length, 1);
    assert.equal(wedMorning[0].title, '콘티 마감이 지났어요');
    assert.equal(wedMorning[0].urgent, true);
    assert.deepEqual(wedMorning[0].recipientIds.sort(), ['u-bass', 'u-keys', 'u-leader']);

    // 수 12:00 -> overdue를 이미 보냈다면 관리자 12시간 에스컬레이션만 발송
    state.deadlineDispatchLog = { [wedMorning[0].dispatchKey]: '2026-10-14T07:00:00+09:00' };
    const wedNoon = evaluateScheduledDeadlineNotices({ ...baseInput, now: new Date('2026-10-14T12:00:00+09:00') });
    assert.equal(wedNoon.length, 1);
    assert.equal(wedNoon[0].title, '콘티가 마감 12시간째 미등록이에요');
    assert.deepEqual(wedNoon[0].recipientIds, ['u-admin']);
});

test('anonymous conti nudges enforce assignment, 3h cooldown, batching, masking, and ETA pause', () => {
    const futureStart = new Date(Date.now() + 5 * 86_400_000).toISOString();
    const futureEnd = new Date(Date.now() + 5 * 86_400_000 + 3_600_000).toISOString();
    let state = stateWithSundayService(futureStart, futureEnd);
    const eventId = state.events[0].id;

    // 배정되지 않은 팀원은 독촉 불가
    assert.throws(() => applyPlanningCommand(state, members, 'u-other', {
        type: 'conti.nudge',
        eventId,
        body: '콘티 언제쯤 올라올까요?',
    }), /배정된 팀원만/);

    // 배정된 팀원이 이름 숨김으로 요청
    state = applyPlanningCommand(state, members, 'u-keys', {
        type: 'conti.nudge',
        eventId,
        body: '콘티 언제쯤 올라올까요?',
        anonymous: true,
    });
    assert.equal(state.requests.length, 1);
    assert.equal(state.requests[0].anonymous, true);
    assert.equal(state.requests[0].authorId, 'u-keys'); // 서버 원본에는 저장됨

    // 인도자와 관리자 뷰에서는 작성자 ID가 마스킹되어야 함
    const leaderView = planningForViewer(state, members, 'u-leader');
    const adminView = planningForViewer(state, members, 'u-admin');
    const senderView = planningForViewer(state, members, 'u-keys');
    assert.equal(leaderView.requests[0].authorId, ANONYMOUS_AUTHOR_ID);
    assert.equal(adminView.requests[0].authorId, ANONYMOUS_AUTHOR_ID);
    assert.equal(senderView.requests[0].authorId, 'u-keys');
    assert.equal(senderView.requests[0].anonymous, true);

    // 같은 팀원의 3시간 내 재요청 차단
    assert.throws(() => applyPlanningCommand(state, members, 'u-keys', {
        type: 'conti.nudge',
        eventId,
        body: '미리 연습하고 싶어요',
    }), /3시간에 한 번만/);

    // 두 번째 팀원이 곧바로 요청하면 요청함에는 쌓이지만 인도자 알림은 3시간 묶음 규칙으로 추가 발송되지 않음
    const beforeNoticeCount = state.notifications.length;
    state = applyPlanningCommand(state, members, 'u-bass', {
        type: 'conti.nudge',
        eventId,
        body: '미리 연습하고 싶어요',
        anonymous: false,
    });
    assert.equal(state.requests.length, 2);
    assert.equal(state.notifications.length, beforeNoticeCount);

    // 일반 팀원은 예정 시간 설정 불가
    assert.throws(() => applyPlanningCommand(state, members, 'u-keys', {
        type: 'conti.setEta',
        eventId,
        until: new Date(Date.now() + 3_600_000).toISOString(),
        message: '오늘 밤 안에 올릴게요',
    }), /인도자 또는 팀 관리자만/);

    // 인도자가 예정 시간 답변 -> 기다리는 팀원 모두에게 공유되고 요청 잠시 멈춤
    const etaUntil = new Date(Date.now() + 4 * 3_600_000).toISOString();
    state = applyPlanningCommand(state, members, 'u-leader', {
        type: 'conti.setEta',
        eventId,
        until: etaUntil,
        message: '오늘 밤 안에 올릴게요',
    });
    assert.equal(state.events[0].contiEta?.message, '오늘 밤 안에 올릴게요');
    assert.ok(state.notifications[0].title.includes('예정 시간'));
    assert.ok(state.notifications[0].recipientIds.includes('u-keys'));
    assert.ok(state.notifications[0].recipientIds.includes('u-bass'));

    // 예정 시간 전에는 새 독촉 차단
    const otherStart = new Date(Date.now() + 5 * 86_400_000).toISOString();
    const snap = computeDeadlineSnapshot({
        event: { startsAt: otherStart, contiDeadlineAt: null, contiEta: state.events[0].contiEta },
        confirmed: false,
    });
    assert.equal(snap.etaActive, true);
    assert.throws(() => applyPlanningCommand(state, members, 'u-keys', {
        type: 'conti.nudge',
        eventId,
        body: '다시 확인',
    }), /예정 시간까지는/);
});

test('server contiSaveHook auto-resolves open nudges on confirmation and runDeadlineSweep deduplicates alerts', () => {
    const repo = new TeamRepository(':memory:');
    try {
        const events = new TeamEvents(repo.database);
        const docs = new TeamDocs(repo.database, repo, events);
        const pushed: string[] = [];
        docs.afterSave = contiSaveHook(repo, docs, events, () => (_recipients, notice) => { pushed.push(notice.title); });

        const admin = { id: 'u-admin', name: '김관리' };
        const leader = { id: 'u-leader', name: '이인도' };
        const keys = { id: 'u-keys', name: '박건반' };
        repo.ensureUser(admin);
        repo.ensureUser(leader);
        repo.ensureUser(keys);
        const team = repo.create('마감 테스트팀', admin);
        const invite = repo.createInvite(team.id, admin.id);
        repo.join(invite.token, leader);
        repo.join(invite.token, keys);
        repo.assignRole(team.id, admin.id, leader.id, 'leader');
        repo.assignRole(team.id, admin.id, keys.id, 'keyboard');

        // 2026-10-18 주일 예배 생성 및 배치
        let planning = repo.updatePlanning(team.id, admin.id, {
            type: 'event.save',
            input: {
                title: '주일 2부 예배',
                kind: 'worship',
                startsAt: '2026-10-18T11:00:00+09:00',
                endsAt: '2026-10-18T12:30:00+09:00',
                location: '본당',
                notes: '',
            },
        });
        const eventId = planning.events[0].id;
        repo.updatePlanning(team.id, admin.id, { type: 'slot.save', eventId, role: 'leader', memberId: leader.id });
        repo.updatePlanning(team.id, admin.id, { type: 'slot.save', eventId, role: 'keyboard', memberId: keys.id });

        // 일반 팀원은 팀 기본 마감 설정 불가
        assert.throws(() => repo.updatePlanning(team.id, keys.id, {
            type: 'deadline.settings',
            settings: { enabled: false, weekday: 2, time: '23:59', quietHoursEnabled: true, escalateToAdmin: true, allowAnonymous: true },
        }), /팀 관리자만/);

        // 1분 주기 스케줄러 수요일 07:00 KST 실행 -> 1회만 발송되고 2번째 실행은 0건
        const firstSweep = runDeadlineSweep(repo, docs, events, null, new Date('2026-10-14T07:00:00+09:00'));
        const secondSweep = runDeadlineSweep(repo, docs, events, null, new Date('2026-10-14T07:01:00+09:00'));
        assert.equal(firstSweep, 1);
        assert.equal(secondSweep, 0);

        // 팀원이 콘티 독촉을 보낸 뒤 인도자가 콘티를 확정하면 요청이 자동 완료됨
        repo.updatePlanning(team.id, keys.id, {
            type: 'conti.nudge',
            eventId,
            body: '미리 연습하고 싶어요',
            anonymous: true,
        });
        const libraryKey = `worship-together:library:v1:${encodeURIComponent(team.id)}`;
        const detailsKey = `worship:setlist-details:v1:${encodeURIComponent(team.id)}:set-1018`;
        const putLib = docs.put(
            team.id,
            leader,
            libraryKey,
            JSON.stringify({
                version: 1,
                songs: [{ id: 'song-1', title: '은혜', original_key: 'G', bpm: 72 }],
                setlists: [{ id: 'set-1018', title: '주일 2부 예배', worship_date: '2026-10-18T11:00:00+09:00', song_order: ['song-1'] }],
            }),
            0,
        );
        assert.equal(putLib.ok, true);
        const putDetails = docs.put(
            team.id,
            leader,
            detailsKey,
            JSON.stringify({ status: 'confirmed', overrides: {}, comments: [] }),
            0,
        );
        assert.equal(putDetails.ok, true);

        planning = repo.planning(team.id, keys.id);
        assert.equal(planning.requests.length, 1);
        assert.equal(planning.requests[0].status, 'resolved');
        assert.ok(pushed.includes('콘티가 확정됐어요'));
    } finally {
        repo.close();
    }
});
