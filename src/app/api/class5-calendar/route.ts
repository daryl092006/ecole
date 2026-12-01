import { timingSafeEqual } from 'node:crypto';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { reconcileClass5Calendar } from '@/server/class5Calendar';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const supplied = Buffer.from(request.headers.get('authorization') || '');
  const expected = Buffer.from('Bearer ' + secret);
  if (!secret || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return new Response(null, { status: 401 });
  const { data, error } = await getSupabaseServerClient().rpc('escen_backend_snapshot');
  if (error || !Array.isArray(data?.tables?.sessions)) return Response.json({ error: 'Planning indisponible.' }, { status: 503 });
  try {
    return Response.json(await reconcileClass5Calendar(data), { headers: { 'Cache-Control': 'no-store' } });
  } catch (cause) {
    console.error('Synchronisation du calendrier Class5', cause instanceof Error ? cause.message : 'Erreur Microsoft');
    return Response.json({ error: 'Synchronisation Class5 incomplète.' }, { status: 503 });
  }
}
