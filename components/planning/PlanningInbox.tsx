import { Suspense } from 'react';
import { getViewer } from '@/lib/server/viewer';
import PlanningInboxBadge from './PlanningInboxBadge';

export default async function PlanningInbox() {
    const viewer = await getViewer();
    return viewer ? <Suspense fallback={null}><PlanningInboxBadge key={`${viewer.user.id}:${viewer.team?.id}`} /></Suspense> : null;
}
