create table if not exists public.export_audit (
  id bigint generated always as identity primary key,
  exported_at timestamptz not null default clock_timestamp(),
  actor_id uuid not null,
  actor_email text not null,
  actor_name text not null,
  export_kind text not null check (export_kind in (
    'dashboard', 'branch_report', 'store', 'locks', 'lock_details', 'unlocked_business', 'partners'
  )),
  file_name text not null check (char_length(file_name) between 1 and 120)
);

alter table public.export_audit enable row level security;
revoke all on public.export_audit from public, anon, authenticated;
grant select on public.export_audit to authenticated;

drop policy if exists export_audit_read_admin on public.export_audit;
create policy export_audit_read_admin on public.export_audit
  for select to authenticated using ((select public.app_is_admin()));

create or replace function public.record_export(p_kind text, p_file_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  required_permission text;
  grant_row public.access_grants%rowtype;
  role_permissions jsonb;
  overrides jsonb;
  claims jsonb := auth.jwt();
  may_view boolean;
  may_export boolean;
begin
  required_permission := case p_kind
    when 'dashboard' then 'exportDashboard'
    when 'branch_report' then 'exportBranches'
    when 'store' then 'export'
    when 'locks' then 'export'
    when 'lock_details' then 'export'
    when 'unlocked_business' then 'export'
    when 'partners' then 'export'
  end;
  if required_permission is null or nullif(btrim(p_file_name), '') is null then
    raise exception 'Invalid export' using errcode = '22023';
  end if;

  if not public.app_signed_in() then
    raise exception 'Export permission denied' using errcode = '42501';
  end if;
  select * into grant_row from public.access_grants where id = auth.uid()::text;
  if not found then
    raise exception 'Export permission denied' using errcode = '42501';
  end if;

  if not (grant_row.is_owner or grant_row.role = 'admin') then
    if grant_row.role not in ('editor', 'viewer') then
      raise exception 'Export permission denied' using errcode = '42501';
    end if;
    select data->'matrix'->grant_row.role into role_permissions
      from public.app_config where id = 'roles';
    overrides := grant_row.data->'overrides';

    -- Match the frontend's per-user overrides, role settings, and defaults.
    may_view := coalesce(overrides->'view', role_permissions->'view', 'true'::jsonb) = 'true'::jsonb;
    may_export := coalesce(
      overrides->required_permission,
      role_permissions->required_permission,
      to_jsonb(required_permission <> 'export')
    ) = 'true'::jsonb;
    if not may_export or (required_permission <> 'export' and not may_view) then
      raise exception 'Export permission denied' using errcode = '42501';
    end if;
  end if;

  insert into public.export_audit (actor_id, actor_email, actor_name, export_kind, file_name)
  values (
    auth.uid(),
    claims->>'email',
    coalesce(
      nullif(claims->'user_metadata'->>'full_name', ''),
      nullif(claims->'user_metadata'->>'name', ''),
      claims->>'email'
    ),
    p_kind,
    p_file_name
  );
end;
$$;

revoke all on function public.record_export(text, text) from public, anon, authenticated;
grant execute on function public.record_export(text, text) to authenticated;
