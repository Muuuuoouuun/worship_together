import { DEMO_TEAM_ID } from './constants';

/** 체험·기기 팀만 예전 저장소를 그대로 쓴다. 온라인 팀의 예전 개인 자료는 소유자를 알 수 없다. */
export function isLocalSheetTeam(teamId: string): boolean {
    return teamId === DEMO_TEAM_ID || teamId === 'preview-team' || /^[a-f0-9]{32}$/.test(teamId);
}

/** actor는 서버에서 팀 가입을 확인한 사용자다. 확인 중인 온라인 팀은 이전 키로 대체하지 않는다. */
export function sheetStoragePrefix(teamId: string, actor: string | null): string | null {
    if (!teamId) return null;
    if (actor === null) return isLocalSheetTeam(teamId) ? `${teamId}:` : null;
    return actor.trim() ? `v2:${encodeURIComponent(actor)}:${encodeURIComponent(teamId)}:` : null;
}

export function sheetSongStorageId(teamId: string, songId: string, actor: string | null): string | null {
    const prefix = sheetStoragePrefix(teamId, actor);
    if (!prefix || !songId) return null;
    return prefix + (actor === null ? songId : encodeURIComponent(songId));
}
