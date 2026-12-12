import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextWorshipWeek, worshipDateFromInput } from '../lib/worshipDate';
import { planningDay, planningTime } from '../types/planning';

test('a setlist date is always entered and shown in the team schedule timezone', () => {
    const date = worshipDateFromInput('2026-12-13T00:30').toISOString();
    assert.equal(date, '2026-12-12T15:30:00.000Z');
    assert.equal(planningDay(date), '2026-12-13');
    assert.equal(planningTime(date), '00:30');
    assert.equal(worshipDateFromInput('2028-02-29T11:00').toISOString(), '2028-02-29T02:00:00.000Z');
    for (const invalid of ['2026-02-29T11:30', '2026-04-31T10:00', '', '2026-01-01T25:00', '2026-12-13T11:00Z']) {
        assert.ok(Number.isNaN(worshipDateFromInput(invalid).getTime()));
    }
});

test('duplicating a service preserves Korean wall time over DST and the year boundary', () => {
    assert.equal(nextWorshipWeek('2026-03-01T18:00:00+09:00').toISOString(), '2026-03-08T09:00:00.000Z');
    assert.equal(nextWorshipWeek('2026-12-27T02:00:00Z').toISOString(), '2027-01-03T02:00:00.000Z');
});
