import { after } from 'next/server';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { reconcileClass5Calendar } from './class5Calendar';

export function scheduleCalendarRefresh() {
  if (process.env.VERCEL_ENV !== 'production') return;
  after(async () => {
    try {
      const { data, error } = await getSupabaseServerClient().rpc('escen_backend_snapshot');
      if (error || !Array.isArray(data?.tables?.sessions)) throw new Error('Planning indisponible.');
      await reconcileClass5Calendar(data);
    } catch (cause) {
      console.error('Calendrier Class5 : reprise lors de la synchronisation quotidienne.', cause instanceof Error ? cause.message : 'Erreur Microsoft');
    }
  });
}
