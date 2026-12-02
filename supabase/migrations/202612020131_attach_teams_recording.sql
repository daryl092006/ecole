begin;

create function public.escen_attach_teams_recording(
  p_session_id uuid, p_meeting_id text,
  p_starts_at timestamptz, p_ends_at timestamptz, p_url text
) returns text
language plpgsql security definer set search_path = pg_catalog as $$
declare
  actor constant uuid := '08e30f56-efb1-4da8-92cb-a1c17b899597';
  motif constant text := 'Rattachement automatique de l’enregistrement Teams';
  previous_actor text := current_setting('escen.actor_id', true);
  s escen.sessions%rowtype;
  inserted_count integer;
begin
  if p_url is null or length(p_url) > 2048
     or p_url !~ '^https://[a-zA-Z0-9-]+[.]sharepoint[.]com/[^[:space:]]+$' then
    raise exception 'Lien SharePoint invalide' using errcode = '22023';
  end if;

  perform 1 from escen_private.portal_revision where singleton for update;
  select * into s from escen.sessions where id = p_session_id for update;
  if not found or s.mode <> 'EN_LIGNE' or s.status in ('ANNULE','REPORTE')
     or s.meeting_id is null or s.meeting_id like 'teams-%'
     or s.meeting_id is distinct from p_meeting_id
     or s.starts_at is distinct from p_starts_at or s.ends_at is distinct from p_ends_at
     or s.ends_at > now() then
    return 'seance_ineligible';
  end if;

  if (s.recording_url is not null and s.recording_url <> p_url)
     or exists (select 1 from escen.course_resources r where r.session_id = s.id
       and r.kind = 'ENREGISTREMENT' and r.archived_at is null
       and r.resource_url is distinct from p_url) then
    return 'enregistrement_existant';
  end if;

  perform set_config('escen.actor_id', actor::text, true);
  if s.recording_url is null then
    update escen.sessions set recording_url = p_url, recording_synced_at = now(),
      reason = motif where id = s.id;
  end if;

  with participants as (
    select s.assignment_id as assignment_id
    union
    select p.assignment_id from escen.session_participants p
      where p.session_id = s.id and p.active
  )
  insert into escen.course_resources (
    academic_year_id, offering_id, group_id, component_id, assignment_id,
    session_id, title, kind, resource_url, uploaded_by, reason
  )
  select o.academic_year_id, a.offering_id, a.group_id, a.component_id, a.id,
    s.id, 'Enregistrement du ' || to_char(s.starts_at at time zone 'Africa/Lome','DD/MM/YYYY HH24:MI'),
    'ENREGISTREMENT', p_url, actor, motif
  from participants p join escen.teaching_assignments a on a.id = p.assignment_id
  join escen.academic_offerings o on o.id = a.offering_id
  where not exists (select 1 from escen.course_resources r
    where r.session_id = s.id and r.assignment_id = a.id
      and r.kind = 'ENREGISTREMENT' and r.archived_at is null);
  get diagnostics inserted_count = row_count;

  if s.recording_url is null or inserted_count > 0 then
    update escen_private.portal_revision set revision = revision + 1,
      changed_at = now(), actor_id = actor where singleton;
  end if;
  perform set_config('escen.actor_id', coalesce(previous_actor,''), true);
  if s.recording_url is null or inserted_count > 0 then return 'rattache'; end if;
  return 'deja_rattache';
end $$;

revoke all on function public.escen_attach_teams_recording(uuid,text,timestamptz,timestamptz,text) from public;
do $$ declare role_name text; begin
  foreach role_name in array array['anon','authenticated'] loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('revoke all on function public.escen_attach_teams_recording(uuid,text,timestamptz,timestamptz,text) from %I', role_name);
    end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.escen_attach_teams_recording(uuid,text,timestamptz,timestamptz,text) to service_role;
  end if;
end $$;

commit;
