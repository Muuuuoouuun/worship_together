import { getTeamRepository } from '@/lib/server/teams';
import { json } from '@/lib/server/api';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Used by the PC launcher and the USB connection check. Never return team data or paths. */
export function GET() {
    try {
        getTeamRepository().database.prepare('SELECT 1 FROM online_teams LIMIT 1').get();
        return json({ app: 'worship-together', status: 'ready' });
    } catch {
        return json({ app: 'worship-together', status: 'unavailable' }, 503);
    }
}
