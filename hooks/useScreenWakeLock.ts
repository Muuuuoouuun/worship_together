'use client';

import { useCallback, useState, useSyncExternalStore } from 'react';

export type WakeLockStatus = 'idle' | 'active' | 'unsupported' | 'error';

type Lock = Pick<WakeLockSentinel, 'released' | 'release'> & {
    addEventListener(type: 'release', handler: () => void): void;
    removeEventListener(type: 'release', handler: () => void): void;
};

const unsupported = () => false;
const supported = () => typeof navigator !== 'undefined' && typeof navigator.wakeLock?.request === 'function';
const noSubscription = () => () => {};
const idle = (): WakeLockStatus => 'idle';

/** One owner for this screen. A late permission response must not keep a closed screen awake. */
export function screenWakeLock(request: () => Promise<Lock>, page: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>) {
    let status: WakeLockStatus = 'idle';
    const listeners = new Set<() => void>();
    const change = (next: WakeLockStatus) => {
        status = next;
        listeners.forEach(listener => listener());
    };
    let stop: (() => void) | undefined;

    function start() {
        let disposed = false;
        let requesting = false;
        let lock: Lock | undefined;
        function released() {
            lock?.removeEventListener('release', released);
            lock = undefined;
            change('idle');
        }
        async function acquire() {
            if (disposed || requesting || page.visibilityState !== 'visible' || (lock && !lock.released)) return;
            requesting = true;
            try {
                const result = await request();
                if (disposed || page.visibilityState !== 'visible') {
                    await result.release();
                    return;
                }
                lock?.removeEventListener('release', released);
                lock = result;
                if (lock.released) return released();
                lock.addEventListener('release', released);
                change('active');
            } catch {
                if (!disposed) change('error');
            } finally {
                requesting = false;
            }
        }
        page.addEventListener('visibilitychange', acquire);
        void acquire();
        return () => {
            disposed = true;
            page.removeEventListener('visibilitychange', acquire);
            lock?.removeEventListener('release', released);
            if (lock && !lock.released) void lock.release().catch(() => {});
            status = 'idle';
        };
    }

    return {
        snapshot: () => status,
        subscribe(listener: () => void) {
            listeners.add(listener);
            if (listeners.size === 1) stop = start();
            return () => {
                listeners.delete(listener);
                if (!listeners.size) {
                    stop?.();
                    stop = undefined;
                }
            };
        },
    };
}

export function useScreenWakeLock(initialEnabled = true) {
    const [enabled, setEnabled] = useState(initialEnabled);
    const isSupported = useSyncExternalStore(noSubscription, supported, unsupported);
    const [lock] = useState(() => typeof document === 'undefined' ? null :
        screenWakeLock(() => navigator.wakeLock.request('screen'), document));
    const active = enabled && isSupported ? lock : null;
    const snapshot = useSyncExternalStore(active?.subscribe ?? noSubscription, active?.snapshot ?? idle, idle);
    const status = isSupported ? snapshot : 'unsupported';
    const enable = useCallback(() => setEnabled(true), []);
    const disable = useCallback(() => setEnabled(false), []);
    const toggle = useCallback(() => setEnabled(previous => !previous), []);
    return { isSupported, isActive: status === 'active', status, enabled, enable, disable, toggle };
}
