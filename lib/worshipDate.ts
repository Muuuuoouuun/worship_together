/** Interpret datetime-local from the setlist composer in the same zone as the team schedule. */
export function worshipDateFromInput(value: string): Date {
    const match = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
    if (!match) return new Date(NaN);
    const day = new Date(match[1] + 'T00:00:00Z');
    if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== match[1]) return new Date(NaN);
    return new Date(value + ':00+09:00');
}

export function nextWorshipWeek(iso: string): Date {
    const date = new Date(iso);
    date.setUTCDate(date.getUTCDate() + 7);
    return date;
}
