import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LiveSongFormStrip } from '../components/session/SongFormScoreOverlay';
import LiveStageScoreViewer, { type LiveStageScoreViewerProps } from '../components/session/LiveStageScoreViewer';
import { DEMO_TEAM_ID } from '../lib/constants';

const form = {
    sections: ['후렴', '1절', '후렴'],
    currentIndex: 2,
    page: 1,
    displayMode: 'first_page_only' as const,
    canControl: true,
    onSelect: () => {},
};

test('실제 송폼이 없을 때는 빈 띠나 표준 송폼 작성 도구를 만들지 않는다', () => {
    for (const canControl of [true, false]) {
        assert.equal(renderToStaticMarkup(createElement(LiveSongFormStrip, { ...form, canControl, sections: [] })), '');
    }
    for (const props of [{ ...form, page: 2 }, { ...form, displayMode: 'hidden' as const }]) {
        assert.equal(renderToStaticMarkup(createElement(LiveSongFormStrip, props)), '');
    }
});

test('반복되는 후렴을 순서로 구분하고, 따라가는 팀원은 구간을 읽기만 한다', () => {
    const controller = renderToStaticMarkup(createElement(LiveSongFormStrip, form));
    const active = (html: string) => html.split('</li>').filter(item => item.includes('aria-current="step"'));
    assert.equal(active(controller).length, 1);
    assert.match(active(controller)[0], /aria-label="3\. 후렴 구간으로 이동"/);
    assert.equal(controller.match(/<button/g)?.length, 3);
    assert.doesNotMatch(controller, /absolute|표준 송폼|Intro|Verse/);
    for (const options of [{ canControl: false }, { onSelect: undefined }]) {
        const viewer = renderToStaticMarkup(createElement(LiveSongFormStrip, { ...form, ...options, displayMode: 'all_pages', page: 2 }));
        assert.equal(viewer.match(/>후렴</g)?.length, 2);
        assert.match(active(viewer)[0], />후렴</);
        assert.doesNotMatch(viewer, /<button|구간으로 이동|absolute/);
    }
});

test('진행 권한이 없거나 무대가 잠기거나 예배가 끝나면 곡 선택과 메모 편집을 제공하지 않는다', () => {
    const viewer: LiveStageScoreViewerProps = {
        teamId: DEMO_TEAM_ID, songId: 'song', title: '첫 곡', sections: [], currentSectionIndex: -1,
        page: 1, onPageChange: () => {}, canTurnPage: true, cueTools: false,
        songs: [{ id: 'song', title: '첫 곡' }], onSelectSong: () => {},
    };
    const render = (overrides: Partial<LiveStageScoreViewerProps>) =>
        renderToStaticMarkup(createElement(LiveStageScoreViewer, { ...viewer, ...overrides }));
    assert.match(render({}), /메모 편집/);
    assert.match(render({}), /콘티 목록 빠른 이동/);
    const pending = render({ teamId: '49ab1747-b872-4eff-9d20-83fb72f436f8' });
    assert.match(pending, /팀 계정을 확인/);
    assert.doesNotMatch(pending, /메모 편집|내 필기|콘티 목록 빠른 이동/);
    for (const state of [{ canTurnPage: false }, { stageLocked: true }, { isActive: false }]) {
        const html = render(state);
        assert.doesNotMatch(html, /메모 편집|표준 송폼|콘티 목록 빠른 이동|샘플 악보 미리보기/);
        assert.match(html, /악보를 불러오는 중/);
    }
});
