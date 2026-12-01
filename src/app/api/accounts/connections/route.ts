import { errorResponse, requireAccount, requirePermission, RequestError } from '@/server/auth';
import { ROLES } from '@/types/permissions';
import type { RelationalSnapshot } from '@/types/persistence';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { client, context } = await requireAccount(request);
    requirePermission(context, 'user.manage');
    if (context.role !== ROLES.IT || !context.grants.some(grant => !grant.site_id && !grant.group_id && !grant.academic_year_id)) {
      throw new RequestError(403, 'Consultation réservée au support informatique global.');
    }
    const snapshot = await client.rpc('escen_backend_snapshot');
    if (snapshot.error) throw new RequestError(503, 'Annuaire temporairement indisponible.');
    const accounts = (snapshot.data as RelationalSnapshot).tables.accounts;
    const accountIds = new Map(accounts.filter(row => !row.archived_at && row.auth_user_id)
      .map(row => [String(row.auth_user_id), row.id]));
    const connections: Record<string, string | null> = {};
    let page = 1;
    while (page) {
      const { data, error } = await client.auth.admin.listUsers({ page, perPage: 200 });
      if (error) throw new RequestError(503, 'Les dernières connexions sont temporairement indisponibles.');
      for (const user of data.users) {
        const accountId = accountIds.get(user.id);
        if (accountId) connections[accountId] = user.last_sign_in_at ?? null;
      }
      page = data.nextPage ?? 0;
    }
    return Response.json(connections, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return errorResponse(error); }
}
