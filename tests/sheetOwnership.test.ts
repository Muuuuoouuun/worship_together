import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { DEMO_TEAM_ID } from '../lib/constants';
import { listPublishedSheetSongIds, prepareSheetSave, readSheet, saveSheet, sheetKey, type SheetDocument } from '../lib/sheetAnnotations';
import { readSongStageNote, saveSongStageNote, STAGE_NOTE_CHANGED_EVENT, subscribeSongStageNotes } from '../lib/stageNotesStorage';
import { getSyncStatus, registerOnlineTeams, sheetDocKey } from '../lib/teamDocSync';

const team = '49ab1747-b872-4eff-9d20-83fb72f436f8';
const song = '곡:1%';
const alice = 'user:1';
const bob = 'user:2';

function sheet(title: string, image = 'data:image/jpeg;base64,/9j/4AAQSkZJRg=='): SheetDocument {
    return {
        version: 1, title, updatedAt: new Date().toISOString(),
        pages: [{ image, width: 1000, height: 1400, marks: [] }],
    };
}

/** 실제 저장 함수를 거치되 기기나 서버에 연결하지 않는다. 요청이 끝난 다음 턴에 트랜잭션을 완료한다. */
function storage(t: TestContext) {
    const values = new Map<string, string>();
    const tabs = Object.assign(new EventTarget(), { localStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
    } });
    const sheets = new Map<string, unknown>();
    const images = new Map<string, unknown>();
    const request = (result: unknown) => {
        const req = { result, onsuccess: () => {} };
        queueMicrotask(() => req.onsuccess());
        return req;
    };
    const db = {
        close() {},
        transaction() {
            const transaction = {
                oncomplete() {},
                objectStore(name: string) {
                    const store = name === 'sheets' ? sheets : images;
                    return {
                        get: (key: string) => request(store.get(key)),
                        put: (value: unknown, key: string) => store.set(key, value),
                        getAllKeys: () => request([...store.keys()]),
                    };
                },
            };
            setImmediate(() => transaction.oncomplete());
            return transaction;
        },
    };
    const globals = { window: tabs, indexedDB: { open: () => request(db) } };
    for (const [key, value] of Object.entries(globals)) {
        const original = Object.getOwnPropertyDescriptor(globalThis, key);
        Object.defineProperty(globalThis, key, { value, configurable: true });
        t.after(() => {
            if (original) Object.defineProperty(globalThis, key, original);
            else Reflect.deleteProperty(globalThis, key);
        });
    }
    t.after(() => { registerOnlineTeams([], null); });
    return { values, tabs, sheets };
}

test('체험과 기기 팀에서는 기존 악보와 메모 키를 그대로 쓴다', async (t) => {
    const { values, sheets } = storage(t);
    for (const id of [DEMO_TEAM_ID, 'preview-team', 'a'.repeat(32)]) {
        sheets.set(`${id}:${song}:draft`, sheet('내 악보'));
        values.set(`wt_stage_note:${id}:${song}`, '처음 메모');
        assert.equal((await readSheet(sheetKey(id, song)))?.title, '내 악보');
        assert.equal(sheetKey(id, song, true), `${id}:${song}:published`);
        assert.equal(readSongStageNote(id, song), '처음 메모');
        assert.equal(saveSongStageNote(id, song, '바꾼 메모'), true);
        assert.equal(values.get(`wt_stage_note:${id}:${song}`), '바꾼 메모');
    }
});

test('온라인 계정 전환 도중의 조회·지연 저장과 공유본 캐시를 분리하고 소유자 없는 자료는 보존한다', async (t) => {
    const { sheets } = storage(t);
    const oldKey = `${team}:${song}:draft`;
    const old = sheet('이전 소유자 미확인');
    sheets.set(oldKey, old);
    assert.throws(() => sheetKey(team, song), /계정/);
    assert.equal(await readSheet(oldKey), null);
    registerOnlineTeams([team], alice);
    const mine = sheetKey(team, song, false, alice);
    const shared = sheetKey(team, song, true, alice);
    assert.notEqual(mine, oldKey);
    assert.equal(await readSheet(mine), null);
    await assert.rejects(saveSheet(oldKey, sheet('덮어쓰기')), /계정/);
    await saveSheet(mine, sheet('필기 1'));
    await saveSheet(shared, sheet('팀 공유본'), { fromSync: true });
    assert.equal(getSyncStatus(team).pending, 0);
    assert.deepEqual(await listPublishedSheetSongIds(team, alice), [song]);
    const finishEditing = prepareSheetSave(mine);
    const inFlight = readSheet(mine);
    registerOnlineTeams([team], bob);
    assert.equal(await inFlight, null);
    const other = sheetKey(team, song, false, bob);
    const otherShared = sheetKey(team, song, true, bob);
    assert.equal(await readSheet(other), null);
    assert.equal(await readSheet(shared), null);
    assert.deepEqual(await listPublishedSheetSongIds(team, alice), []);
    await finishEditing(sheet('전환 직전 마지막 필기'));
    await assert.rejects(saveSheet(mine, sheet('잘못된 필기')), /계정/);
    await assert.rejects(saveSheet(shared, sheet('잘못된 공유')), /계정/);
    await saveSheet(other, sheet('필기 2'));
    await saveSheet(otherShared, sheet('팀 공유본'), { fromSync: true });
    assert.equal((await readSheet(other))?.title, '필기 2');
    assert.equal((await readSheet(otherShared))?.title, '팀 공유본');
    assert.equal(getSyncStatus(team).pending, 0);
    registerOnlineTeams([team], alice);
    assert.equal((await readSheet(mine))?.title, '전환 직전 마지막 필기');
    assert.equal((await readSheet(shared))?.title, '팀 공유본');
    assert.equal(await readSheet(other), null);
    assert.equal(sheets.get(oldKey), old);
    await saveSheet(shared, sheet('직접 공유'));
    assert.equal(getSyncStatus(team).pending, 1);
    registerOnlineTeams([], null);
    assert.equal(await readSheet(mine), null);
    assert.equal(sheetDocKey(team, song), `worship-together:sheet:v1:${team}:${encodeURIComponent(song)}`);
});

test('공유를 누른 뒤 저장 도중에 계정이 바뀌어도 원래 계정의 공유 전송 대기열만 갱신한다', async (t) => {
    storage(t);
    registerOnlineTeams([team], alice);
    const key = sheetKey(team, song, true, alice);
    const publishing = saveSheet(key, sheet('전환 전 게시', 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB'));
    registerOnlineTeams([team], bob);
    await publishing;
    assert.equal(getSyncStatus(team).pending, 0);
    assert.equal(await readSheet(key), null);
    assert.deepEqual(await listPublishedSheetSongIds(team, bob), []);
    registerOnlineTeams([team], alice);
    assert.equal(getSyncStatus(team).pending, 1);
    assert.equal((await readSheet(key))?.title, '전환 전 게시');
});

test('무대 메모는 현재 계정만 읽고 고치며 다른 계정·곡·팀·기존 메모와 섞이지 않는다', (t) => {
    const { values, tabs } = storage(t);
    const oldKey = `wt_stage_note:${team}:${song}`;
    values.set(oldKey, '기존 메모');
    assert.equal(readSongStageNote(team, song), '');
    assert.equal(saveSongStageNote(team, song, '잘못된 저장'), false);
    const events: Event[] = [];
    tabs.addEventListener(STAGE_NOTE_CHANGED_EVENT, (event) => events.push(event));
    let updates = 0;
    const unsubscribe = subscribeSongStageNotes(() => updates++);
    registerOnlineTeams([team, 'other-team'], alice);
    assert.equal(readSongStageNote(team, song, alice), '');
    assert.equal(saveSongStageNote(team, song, '  첫 메모  ', alice), true);
    assert.equal(readSongStageNote(team, song, alice), '첫 메모');
    assert.equal(readSongStageNote(team, '다른 곡', alice), '');
    assert.equal(readSongStageNote('other-team', song, alice), '');
    registerOnlineTeams([team], bob);
    assert.equal(readSongStageNote(team, song, bob), '');
    assert.equal(readSongStageNote(team, song, alice), '');
    assert.equal(saveSongStageNote(team, song, '덮어쓰기', alice), false);
    assert.equal(saveSongStageNote(team, song, '둘째 메모', bob), true);
    assert.equal(readSongStageNote(team, song, bob), '둘째 메모');
    assert.equal(saveSongStageNote(team, song, '  ', bob), true);
    assert.equal(readSongStageNote(team, song, bob), '');
    registerOnlineTeams([team], alice);
    assert.equal(readSongStageNote(team, song, alice), '첫 메모');
    assert.equal(values.get(oldKey), '기존 메모');
    assert.equal(updates, 3);
    assert.equal(events.length, 3);
    assert.ok(events.every((event) => !('detail' in event)));
    unsubscribe();
    registerOnlineTeams([], null);
    assert.equal(readSongStageNote(team, song, alice), '');
});
