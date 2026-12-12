import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPlanningStore } from '../lib/planningStore';
import { demoMembers, planningStorageKey, readLocalActor, subscribeLocalActor, writeLocalActor } from '../lib/planningDemo';
import { emptyPlanningState, type PlanningNotification } from '../types/planning';

type Actions = Parameters<typeof createPlanningStore>[1];
const source = { kind: 'online', teamId: 'team', userId: 'user' } as const;
const readAll = { type: 'notification.readAll' } as const;
const documents = () => ({ setlists: [], detailsOf: () => null });
function context(...ids: string[]) {
    const notifications = ids.map((id): PlanningNotification => ({
        id, title: id, body: '', entityId: id, urgent: true, target: 'schedule',
        readBy: [], recipientIds: [source.userId], createdAt: '2026-12-12T18:00:00+09:00',
    }));
    return { ok: true as const, value: { state: { ...emptyPlanningState(), notifications }, members: demoMembers } };
}

async function mount(store: ReturnType<typeof createPlanningStore>) {
    const first = Promise.withResolvers<void>();
    const stop = store.subscribe(first.resolve);
    await first.promise;
    return stop;
}

test('저장 전 시작한 조회와 중복 저장이 이후 상태를 덮지 않는다', async () => {
    const poll = Promise.withResolvers<ReturnType<typeof context>>();
    const save = Promise.withResolvers<Awaited<ReturnType<Actions['save']>>>();
    let reads = 0, writes = 0, notices = 0;
    const store = createPlanningStore(source, {
        load: async () => ++reads === 1 ? context('initial') : poll.promise,
        save: async () => { writes++; return save.promise; },
        notify: () => { notices++; },
    });
    const stop = await mount(store);
    const stale = store.refresh();
    const pending = store.dispatch(readAll, documents);
    assert.equal(store.getSnapshot().busy, true);
    assert.equal(await store.dispatch(readAll, documents), false);
    await store.refresh();
    assert.equal(reads, 2);
    assert.equal(writes, 1);
    save.resolve({ ok: true, value: emptyPlanningState() });
    assert.equal(await pending, true);
    poll.resolve(context('old'));
    await stale;
    assert.equal(notices, 1);
    assert.equal(store.getSnapshot().busy, false);
    assert.deepEqual(store.getSnapshot().state.notifications, []);
    stop();
});

test('구독이 끝나면 늦은 응답은 폐기되고 새 계정은 별도의 빈 상태로 시작한다', async () => {
    const save = Promise.withResolvers<Awaited<ReturnType<Actions['save']>>>();
    const actions: Actions = { load: async () => context('private'), save: () => save.promise, notify: () => {} };
    const old = createPlanningStore(source, actions);
    const stop = await mount(old);
    const pending = old.dispatch(readAll, documents);
    stop();
    const next = createPlanningStore({ ...source, userId: 'next' }, { ...actions, load: async () => context() });
    assert.equal(next.getSnapshot().ready, false);
    const stopNext = await mount(next);
    save.resolve({ ok: true, value: context('saved').value.state });
    assert.equal(await pending, false);
    assert.equal(await old.dispatch(readAll, documents), false);
    assert.equal(old.getSnapshot().state.notifications[0].id, 'private');
    assert.deepEqual(next.getSnapshot().state.notifications, []);
    stopNext();
});

test('실패한 첫 조회는 저장을 막고, 정상 재조회 뒤 새로 도착한 긴급 알림만 표시한다', async () => {
    let result: Awaited<ReturnType<Actions['load']>> = { ok: false, error: '권한 확인 필요' };
    const store = createPlanningStore(source, {
        load: async () => result,
        save: async () => { throw new Error('저장 불가'); },
        notify: () => {},
    });
    const stop = await mount(store);
    assert.equal(store.getSnapshot().loaded, false);
    assert.equal(await store.dispatch(readAll, documents), false);
    assert.equal(store.getSnapshot().error, '권한 확인 필요');
    result = context('initial');
    await store.refresh();
    const initial = store.getSnapshot();
    assert.equal(initial.loaded, true);
    assert.equal(initial.error, '');
    assert.equal(initial.latestUrgent, undefined);
    await store.refresh();
    assert.equal(store.getSnapshot(), initial);
    result = context('initial', 'arrived');
    await store.refresh();
    assert.equal(store.getSnapshot().latestUrgent?.id, 'arrived');
    stop();
});

test('체험 팀원 구독은 해제할 수 있고 로컬 조회·저장도 본인의 알림만 다룬다', async t => {
    const data = new Map<string, string>();
    const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) };
    for (const [name, value] of Object.entries({ window: new EventTarget(), localStorage: storage })) {
        const before = Object.getOwnPropertyDescriptor(globalThis, name);
        Object.defineProperty(globalThis, name, { value, configurable: true });
        t.after(() => {
            if (before) Object.defineProperty(globalThis, name, before);
            else Reflect.deleteProperty(globalThis, name);
        });
    }
    const teamId = 'local';
    const [leader, member] = demoMembers;
    let actor = '';
    const stopActor = subscribeLocalActor(() => { actor = readLocalActor(teamId); });
    writeLocalActor(teamId, member.userId);
    assert.equal(actor, member.userId);
    stopActor();
    writeLocalActor(teamId, leader.userId);
    assert.equal(actor, member.userId);

    const state = context('own', 'private').value.state;
    state.notifications[0].recipientIds = [member.userId];
    state.notifications[1].recipientIds = [leader.userId];
    const key = planningStorageKey(teamId);
    data.set(key, JSON.stringify(state));
    const store = createPlanningStore({ kind: 'local', teamId, userId: member.userId, members: demoMembers }, {
        load: async () => assert.fail('온라인 조회 금지'), save: async () => assert.fail('온라인 저장 금지'), notify: () => {},
    });
    const stop = await mount(store);
    assert.deepEqual(store.getSnapshot().state.notifications.map(item => item.id), ['own']);
    assert.equal(await store.dispatch(readAll, documents), true);
    assert.deepEqual(JSON.parse(data.get(key)!).notifications.map((item: PlanningNotification) => item.readBy), [[member.userId], []]);
    stop();
});
