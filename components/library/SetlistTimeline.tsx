import type { ReactNode } from 'react';
import SetlistShareButton from '@/components/library/SetlistShareButton';
import type { SetlistWithSongs } from '@/lib/data';
import type { SetlistDetailMetadata } from '@/lib/setlistDetailsStorage';
import { resolveKey } from '@/lib/stageSongPlan';
import { planningDay } from '@/types/planning';

interface SetlistTimelineProps {
    setlists: SetlistWithSongs[];
    overridesBySetlist: ReadonlyMap<string, SetlistDetailMetadata['overrides']>;
    duplicateControl: (setlistId: string) => ReactNode;
}

export function SetlistSongKey({ song, overrides }: {
    song: { id: string; original_key: string | null };
    overrides: SetlistDetailMetadata['overrides'] | undefined;
}) {
    if (!overrides) return null;
    const { key } = resolveKey(song.original_key, overrides[song.id]?.targetKey);
    return key ? <span className="shrink-0 text-xs text-muted-foreground">Key {key}</span> : null;
}

export default function SetlistTimeline({ setlists, overridesBySetlist, duplicateControl }: SetlistTimelineProps) {
    return (
        <section className="space-y-4">
            <div>
                <div className="flex items-center justify-between gap-3">
                    <h2 className="text-[17px] font-semibold tracking-tight text-foreground">콘티 타임라인</h2>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{setlists.length}개 예정</span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">예정된 예배와 현재 곡 순서를 확인합니다.</p>
            </div>

            {setlists.length === 0 ? (
                <p className="rounded-3xl border border-dashed border-input px-5 py-10 text-center text-sm text-muted-foreground">
                    아직 예정된 콘티가 없습니다. 다음 예배 콘티를 만들면 라이브 세션을 열 수 있습니다.
                </p>
            ) : (
                <ol className="divide-y divide-border/70">
                    {setlists.map((setlist) => {
                        const worshipDate = new Date(setlist.worship_date);
                        const worshipDateLabel = worshipDate.toLocaleString('ko-KR', {
                            timeZone: 'Asia/Seoul',
                            month: 'short',
                            day: 'numeric',
                            hour: 'numeric',
                            minute: '2-digit',
                        });
                        const weekdayLabel = worshipDate.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', weekday: 'short' });
                        const [, month, day] = planningDay(setlist.worship_date).split('-');

                        return (
                            <li key={setlist.id} className="flex gap-4 py-5 first:pt-1 sm:gap-6">
                                {/* 날짜 칸: 레퍼런스의 주차 카드처럼 월/일을 크게 */}
                                <div className="w-14 shrink-0 whitespace-nowrap pt-0.5 text-center" aria-hidden="true">
                                    <p className="text-[11px] font-medium text-muted-foreground">{weekdayLabel}</p>
                                    <p className="mt-0.5 text-base font-semibold tabular-nums tracking-tight text-foreground sm:text-lg">
                                        {Number(month)}/{Number(day)}
                                    </p>
                                </div>

                                <div className="min-w-0 flex-1">
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="min-w-0">
                                            <h3 className="text-[15px] font-semibold tracking-tight text-foreground">{setlist.title}</h3>
                                            <p className="mt-0.5 text-xs text-muted-foreground">
                                                {worshipDateLabel}
                                                {setlist.theme ? ` · 주제: ${setlist.theme}` : ''}
                                            </p>
                                        </div>
                                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{setlist.songs.length}곡</span>
                                    </div>

                                    {setlist.songs.length === 0 ? (
                                        <p className="mt-3 text-xs text-muted-foreground">아직 곡 순서가 없습니다.</p>
                                    ) : (
                                        <ol className="mt-3 flex flex-wrap gap-1.5" aria-label={`${setlist.title} 곡 순서`}>
                                            {setlist.songs.map((song, index) => (
                                                <li key={`${song.id}-${index}`} className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-full bg-muted px-2.5 text-xs text-foreground">
                                                    <span className="tabular-nums text-muted-foreground">{index + 1}</span>
                                                    <span className="truncate">{song.title}</span>
                                                    <SetlistSongKey song={song} overrides={overridesBySetlist.get(setlist.id)} />
                                                </li>
                                            ))}
                                        </ol>
                                    )}

                                    <div className="mt-4 flex flex-wrap items-start gap-1.5">
                                        <SetlistShareButton shareText={buildSetlistShareText(setlist, worshipDateLabel)} />
                                        {duplicateControl(setlist.id)}
                                    </div>
                                </div>
                            </li>
                        );
                    })}
                </ol>
            )}
        </section>
    );
}

function buildSetlistShareText(setlist: SetlistWithSongs, worshipDateLabel: string): string {
    const songs = setlist.songs.length > 0
        ? setlist.songs.map((song, index) => `${index + 1}. ${song.title}`).join('\n')
        : '아직 곡 순서가 없습니다.';

    return [
        setlist.title,
        worshipDateLabel,
        setlist.theme ? `주제: ${setlist.theme}` : null,
        '',
        songs,
    ].filter((line): line is string => line !== null).join('\n');
}
