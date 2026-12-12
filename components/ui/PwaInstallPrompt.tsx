'use client';

import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { Download, Share, X } from 'lucide-react';
import LogoMark from '@/components/brand/LogoMark';
import { isIOS, isNativeApp, isStandalonePWA } from '@/lib/platform';

interface BeforeInstallPromptEvent extends Event {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const emptySubscribe = () => () => {};
const DISMISSED_KEY = 'worship_pwa_prompt_dismissed';
const DISMISS_DURATION = 7 * 24 * 60 * 60 * 1000;

// 모바일: 하단 내비(4rem) 위로 띄우고, 라이브 미니바(4.25rem 위, 약 3.75rem 높이)가 떠 있으면 그 위로 올립니다.
// 팀 준비 알림 배지(PlanningInboxBadge: 모바일 5rem · 미니바 있으면 9.5rem 위, 데스크톱 1.5rem 위, 높이 2.75rem)가
// 떠 있으면 같은 자리를 쓰므로 배지 위로 한 칸 더 올립니다 (배지가 배너의 설치 · 닫기를 가리지 않게).
// 데스크톱: 사이드바(16rem) 옆 본문 왼쪽 아래. 모달(z-50)보다 낮은 z-30.
const BANNER_POSITION =
    "fixed z-30 inset-x-4 mx-auto max-w-md bottom-[calc(4rem+env(safe-area-inset-bottom)+0.75rem)] " +
    "max-lg:[body:has(aside[aria-label='라이브_예배_빠른_실행_바'])_&]:bottom-[calc(env(safe-area-inset-bottom)+8.75rem)] " +
    "max-lg:[body:has(aside[aria-label='팀_준비_알림'])_&]:bottom-[calc(env(safe-area-inset-bottom)+8.5rem)] " +
    "max-lg:[body:has(aside[aria-label='팀_준비_알림']):has(aside[aria-label='라이브_예배_빠른_실행_바'])_&]:bottom-[calc(env(safe-area-inset-bottom)+13rem)] " +
    "lg:bottom-6 lg:left-[calc(16rem+1.5rem)] lg:right-auto lg:inset-x-auto lg:mx-0 lg:max-w-sm " +
    "lg:[body:has(aside[aria-label='팀_준비_알림'])_&]:bottom-20 " +
    "animate-in slide-in-from-bottom duration-300";

function recentlyDismissed(): boolean {
    try {
        const elapsed = Date.now() - Number(localStorage.getItem(DISMISSED_KEY));
        return elapsed >= 0 && elapsed < DISMISS_DURATION;
    } catch {
        return false;
    }
}

function checkIosEligibility(): boolean {
    return typeof window !== 'undefined' && isIOS() && !isStandalonePWA() && !isNativeApp() && !recentlyDismissed();
}

function rememberDismissal() {
    try { localStorage.setItem(DISMISSED_KEY, Date.now().toString()); } catch { /* 이번 방문에만 숨김 */ }
}

// The browser issues one install event. Both layouts share that event and its dismissal.
const InstallContext = createContext<{ install: () => void; dismiss: () => void } | null>(null);

export function DesktopInstall() {
    const actions = useContext(InstallContext);
    if (!actions) return null;
    return <div className="mx-4 mb-3 flex items-center gap-1 rounded-2xl bg-brand/5 p-1 text-brand">
        <button type="button" className="flex min-h-11 flex-1 items-center gap-2.5 rounded-xl px-3 text-sm font-semibold hover:bg-brand/10" onClick={actions.install}>
            <Download size={17} aria-hidden="true" /> 앱 설치
        </button>
        <button type="button" className="flex size-11 items-center justify-center rounded-xl hover:bg-brand/10" aria-label="설치 제안 닫기" onClick={actions.dismiss}>
            <X size={16} aria-hidden="true" />
        </button>
    </div>;
}

export default function PwaInstallPrompt({ children }: { children: ReactNode }) {
    const pathname = usePathname();
    const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
    const [manuallyDismissed, setManuallyDismissed] = useState(false);

    const isIosEligible = useSyncExternalStore(
        emptySubscribe,
        checkIosEligibility,
        () => false
    );

    useEffect(() => {
        const handleBeforeInstallPrompt = (e: Event) => {
            if (isStandalonePWA() || isNativeApp() || recentlyDismissed()) return;
            e.preventDefault();
            setDeferredPrompt(e as BeforeInstallPromptEvent);
        };
        const handleInstalled = () => {
            setDeferredPrompt(null);
            setManuallyDismissed(true);
        };

        window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
        window.addEventListener('appinstalled', handleInstalled);
        return () => {
            window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
            window.removeEventListener('appinstalled', handleInstalled);
        };
    }, []);

    const handleDismiss = () => {
        setManuallyDismissed(true);
        setDeferredPrompt(null);
        rememberDismissal();
    };

    const handleInstallClick = async () => {
        if (!deferredPrompt) return;
        // 브라우저 설치 창은 취소해도 같은 이벤트로는 다시 열 수 없습니다.
        setDeferredPrompt(null);
        try {
            await deferredPrompt.prompt();
            const choice = await deferredPrompt.userChoice;
            if (choice.outcome === 'dismissed') handleDismiss();
            else setManuallyDismissed(true);
        } catch {
            // 설치 가능 상태가 바뀌면 브라우저가 보내는 다음 이벤트를 기다립니다.
        }
    };

    // 예배 진행과 로그인 · 초대 흐름에서는 조작 버튼을 가리지 않습니다.
    const visible = !manuallyDismissed && !/^\/(session|live|login|auth|invite|welcome)(?:\/|$)/.test(pathname);
    const actions = visible && deferredPrompt ? { install: handleInstallClick, dismiss: handleDismiss } : null;

    return <InstallContext.Provider value={actions}>
        {children}
        {actions && (
            <div className={BANNER_POSITION + " lg:hidden"}>
                <div className="flex items-center justify-between gap-2 rounded-2xl border border-border bg-card p-2 pl-3 shadow-lg">
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                        <LogoMark className="hidden size-9 shrink-0 min-[360px]:block" />
                        <div className="min-w-0">
                            <p className="text-sm font-semibold text-foreground">Worship Together</p>
                            <p className="text-xs text-muted-foreground">홈 화면에 추가하기</p>
                        </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                        <button
                            type="button"
                            onClick={actions.install}
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-brand px-3 py-2 text-sm font-semibold text-brand-foreground hover:opacity-90 active:scale-95 transition"
                        >
                            <Download size={14} aria-hidden="true" />
                            설치
                        </button>
                        <button
                            onClick={handleDismiss}
                            className="flex size-11 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground rounded-lg transition"
                            aria-label="안내 닫기"
                        >
                            <X size={16} />
                        </button>
                    </div>
                </div>
            </div>
        )}
        {visible && !deferredPrompt && isIosEligible && (
            <div className={BANNER_POSITION}>
                <div className="relative rounded-2xl border border-primary/20 bg-background/95 p-4 shadow-2xl backdrop-blur-md">
                    <button
                        onClick={handleDismiss}
                        className="absolute right-2 top-2 flex size-11 items-center justify-center text-muted-foreground hover:text-foreground rounded-lg transition"
                        aria-label="안내 닫기"
                    >
                        <X size={16} />
                    </button>
                    <div className="flex items-start gap-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary mt-0.5">
                            <Share size={18} />
                        </div>
                        <div className="min-w-0 pr-8">
                            <p className="text-sm font-bold text-foreground">아이패드/아이폰 앱으로 추가하기</p>
                            <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                                사파리 하단의 <span className="font-semibold text-foreground">[공유]</span> 버튼을 누르고 <span className="font-semibold text-foreground">[홈 화면에 추가]</span>를 선택하면 보면대용 전체화면 앱으로 사용할 수 있습니다.
                            </p>
                        </div>
                    </div>
                </div>
            </div>
        )}
    </InstallContext.Provider>;
}
