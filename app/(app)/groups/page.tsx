import type { Metadata } from 'next';
import CommunityRoutePage from '@/components/community/CommunityRoutePage';

export const metadata: Metadata = { title: '그룹', robots: { index: false, follow: false } };

export default async function Page({ searchParams }: PageProps<'/groups'>) {
    const { team } = await searchParams;
    return <CommunityRoutePage kind="group" teamId={typeof team === 'string' ? team : undefined} />;
}
