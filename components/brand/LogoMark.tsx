import { cn } from '@/lib/utils';

/** public/brand/worship-together.svg와 같은 심벌입니다. 작은 헤더에서는 곡선과 빛을 조금 키웁니다. */
export default function LogoMark({ className, bold = false, title }: { className?: string; bold?: boolean; title?: string }) {
    return (
        <svg viewBox="0 0 64 64" className={cn('shrink-0', className)} role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
            <rect width="64" height="64" rx="14.5" fill="#153E3B" />
            <g transform={bold ? 'translate(-1 -1) scale(1.03125)' : undefined}>
                <path fill="#9EC7B5" d="M32 23.5C29.61 23.5 27.86 28.27 24.75 34.62C23.9 36.36 23.28 37.14 22.39 37.14C21.2 37.14 20.51 35.36 18.25 30.63C16.17 26.27 14.81 23.04 11.37 22.22C8.78 21.61 7.09 23.15 8.7 25.31C11.99 29.72 13.58 33.54 15.44 37.76C17.71 42.92 19.44 46.88 22.39 46.88C25.84 46.88 26.9 42.15 32 32.67Z" />
                <path fill="#FFFFFF" d="M32 23.5C34.39 23.5 36.14 28.27 39.25 34.62C40.1 36.36 40.72 37.14 41.61 37.14C42.8 37.14 43.49 35.36 45.75 30.63C47.83 26.27 49.19 23.04 52.63 22.22C55.22 21.61 56.91 23.15 55.3 25.31C52.01 29.72 50.42 33.54 48.56 37.76C46.29 42.92 44.56 46.88 41.61 46.88C38.16 46.88 37.1 42.15 32 32.67Z" />
                <path fill="#FFFFFF" d="M31.74 9.98Q32 9.06 32.26 9.98C32.9 13.1 33.4 13.91 36.29 14.62Q37.1 14.86 36.29 15.1C33.4 15.81 32.9 16.62 32.26 19.74Q32 20.66 31.74 19.74C31.1 16.62 30.6 15.81 27.71 15.1Q26.9 14.86 27.71 14.62C30.6 13.91 31.1 13.1 31.74 9.98Z" />
            </g>
        </svg>
    );
}
