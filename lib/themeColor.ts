/**
 * 라이트/다크 테마와 모바일 상태바(PWA theme-color · Android 네이티브 바) 색상을 맞춥니다.
 */

export const THEME_COLORS = {
    light: '#FFFFFF',
    dark: '#121212',
} as const;

export type AppThemeMode = keyof typeof THEME_COLORS;

export function themeColorFor(mode: AppThemeMode): string {
    return THEME_COLORS[mode];
}

/**
 * 문서의 모든 `<meta name="theme-color">` 태그를 현재 테마 색으로 동기화하고,
 * Capacitor Android 네이티브 브릿지(`window.WorshipNative`)가 있으면 상태바/내비게이션바 아이콘 색도 함께 맞춥니다.
 * React가 관리하는 `<meta>` 노드를 제거하지 않고 속성만 갱신해 하이드레이션 충돌을 피합니다.
 */
export function syncBrowserThemeColor(mode: AppThemeMode): void {
    if (typeof document === 'undefined') return;
    const color = themeColorFor(mode);
    const metas = Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'));

    if (metas.length === 0) {
        const meta = document.createElement('meta');
        meta.name = 'theme-color';
        meta.content = color;
        document.head.appendChild(meta);
    } else {
        for (const meta of metas) {
            if (meta.hasAttribute('media')) meta.removeAttribute('media');
            if (meta.content !== color) meta.content = color;
        }
    }

    try {
        const nativeBridge = (window as unknown as { WorshipNative?: { setTheme?: (theme: string) => void } }).WorshipNative;
        nativeBridge?.setTheme?.(mode);
    } catch {
        // 웹 브라우저에서는 네이티브 브릿지가 없으므로 무시합니다.
    }
}
