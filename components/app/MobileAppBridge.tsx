'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { WifiOff } from 'lucide-react';
import { isImmersiveAppRoute, resolveDeepLinkPath } from '@/lib/routes';
import { syncBrowserThemeColor } from '@/lib/themeColor';
import { reconnectTeamStreams } from '@/lib/teamStream';
import { reconnectUserStreams } from '@/lib/userStream';

function subscribeOnline(onStoreChange: () => void) {
    window.addEventListener('online', onStoreChange);
    window.addEventListener('offline', onStoreChange);
    return () => {
        window.removeEventListener('online', onStoreChange);
        window.removeEventListener('offline', onStoreChange);
    };
}

function getOnlineSnapshot() {
    return typeof navigator === 'undefined' ? true : navigator.onLine;
}

declare global {
    interface Window {
        __worshipHandleDeepLink?: (rawUrl: string) => boolean;
    }
}

/**
 * 모바일 웹 · PWA · Capacitor Android 네이티브 셸의 공통 브릿지.
 * - 다크/라이트 테마와 모바일 상태바(meta theme-color 및 Android 네이티브 바) 색상을 맞춥니다.
 * - Capacitor 딥링크(`com.worshiptogether.app://open/...`)와 앱 복귀 이벤트를 안전하게 라우팅·재연결합니다.
 * - 오프라인 상태에서는 예배 무대 화면을 제외한 화면에서 방해되지 않는 연결 안내를 띄웁니다.
 */
export default function MobileAppBridge() {
    const router = useRouter();
    const pathname = usePathname();
    const online = useSyncExternalStore(subscribeOnline, getOnlineSnapshot, () => true);

    // 테마 상태와 상태바 색상을 동기화 (초기 진입 + html.dark 변경 + Next.js head 메타 삽입 감지)
    useEffect(() => {
        const apply = () => {
            syncBrowserThemeColor(document.documentElement.classList.contains('dark') ? 'dark' : 'light');
        };
        apply();
        const rootObserver = new MutationObserver(apply);
        rootObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
        const headObserver = new MutationObserver((records) => {
            if (records.some((record) => Array.from(record.addedNodes).some((node) => node instanceof HTMLMetaElement && node.name === 'theme-color'))) {
                apply();
            }
        });
        headObserver.observe(document.head, { childList: true });
        return () => {
            rootObserver.disconnect();
            headObserver.disconnect();
        };
    }, []);

    // Capacitor Android 딥링크 및 네이티브 앱 복귀 브릿지
    useEffect(() => {
        const handleDeepLink = (rawUrl: string): boolean => {
            const target = resolveDeepLinkPath(rawUrl, window.location.origin);
            if (!target) return false;
            router.push(target);
            return true;
        };

        const onDeepLinkEvent = (event: Event) => {
            const detail = (event as CustomEvent<{ url?: string } | string>).detail;
            const rawUrl = typeof detail === 'string' ? detail : detail?.url;
            if (typeof rawUrl === 'string') handleDeepLink(rawUrl);
        };

        const onNativeResume = () => {
            reconnectTeamStreams();
            reconnectUserStreams(true);
        };

        window.__worshipHandleDeepLink = handleDeepLink;
        window.addEventListener('worship:native-deeplink', onDeepLinkEvent);
        window.addEventListener('worship:native-resume', onNativeResume);

        return () => {
            if (window.__worshipHandleDeepLink === handleDeepLink) {
                delete window.__worshipHandleDeepLink;
            }
            window.removeEventListener('worship:native-deeplink', onDeepLinkEvent);
            window.removeEventListener('worship:native-resume', onNativeResume);
        };
    }, [router]);

    // 예배 무대(/live, /session)는 자체 연결 배너가 있으므로 중복 표시하지 않습니다.
    if (online || isImmersiveAppRoute(pathname)) {
        return null;
    }

    return (
        <div
            role="status"
            aria-live="polite"
            className="pointer-events-none fixed inset-x-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-50 flex justify-center lg:bottom-6"
        >
            <div className="pointer-events-auto inline-flex items-center gap-2 rounded-full bg-foreground px-4 py-2 text-xs font-semibold text-background shadow-lg">
                <WifiOff className="size-3.5 shrink-0" aria-hidden="true" />
                <span>오프라인 상태예요 · 연결되면 자동으로 맞춰요</span>
            </div>
        </div>
    );
}
