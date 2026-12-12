import type { Metadata } from 'next';
import CommunityRoutePage from '@/components/community/CommunityRoutePage';

export const metadata: Metadata = { title: '섬김', robots: { index: false, follow: false } };

export default async function Page({ searchParams }: PageProps<'/serve'>) {
    const { team } = await searchParams;
    return <CommunityRoutePage kind="service" teamId={typeof team === 'string' ? team : undefined} />;
}
