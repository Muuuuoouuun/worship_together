import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { DEMO_TEAM_ID } from '../lib/constants';
import { libraryStorageKey, readPrototypeLibrary, savePrototypeLibrary } from '../lib/libraryPrototypeStorage';
import { readSetlistDetails, updateSetlistDetails } from '../lib/setlistDetailsStorage';
import { readSongForm, saveSongForm } from '../lib/songFormStorage';
import { readSongLinks, saveSongLinks, songLinksStorageKey } from '../lib/songLinksStorage';
import { matchesLiveViewer, matchesTeamActor, TEAM_ACTOR_HEADER } from '../lib/teamDocProtocol';
import { currentOnlineActor, getSyncStatus, markTeamDocDirty, registerOnlineTeams, sheetDocKey, syncTeam } from '../lib/teamDocSync';

const team = '00cc7edd-192d-483b-860b-792bc177e197';
const other = '510f88d7-d17c-4bcc-ba0d-2200956b8f80';
const links = `worship-together:song-links:v1:${team}`;
const saved = (label: string) => [{ kind: 'mr' as const, url: 'https://example.org/', label }];
const put = (label: string, id = team) => saveSongLinks(id, 'song', saved(label));
const read = (id = team) => readSongLinks(id).song?.[0]?.label;
const docs = (label?: string, version = 1) => Response.json({
    cursor: label ? version : 0,
    docs: label ? [{ key: links, version, updatedByName: '팀원', json: JSON.stringify({ song: saved(label) }) }] : [],
});

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(done => { resolve = done; });
    return { promise, resolve };
}

function device(t: TestContext) {
    const data = new Map<string, string>();
    const store = {
        blocked: '',
        getItem: (key: string) => data.get(key) ?? null,
        removeItem: (key: string) => data.delete(key),
        setItem(key: string, value: string) {
            if (key === this.blocked) throw new Error('quota');
            data.set(key, value);
        },
    };
    const previous = new Map(['window', 'localStorage', 'fetch'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
    const calls: { actor: string | null; url: string; signal: AbortSignal | null | undefined; body?: { key: string; json: string; baseVersion: number } }[] = [];
    const server: { respond: (request: typeof calls[number]) => Response | Promise<Response> } = {
        respond: request => request.body ? Response.json({ version: 1 }) : docs(),
    };
    const fetch = async (url: string, options: RequestInit) => {
        const request = {
            actor: new Headers(options.headers).get(TEAM_ACTOR_HEADER), url, signal: options.signal,
            body: typeof options.body === 'string' ? JSON.parse(options.body) : undefined,
        };
        calls.push(request);
        return server.respond(request);
    };
    const globals = { window: { localStorage: store, dispatchEvent: () => true }, localStorage: store, fetch };
    for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
        registerOnlineTeams([], null);
        for (const [key, descriptor] of previous) {
            if (descriptor) Object.defineProperty(globalThis, key, descriptor);
            else Reflect.deleteProperty(globalThis, key);
        }
    });
    return { server, calls, data, store };
}

test('등록 전 · 로그아웃 후에는 기기에 남은 팀과 미전송 문서를 새 계정으로 추정하지 않는다', async t => {
    const { calls, data } = device(t);
    const old = JSON.stringify({ song: saved('이전 계정') });
    data.set('worship:online-teams:v1', JSON.stringify([team]));
    data.set(links, old);
    data.set(`worship:team-sync:v1:${team}`, JSON.stringify({ pending: [links] }));
    assert.equal(currentOnlineActor(team), null);
    assert.equal(read(), undefined);
    assert.throws(() => put('등록 전 변경'));
    assert.equal(data.has(songLinksStorageKey(team)), false);
    const dispose = registerOnlineTeams([team], 'alice');
    await syncTeam(team);
    assert.equal(read(), undefined);
    assert.equal(data.get(links), old);
    assert.equal(calls.filter(c => c.body).length, 0);
    dispose();
    registerOnlineTeams([team], null);
    await syncTeam(team);
    assert.equal(calls.length, 1);
    put('연습', DEMO_TEAM_ID);
    registerOnlineTeams([team], 'bob');
    assert.equal(read(DEMO_TEAM_ID), '연습');
    assert.equal(currentOnlineActor(team), 'bob');
    assert.equal(getSyncStatus(team).pending, 0);
});

test('전송 기록을 저장하지 못하면 이전 문서를 보존하고 성공으로 표시하지 않는다', async t => {
    const { store, server, data } = device(t);
    registerOnlineTeams([team], 'alice');
    server.respond = () => docs('원래 문서');
    await syncTeam(team);
    store.blocked = [...data.keys()].find(key => key.startsWith('worship:team-sync:v2:'))!;
    assert.throws(() => put('저장 실패'));
    assert.equal(read(), '원래 문서');
    assert.equal(getSyncStatus(team).pending, 0);
    assert.throws(() => savePrototypeLibrary(team, { version: 1, songs: [], setlists: [] }));
    assert.equal(readPrototypeLibrary(team), null);
});

test('같은 팀의 다른 계정에는 미전송 콘티 · 송폼 · 링크를 보여 주거나 그 계정으로 전송하지 않는다', async t => {
    const { server, calls } = device(t);
    const dispose = registerOnlineTeams([team, other], 'alice');
    put('내 링크');
    put('다른 팀', other);
    savePrototypeLibrary(team, { version: 1, songs: [], setlists: [] });
    updateSetlistDetails(team, 'set', { status: 'confirmed', owner: 'Alice' });
    saveSongForm({ version: 1, songId: 'song', source: 'manual', sections: [], youtubeUrl: null, updatedAt: '2026-12-12' }, team);
    assert.equal(getSyncStatus(team).pending, 4);
    assert.equal(getSyncStatus(other).pending, 1);
    const aliceKey = libraryStorageKey(team);
    server.respond = () => { throw new TypeError('offline'); };
    await syncTeam(team);
    assert.equal(getSyncStatus(team).state, 'offline');
    registerOnlineTeams([team], 'bob');
    dispose(); // 이전 화면의 늦은 정리도 새 등록에 영향을 주지 않습니다.
    assert.equal(currentOnlineActor(team), 'bob');
    assert.equal(currentOnlineActor(other), null);
    assert.notEqual(libraryStorageKey(team), aliceKey);
    assert.equal(read(), undefined);
    assert.equal(readPrototypeLibrary(team), null);
    assert.equal(readSetlistDetails(team, 'set'), null);
    assert.equal(readSongForm('song', team), null);
    markTeamDocDirty(team, aliceKey);
    markTeamDocDirty(team, sheetDocKey(team, 'song'), 'alice');
    assert.equal(getSyncStatus(team).pending, 0);
    server.respond = () => docs('서버 자료');
    await syncTeam(team);
    assert.equal(read(), '서버 자료');
    assert.equal(calls.filter(c => c.body).length, 0);

    registerOnlineTeams([team, other], 'alice');
    assert.equal(read(), '내 링크');
    assert.equal(read(other), '다른 팀');
    assert.equal(readSetlistDetails(team, 'set')?.status, 'confirmed');
    assert.equal(getSyncStatus(team).pending, 4);
    server.respond = request => request.body ? Response.json({ version: 2 }) : docs();
    await syncTeam(team);
    assert.equal(getSyncStatus(team).pending, 0);
    const writes = calls.filter(c => c.body);
    assert.equal(writes.length, 4);
    assert.ok(writes.every(c => c.actor === 'alice' && !c.body?.key.includes('alice')));
    assert.ok(writes.some(c => c.body?.key === links));
    assert.equal(getSyncStatus(other).pending, 1);
});

test('다른 계정으로 전환한 뒤 도착한 응답은 새 계정의 내용을 바꾸거나 이전 대기열을 삭제하지 않는다', async t => {
    const { server, calls } = device(t);
    registerOnlineTeams([team], 'alice');
    const sent = deferred<void>();
    const late = deferred<Response>();
    server.respond = request => {
        if (!request.body) return docs();
        sent.resolve();
        return late.promise;
    };
    put('전송 중');
    const syncing = syncTeam(team);
    await sent.promise;
    registerOnlineTeams([team], 'bob');
    assert.equal(calls[1].signal?.aborted, true);
    server.respond = () => docs('새 사용자');
    await syncTeam(team);
    late.resolve(Response.json({ conflict: { key: links, version: 3, json: JSON.stringify({ song: saved('이전 응답') }) } }, { status: 409 }));
    await syncing;
    assert.equal(read(), '새 사용자');
    assert.equal(getSyncStatus(team).pending, 0);
    registerOnlineTeams([team], 'alice');
    assert.equal(getSyncStatus(team).pending, 1);
    assert.equal(read(), '전송 중');
});

test('재로그인 후 내 오프라인 수정과 팀원이 다른 곡에서 수정 · 삭제한 내용을 함께 반영한다', async t => {
    const { server, calls, data } = device(t);
    const remote = (version: number) => Response.json({
        cursor: version,
        docs: [{
            key: links, version, updatedByName: '팀원',
            json: JSON.stringify({
                song: saved('원곡'),
                peer: saved(version === 1 ? '이전 링크' : '팀원 수정'),
                ...(version === 1 && { removed: saved('삭제될 링크') }),
            }),
        }],
    });
    registerOnlineTeams([team], 'alice');
    server.respond = () => remote(1);
    await syncTeam(team);
    put('오프라인');
    put('내 최종 수정');

    registerOnlineTeams([team], 'bob');
    server.respond = () => remote(2);
    await syncTeam(team);
    assert.equal(read(), '원곡');

    registerOnlineTeams([team], 'alice');
    server.respond = request => request.body ? Response.json({ version: 3 }) : remote(2);
    await syncTeam(team);
    const expected = { song: saved('내 최종 수정'), peer: saved('팀원 수정') };
    assert.deepEqual(readSongLinks(team), expected);
    const writes = calls.filter(call => call.body);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].actor, 'alice');
    assert.equal(writes[0].body!.baseVersion, 2);
    assert.deepEqual(JSON.parse(writes[0].body!.json), expected);
    assert.equal(getSyncStatus(team).pending, 0);
    assert.ok([...data.values()].every(value => !value.includes('삭제될 링크')));
});

test('늦은 GET이 계정의 새 로그인과 겹쳐도 새 자료와 수신 위치를 유지한다', async t => {
    const { server, calls } = device(t);
    registerOnlineTeams([team], 'alice');
    const started = deferred<void>();
    const response = deferred<Response>();
    server.respond = () => { started.resolve(); return response.promise; };
    const previous = syncTeam(team);
    await started.promise;
    registerOnlineTeams([], null);
    registerOnlineTeams([team], 'alice');
    server.respond = () => docs('최신', 3);
    await syncTeam(team);
    response.resolve(docs('이전', 1));
    await previous;
    await syncTeam(team);
    assert.equal(read(), '최신');
    assert.match(calls.at(-1)!.url, /since=3$/);
});

test('PUT 도중 같은 문서를 다시 수정하면 새 변경도 전송하고 다른 문서의 변경도 보존한다', async t => {
    const { server, calls } = device(t);
    registerOnlineTeams([team], 'alice');
    const sent = deferred<void>();
    const late = deferred<Response>();
    server.respond = request => {
        if (!request.body) return docs();
        sent.resolve();
        return late.promise;
    };
    put('이전');
    const syncing = syncTeam(team);
    await sent.promise;
    put('최신');
    updateSetlistDetails(team, 'extra', { owner: 'Alice' });
    server.respond = () => Response.json({ version: 2 });
    late.resolve(Response.json({ version: 1 }));
    await syncing;
    const writes = calls.filter(c => c.body?.key === links);
    assert.equal(writes.length, 2);
    assert.match(writes[1].body!.json, /최신/);
    assert.equal(writes[1].body!.baseVersion, 1);
    assert.ok(calls.some(c => c.body?.key.endsWith(':extra')));
    assert.equal(getSyncStatus(team).pending, 0);
});

test('서버와 같은 값을 저장해 버전이 그대로여도 한 번의 응답으로 전송을 확정한다', async t => {
    const { server, calls } = device(t);
    registerOnlineTeams([team], 'alice');
    server.respond = request => request.body ? Response.json({ version: 1 }) : docs('같은 값');
    await syncTeam(team);
    put('같은 값');
    await syncTeam(team);
    assert.equal(getSyncStatus(team).pending, 0);
    assert.equal(calls.filter(call => call.body).length, 1);
});

test('전송 중 다른 팀원이 먼저 저장해 409가 오면 최신 버전과 합쳐 다시 보낸다', async t => {
    const { server, calls } = device(t);
    registerOnlineTeams([team], 'alice');
    server.respond = () => docs('원곡');
    await syncTeam(team);
    put('내 수정');
    const conflict = { key: links, version: 2, json: JSON.stringify({ song: saved('원곡'), peer: saved('동료의 추가') }) };
    server.respond = request => {
        if (!request.body) return docs();
        if (request.body.baseVersion === 1) return Response.json({ conflict }, { status: 409 });
        return Response.json({ version: 3 });
    };
    await syncTeam(team);
    const writes = calls.filter(call => call.body);
    assert.deepEqual(writes.map(call => call.body!.baseVersion), [1, 2]);
    assert.deepEqual(JSON.parse(writes[1].body!.json), { song: saved('내 수정'), peer: saved('동료의 추가') });
    assert.equal(getSyncStatus(team).pending, 0);
});

test('로그인 불일치로 저장이 거절되면 이어지는 나머지 문서도 보내지 않고 원래 계정에 남긴다', async t => {
    const { server, calls } = device(t);
    registerOnlineTeams([team], 'alice');
    put('수정');
    updateSetlistDetails(team, 'set', { owner: 'Alice' });
    server.respond = request => request.body ? Response.json({ error: '로그인 불일치' }, { status: 403 }) : docs();
    await syncTeam(team);
    assert.equal(calls.filter(call => call.body).length, 1);
    assert.equal(getSyncStatus(team).pending, 2);
    registerOnlineTeams([team], 'bob');
    assert.equal(getSyncStatus(team).pending, 0);
    registerOnlineTeams([team], 'alice');
    server.respond = request => request.body ? Response.json({ version: 1 }) : docs();
    await syncTeam(team);
    assert.equal(getSyncStatus(team).pending, 0);
});

test('한 자료의 권한이 거절돼도 별도 문서의 허용된 변경은 정상 전송한다', async t => {
    const { server, calls } = device(t);
    registerOnlineTeams([team], 'alice');
    put('권한이 필요한 수정');
    updateSetlistDetails(team, 'set', { comments: [{ id: 'note', songId: 's', text: '코멘트', author: 'Alice', createdAt: '2026-12-12T00:00:00Z' }] });
    server.respond = request => {
        if (!request.body) return docs();
        if (request.body.key === links) return Response.json({ denied: true, error: '권한 없음' }, { status: 403 });
        return Response.json({ version: 1 });
    };
    await syncTeam(team);
    assert.equal(calls.filter(call => call.body?.key === links).length, 1);
    assert.equal(calls.filter(call => call.body?.key.endsWith(':set')).length, 1);
    assert.equal(getSyncStatus(team).pending, 1);
    assert.equal(getSyncStatus(team).state, 'error');
    assert.equal(read(), '권한이 필요한 수정');
});

test('기기 저장 실패 때 수신 위치를 앞당기지 않고 권한 거절 · 서버 장애 후에도 원본을 보관한다', async t => {
    const { server, store, calls } = device(t);
    registerOnlineTeams([team], 'alice');
    store.blocked = songLinksStorageKey(team);
    server.respond = () => docs('반드시 저장', 5);
    await syncTeam(team);
    assert.equal(getSyncStatus(team).state, 'error');
    store.blocked = '';
    await syncTeam(team);
    assert.match(calls[1].url, /since=0$/);
    assert.equal(read(), '반드시 저장');
    put('복구 필요');
    for (const status of [403, 503]) {
        server.respond = request => request.body ? Response.json({ error: '거절' }, { status }) : docs();
        await syncTeam(team);
        assert.equal(getSyncStatus(team).state, status === 403 ? 'error' : 'offline');
        assert.equal(getSyncStatus(team).pending, 1);
        assert.equal(read(), '복구 필요');
    }
    server.respond = request => request.body ? Response.json({ version: 6 }) : docs();
    await syncTeam(team);
    assert.equal(getSyncStatus(team).pending, 0);
});

test('서버는 세션과 대기열의 작성자가 일치할 때만 저장 요청을 받는다', () => {
    const headers = new Headers({ [TEAM_ACTOR_HEADER]: 'alice' });
    assert.equal(matchesTeamActor(headers, 'alice', 'PUT'), true);
    assert.equal(matchesTeamActor(headers, 'bob', 'PUT'), false);
    assert.equal(matchesTeamActor(headers, 'bob', 'GET'), false);
    assert.equal(matchesTeamActor(new Headers(), 'alice', 'PUT'), false);
    assert.equal(matchesTeamActor(new Headers(), 'alice', 'GET'), true);
    assert.equal(matchesTeamActor(headers, 'alice', 'POST'), true);
    assert.equal(matchesTeamActor(headers, 'bob', 'POST'), false);
    assert.equal(matchesTeamActor(new Headers(), 'alice', 'POST'), false);
});

test('예배에 처음 입장하거나 재접속할 때 브라우저가 받은 계정 · 팀 · 세션을 서버 화면과 대조한다', () => {
    const detail = { session: { id: 'live', teamId: team }, me: { userId: 'alice' } };
    assert.equal(matchesLiveViewer(detail, 'live', 'alice', [other, team]), true);
    assert.equal(matchesLiveViewer(detail, 'live', 'bob', [team]), false);
    assert.equal(matchesLiveViewer(detail, 'live', 'alice', [other]), false);
    assert.equal(matchesLiveViewer(detail, 'another', 'alice', [team]), false);
});
