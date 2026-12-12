import Link from 'next/link';
import { ArrowRight, BookOpen } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';

/** A visible route into the product for people who have never used worship software. */
export default function FirstSteps() {
    return <section aria-labelledby="first-steps-title" className="flex flex-col gap-4 rounded-3xl border border-brand/15 bg-brand/[0.035] p-4 sm:p-6 xl:flex-row xl:items-center xl:justify-between">
        <div>
            <div className="flex items-center gap-2 text-brand"><BookOpen className="size-5" aria-hidden="true" /><h2 id="first-steps-title" className="text-lg font-semibold tracking-tight">처음 오셨나요?</h2></div>
            <p className="mt-2 text-sm leading-6 text-foreground">팀에 참여하면 내 일정과 이번 예배의 곡 순서를 볼 수 있어요.</p>
            <p className="mt-1 text-sm leading-5 text-muted-foreground">둘러보며 연습한 내용은 팀에 공유되지 않아요.</p>
        </div>
        <div className="flex flex-wrap gap-2 xl:shrink-0">
            <Link href="/welcome?step=team" className={buttonVariants({ variant: 'brand', size: 'sm', className: 'min-h-11 max-[359px]:w-full sm:px-4 sm:text-sm' })}>초대받은 팀 참여<ArrowRight aria-hidden="true" /></Link>
            <Link href="/guide" className={buttonVariants({ variant: 'outline', size: 'sm', className: 'min-h-11 max-[359px]:w-full sm:px-4 sm:text-sm' })}>3분 사용 안내 · 연습</Link>
        </div>
    </section>;
}
