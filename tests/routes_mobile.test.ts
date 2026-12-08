import assert from 'node:assert/strict';
import test from 'node:test';
import {
    contiOrderHref,
    dashboardHref,
    inviteHref,
    isImmersiveAppRoute,
    libraryHref,
    liveSessionHref,
    liveStartHref,
    localSessionHref,
    loginHref,
    planningHref,
    practiceLiveHref,
    resolveDeepLinkPath,
    sheetPrepHref,
    songsHref,
    teamHref,
    welcomeHref,
} from '../lib/routes';
import { liveHref, noticeHref } from '../lib/noticeLinks';
import { themeColorFor } from '../lib/themeColor';

test('canonical route builders preserve multi-team context and omit empty params', () => {
    assert.equal(dashboardHref(), '/dashboard');
    assert.equal(dashboardHref('team-1'), '/dashboard?team=team-1');
    assert.equal(songsHref(), '/dashboard/songs');
    assert.equal(contiOrderHref('set 1', 'team-2'), '/dashboard/songs?tab=order&setlist=set+1&team=team-2');
    assert.equal(libraryHref('team-2'), '/dashboard/songs/library?team=team-2');
    assert.equal(sheetPrepHref({ teamId: 'team-2', songId: 'song-a' }), '/dashboard/songs/sheet?song=song-a&team=team-2');
    assert.equal(planningHref({ teamId: 'team-2', tab: 'announcements', inbox: true }), '/dashboard/planning?team=team-2&tab=announcements&inbox=1');
    assert.equal(teamHref('team-2'), '/dashboard/team?team=team-2');
    assert.equal(welcomeHref({ step: 'team', code: 'ABCD2345' }), '/welcome?step=team&code=ABCD2345');
    assert.equal(loginHref('/welcome?step=team'), '/login?callbackUrl=%2Fwelcome%3Fstep%3Dteam');
    assert.equal(inviteHref('tok/1'), '/invite/tok%2F1');
    assert.equal(liveStartHref('team-2', 'set-9'), '/live/start?team=team-2&setlist=set-9');
    assert.equal(liveSessionHref('sess-1'), '/live/sess-1');
    assert.equal(localSessionHref({ sessionId: 'demo', setlistId: 's1', teamId: 't1' }), '/session/demo?setlist=s1&team=t1');
    assert.equal(practiceLiveHref({ control: false, returnTo: '/guide' }), '/session/drafts/live-preview?control=0&returnTo=%2Fguide');
});

test('noticeLinks delegates to canonical routes consistently', () => {
    assert.equal(
        noticeHref('team-7', { target: 'conti', entityId: 'set-1' }),
        '/dashboard/songs?tab=order&setlist=set-1&team=team-7',
    );
    assert.equal(
        noticeHref('team-7', { target: 'schedule', entityId: 'ev-1' }),
        '/dashboard/planning?team=team-7&tab=schedule&inbox=1',
    );
    assert.equal(liveHref('sess-9'), '/live/sess-9');
});

test('resolveDeepLinkPath accepts safe custom-scheme and same-origin paths and blocks unsafe targets', () => {
    assert.equal(resolveDeepLinkPath('com.worshiptogether.app://open/invite/token123'), '/invite/token123');
    assert.equal(resolveDeepLinkPath('com.worshiptogether.app://open/live/session-42'), '/live/session-42');
    assert.equal(resolveDeepLinkPath('com.worshiptogether.app://dashboard/songs?tab=order&team=t1'), '/dashboard/songs?tab=order&team=t1');
    assert.equal(resolveDeepLinkPath('/dashboard/planning?team=t1'), '/dashboard/planning?team=t1');
    assert.equal(
        resolveDeepLinkPath('https://worship.example.com/invite/abc?x=1', 'https://worship.example.com'),
        '/invite/abc?x=1',
    );

    // Foreign origins, open redirects, and auth endpoints must be rejected.
    assert.equal(resolveDeepLinkPath('https://evil.example.com/invite/abc', 'https://worship.example.com'), null);
    assert.equal(resolveDeepLinkPath('//evil.example.com/phish'), null);
    assert.equal(resolveDeepLinkPath('com.worshiptogether.app://open/api/auth/signin'), null);
    assert.equal(resolveDeepLinkPath('javascript:alert(1)'), null);
    assert.equal(resolveDeepLinkPath(''), null);
});

test('isImmersiveAppRoute identifies worship stage and auth/onboarding screens accurately', () => {
    assert.equal(isImmersiveAppRoute('/live/abc'), true);
    assert.equal(isImmersiveAppRoute('/live/start'), true);
    assert.equal(isImmersiveAppRoute('/session/demo'), true);
    assert.equal(isImmersiveAppRoute('/login'), true);
    assert.equal(isImmersiveAppRoute('/invite/tok'), true);
    assert.equal(isImmersiveAppRoute('/welcome'), true);

    assert.equal(isImmersiveAppRoute('/dashboard'), false);
    assert.equal(isImmersiveAppRoute('/dashboard/songs'), false);
    assert.equal(isImmersiveAppRoute('/dashboard/planning'), false);
    assert.equal(isImmersiveAppRoute('/guide'), false);
    assert.equal(isImmersiveAppRoute(null), false);
});

test('themeColorFor returns expected light and dark status bar colors', () => {
    assert.equal(themeColorFor('light'), '#FFFFFF');
    assert.equal(themeColorFor('dark'), '#121212');
});
