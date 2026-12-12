import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canAckCue, mergeLiveDetail, withCueAck } from '../components/live/model';
import type { LiveSessionDetail } from '../lib/server/liveRepository';

function detail(version: number, presence: string[]): LiveSessionDetail {
    return { state: { version }, presence: presence.map((name) => ({ name })), cues: [] } as unknown as LiveSessionDetail;
}

test('newer incoming detail replaces current', () => {
    const merged = mergeLiveDetail(detail(4, ['a']), detail(5, ['b']));
    assert.equal(merged.state.version, 5);
    assert.deepEqual(merged.presence, [{ name: 'b' }]);
});

test('older incoming keeps current state but updates presence', () => {
    const current = detail(5, ['a']);
    const merged = mergeLiveDetail(current, detail(4, ['b']));
    assert.equal(merged.state, current.state);
    assert.deepEqual(merged.presence, [{ name: 'b' }]);
});

test('equal version takes incoming', () => {
    const incoming = detail(5, ['b']);
    assert.equal(mergeLiveDetail(detail(5, ['a']), incoming), incoming);
});

test('recent cues are actionable after toast expiry for the intended recipient only', () => {
    const cue = { fromMe: false, forMe: true, ackedByMe: false };
    assert.equal(canAckCue(cue), true);
    for (const change of [{ fromMe: true }, { forMe: false }, { ackedByMe: true }]) {
        assert.equal(canAckCue({ ...cue, ...change }), false);
    }
});

test('cue acknowledgement is recorded once when HTTP and SSE arrive out of order', () => {
    const value = detail(1, []);
    value.cues = [{ id: 'cue-1', recipients: ['member'], acks: [] } as unknown as LiveSessionDetail['cues'][number]];
    const ack = { userId: 'member', name: '싱어', at: new Date().toISOString() };
    const result = withCueAck(value, 'cue-1', ack);
    assert.deepEqual(result.cues[0].acks, [ack]);
    assert.deepEqual(value.cues[0].acks, []);
    assert.equal(withCueAck(result, 'cue-1', ack), result);
    assert.equal(withCueAck(value, 'cue-1', { ...ack, userId: 'other' }), value);
    assert.equal(withCueAck(value, 'unknown', ack), value);
});
