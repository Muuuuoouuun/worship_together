import { sheetSongStorageId } from './sheetStorage';
import { currentOnlineActor } from './teamDocSync';

export const STAGE_NOTE_CHANGED_EVENT = 'wt_stage_note_changed';

function getStorageKey(teamId: string, songId: string, actor: string | null): string | null {
    if (currentOnlineActor(teamId) !== actor) return null;
    const id = sheetSongStorageId(teamId, songId, actor);
    return id && `wt_stage_note:${id}`;
}

export function readSongStageNote(teamId: string, songId: string, actor: string | null = null): string {
    if (typeof window === 'undefined') return '';
    try {
        const key = getStorageKey(teamId, songId, actor);
        return key ? window.localStorage.getItem(key) ?? '' : '';
    } catch {
        return '';
    }
}

export function saveSongStageNote(teamId: string, songId: string, note: string, actor: string | null = null): boolean {
    if (typeof window === 'undefined') return false;
    try {
        const key = getStorageKey(teamId, songId, actor);
        if (!key) return false;
        if (!note.trim()) {
            window.localStorage.removeItem(key);
        } else {
            window.localStorage.setItem(key, note.trim());
        }

        // 메모 본문이나 계정 정보를 이벤트에 싣지 않는다. 구독자가 자기 키만 다시 읽는다.
        window.dispatchEvent(new Event(STAGE_NOTE_CHANGED_EVENT));
        return true;
    } catch {
        return false;
    }
}

export function subscribeSongStageNotes(onChange: () => void): () => void {
    const onStorage = (event: StorageEvent) => {
        if (event.key === null || event.key.startsWith('wt_stage_note:')) onChange();
    };
    window.addEventListener(STAGE_NOTE_CHANGED_EVENT, onChange);
    window.addEventListener('storage', onStorage);
    return () => {
        window.removeEventListener(STAGE_NOTE_CHANGED_EVENT, onChange);
        window.removeEventListener('storage', onStorage);
    };
}
