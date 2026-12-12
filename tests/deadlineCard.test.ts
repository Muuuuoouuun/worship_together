import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import DeadlineCard from '../components/conti/DeadlineCard';
import { ContiProvider, type ContiData } from '../components/conti/context';
import { MOCK_MEMBERS, MOCK_NOW, MOCK_VIEWER_ID, SETLISTS, TODAY, buildMockPlanningState } from '../components/conti/mockData';
import { buildPlanningView, deadlineDocuments, EMPTY_PLANNING_VIEW, type BuildInput } from '../components/conti/planningBridge';
import { DEFAULT_DEADLINE_SETTINGS } from '../lib/contiDeadline';
import { DEFAULT_POLICY } from '../lib/permissions';
import { applyPlanningCommand, planningForViewer } from '../lib/planning';
import { emptyPlanningState, planningDay, type PlanningState, type TeamSchedule } from '../types/planning';
import type { TeamMember } from '../types/team';

const members: TeamMember[] = [
    { userId: 'admin', name: '관리자', permission: 'owner', role: 'member' },
    { userId: 'lead', name: '인도자', permission: 'member', role: 'leader' },
    { userId: 'keys', name: '건반', permission: 'member', role: 'keyboard' },
    { userId: 'bass', name: '베이스', permission: 'member', role: 'bass' },
];
const service: TeamSchedule = {
    id: 'service', title: '주일 예배', kind: 'worship', startsAt: '2026-11-01T02:00:00.000Z', endsAt: '2026-11-01T03:00:00.000Z',
    location: '', notes: '', cancelled: false,
    slots: [{ id: 'slot', role: 'leader', memberId: 'lead', attendance: 'confirmed', volunteers: [] }],
};
const initial = { ...emptyPlanningState(), events: [service] };
const now = new Date('2026-10-26T12:00:00+09:00');
const requested = applyPlanningCommand(initial, members, 'keys', {
    type: 'conti.nudge', deadlineKey: 'event:service', title: service.title, serviceAt: service.startsAt,
    setlistId: '', leaderId: 'lead', message: '이번 주 연습 자료 부탁해요', anonymous: true,
}, undefined, now);

function card(userId: string, state: PlanningState = initial, at = now, extra: Pick<BuildInput, 'setlists' | 'policy'> = {}) {
    const today = planningDay(at.toISOString());
    const built = buildPlanningView({ state: planningForViewer(state, members, userId, extra.policy), members, userId, today, now: at, ...extra });
    const value: ContiData = {
        today, editor: null, roster: [], setlists: extra.setlists ?? [], thisWeekId: null,
        planning: { ...EMPTY_PLANNING_VIEW, ...built, ready: true, actions: { dispatch: async () => true, markFeedSeen: () => {} } },
    };
    const deadline = built.deadlines[0] ?? null;
    const html = renderToStaticMarkup(createElement(ContiProvider, { value }, createElement(DeadlineCard, { deadline, openOrder: () => {} })));
    return { html, deadline };
}

test('별도 인도자가 있어도 관리자는 팀 설정과 예배별 마감을 수정하고 다른 팀원은 권한 범위만 표시', () => {
    const owner = card('admin', requested);
    assert.equal(owner.deadline.isLeader, false);
    assert.match(owner.html, /마감 설정/);
    assert.match(owner.html, /이 예배만 마감 바꾸기/);
    assert.match(owner.html, /이번 주 연습 자료 부탁해요/);
    assert.doesNotMatch(owner.html, /건반/);
    const leader = card('lead', requested, now, { policy: { ...DEFAULT_POLICY, planningManage: 'admins' } });
    assert.match(leader.html, /이 예배만 마감 바꾸기/);
    assert.doesNotMatch(leader.html, /마감 설정|께 콘티 요청|건반/);
    assert.doesNotMatch(card('bass', requested).html, /마감 설정|이 예배만 마감 바꾸기|예정 시간 알려주기|이번 주 연습 자료 부탁해요/);
    const manager = card('bass', requested, now, { policy: { ...DEFAULT_POLICY, planningManage: 'everyone' } });
    assert.match(manager.html, /이 예배만 마감 바꾸기/);
    assert.doesNotMatch(manager.html, /마감 설정|이번 주 연습 자료 부탁해요/);
});

test('명단 역할과 다른 콘티 담당은 예정 시간만 답하고 마감 수정이나 편집 권한을 얻지 않음', () => {
    const setlists: ContiData['setlists'] = [{ id: 'list', service: service.title, date: '2026-11-01', time: '11:00', owner: '건반', theme: '', status: 'writing', items: [] }];
    const { html, deadline } = card('keys', initial, now, { setlists });
    assert.equal(deadline.isLeader, true);
    assert.match(html, /예정 시간 알려주기/);
    assert.doesNotMatch(html, /마감 설정|이 예배만 마감 바꾸기|콘티 작성|께 콘티 요청/);
    const reply = () => applyPlanningCommand(initial, members, 'keys', {
        type: 'conti.eta', deadlineKey: deadline.key, title: deadline.title, ...deadline.etaOptions[0],
    }, undefined, now, () => deadlineDocuments(setlists));
    assert.equal(reply().deadline?.etas?.[0].by, 'keys');
    setlists[0].owner = '베이스';
    assert.throws(reply, /인도자 또는 관리자/);
    setlists[0].status = 'confirmed';
    assert.throws(reply, /이미 확정/);
});

test('시안 일정에 표시된 예정 시간을 같은 시계와 콘티 자료로 저장 가능', () => {
    const state = buildMockPlanningState();
    const view = buildPlanningView({ state, members: MOCK_MEMBERS, userId: MOCK_VIEWER_ID, today: TODAY, now: MOCK_NOW, setlists: SETLISTS });
    const target = view.deadlines.find((item) => item.setlistId && item.etaOptions.length);
    assert.ok(target);
    const next = applyPlanningCommand(state, MOCK_MEMBERS, MOCK_VIEWER_ID, {
        type: 'conti.eta', deadlineKey: target.key, title: target.title, ...target.etaOptions[0],
    }, undefined, MOCK_NOW, () => deadlineDocuments(SETLISTS));
    assert.equal(next.deadline?.etas?.[0].at, MOCK_NOW.toISOString());
});

test('서울 자정과 예배 시작 경계에서 예정 시간과 마감 입력 한도를 다시 계산', () => {
    const optionsAt = (time: string) => card('lead', initial, new Date(time)).deadline.etaOptions.map((option) => option.until);
    assert.deepEqual(optionsAt('2026-10-31T14:58:00Z'), ['2026-10-31T23:59:00+09:00', '2026-10-31T17:58:00.000Z']);
    assert.deepEqual(optionsAt('2026-10-31T14:59:00Z'), ['2026-10-31T17:59:00.000Z']);
    assert.deepEqual(optionsAt('2026-11-01T07:59:00+09:00'), ['2026-11-01T01:59:00.000Z']);
    const close = card('lead', initial, new Date('2026-11-01T08:00:00+09:00'));
    assert.equal(close.deadline.overrideMax, '2026-11-01T10:59');
    assert.doesNotMatch(close.html, /예정 시간 알려주기/);
    assert.equal(card('lead', initial, new Date(service.startsAt)).html, '');
});

test('재요청은 취소 여부와 무관하게 제한 시간이 지나고 예정 시간이 끝나면 표시', () => {
    const before = new Date('2026-10-26T14:59:00+09:00');
    const after = new Date('2026-10-26T15:00:00+09:00');
    assert.match(card('keys', requested, before).html, /요청 취소/);
    assert.doesNotMatch(card('keys', requested, before).html, /께 콘티 다시 요청/);
    assert.match(card('keys', requested, after).html, /께 콘티 다시 요청/);
    const cancelled = applyPlanningCommand(requested, members, 'keys', { type: 'request.delete', requestId: requested.requests[0].id }, undefined, before);
    assert.match(card('keys', cancelled, before).html, /15:00부터 다시 요청할 수 있어요/);
    assert.match(card('keys', cancelled, after).html, /께 콘티 요청/);
    const eta = applyPlanningCommand(requested, members, 'lead', {
        type: 'conti.eta', title: service.title, deadlineKey: 'event:service', label: '오후에 올릴게요', until: '2026-10-26T16:00:00+09:00',
    }, undefined, before);
    assert.doesNotMatch(card('keys', eta, after).html, /께 콘티 다시 요청/);
    assert.match(card('keys', eta, new Date('2026-10-26T16:00:00+09:00')).html, /께 콘티 다시 요청/);
});

test('알림을 끈 팀은 관리자에게만 설정 버튼을 표시', () => {
    const disabled = { ...initial, deadline: { settings: { ...DEFAULT_DEADLINE_SETTINGS, enabled: false } } };
    assert.equal(card('lead', disabled).html, '');
    const { html } = card('admin', disabled);
    assert.match(html, /마감 설정/);
    assert.doesNotMatch(html, /이 예배만 마감 바꾸기|예정 시간 알려주기/);
});
