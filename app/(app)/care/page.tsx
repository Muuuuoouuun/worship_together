import type { Metadata } from 'next';
import CommunityRoutePage from '@/components/community/CommunityRoutePage';

export const metadata: Metadata = { title: '케어', robots: { index: false, follow: false } };

export default async function Page({ searchParams }: PageProps<'/care'>) {
    const { team } = await searchParams;
    return <CommunityRoutePage kind="care" teamId={typeof team === 'string' ? team : undefined} />;
}
