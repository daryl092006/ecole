import { timingSafeEqual } from 'node:crypto';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { reconcileTeamsRecordings } from '@/server/reconcileTeamsRecordings';
import { COURSE_TEAMS_ORGANIZER, getGraphAccessToken } from '@/services/microsoftGraphService';
import { readTeamsRecordingDirectory } from '@/services/teamsRecordingDirectory';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const supplied = Buffer.from(request.headers.get('authorization') || '');
  const expected = Buffer.from('Bearer ' + secret);
  if (!secret || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return new Response(null, { status: 401 });
  try {
    const client = getSupabaseServerClient();
    const { data, error } = await client.rpc('escen_backend_snapshot');
    if (error || !Array.isArray(data?.tables?.sessions)) throw new Error('Planning indisponible');
    const tenant = process.env.AZURE_TENANT_ID;
    const token = await getGraphAccessToken();
    if (!tenant || !token) throw new Error('Connexion Microsoft indisponible');
    const files = await readTeamsRecordingDirectory(token, COURSE_TEAMS_ORGANIZER);
    const stats = await reconcileTeamsRecordings(data.tables.sessions, files, tenant, async (session, url) => {
      const result = await client.rpc('escen_attach_teams_recording', {
        p_session_id: session.id, p_meeting_id: session.meeting_id, p_starts_at: session.starts_at,
        p_ends_at: session.ends_at, p_url: url,
      });
      if (result.error) throw new Error('Rattachement refusé');
      return result.data;
    });
    return Response.json(stats, { status: stats.failed ? 503 : 200, headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ error: 'Synchronisation des enregistrements indisponible.' }, { status: 503 });
  }
}
