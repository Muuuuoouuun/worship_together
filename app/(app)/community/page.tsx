import type { Metadata } from 'next';
import CommunityRoutePage from '@/components/community/CommunityRoutePage';

export const metadata: Metadata = { title: '팀 커뮤니티', robots: { index: false, follow: false } };

export default async function Page({ searchParams }: PageProps<'/community'>) {
    const { team } = await searchParams;
    return <CommunityRoutePage kind="reflection" teamId={typeof team === 'string' ? team : undefined} />;
}
