-- 7ChumChon (7ชุมชน) Initial Supabase Schema, RLS, Storage & Realtime
-- Mirrors firestore.rules & storage.rules with 100% Free Tier Postgres + RLS

create extension if not exists pgcrypto;

-- 1. Core tables
create table if not exists public.branches (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  region text generated always as (coalesce(data->>'region', '')) stored,
  updated_at timestamptz not null default now()
);
create index if not exists branches_region_idx on public.branches (region);

create table if not exists public.locks (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  branch_code text generated always as (coalesce(data->>'branchCode', '')) stored,
  region text generated always as (coalesce(data->>'region', '')) stored,
  updated_at timestamptz not null default now()
);
create index if not exists locks_region_idx on public.locks (region);
create index if not exists locks_branch_code_idx on public.locks (branch_code);

create table if not exists public.units (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  branch_code text generated always as (coalesce(data->>'branchCode', '')) stored,
  region text generated always as (coalesce(data->>'region', '')) stored,
  updated_at timestamptz not null default now()
);
create index if not exists units_region_idx on public.units (region);
create index if not exists units_branch_code_idx on public.units (branch_code);

create table if not exists public.plans (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  branch_code text generated always as (coalesce(data->>'branchCode', '')) stored,
  region text generated always as (coalesce(data->>'region', '')) stored,
  updated_at timestamptz not null default now()
);
create index if not exists plans_region_idx on public.plans (region);
create index if not exists plans_branch_code_idx on public.plans (branch_code);

create table if not exists public.partners (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.snapshots (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.app_config (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.reports (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.access_grants (
  id text primary key,
  email text not null default '',
  role text not null default 'viewer',
  regions text[] not null default '{}'::text[],
  is_owner boolean not null default false,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
create index if not exists access_grants_email_idx on public.access_grants (lower(email));

create table if not exists public.integrations (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 2. updated_at trigger
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'branches','locks','units','plans','partners',
    'snapshots','app_config','reports','access_grants','integrations'
  ] loop
    execute format('drop trigger if exists trg_%I_updated_at on public.%I;', t, t);
    execute format('create trigger trg_%I_updated_at before update on public.%I for each row execute function public.touch_updated_at();', t, t);
  end loop;
end;
$$;

-- 3. Security-definer helper functions for RLS (mirrors firestore.rules)
create or replace function public.app_signed_in()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
    and coalesce(auth.jwt()->>'email', '') <> '';
$$;

create or replace function public.app_is_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.app_signed_in()
    and exists (
      select 1 from public.access_grants
      where id = auth.uid()::text and is_owner = true
    );
$$;

create or replace function public.app_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.app_is_owner()
    or (
      public.app_signed_in()
      and exists (
        select 1 from public.access_grants
        where id = auth.uid()::text and role = 'admin'
      )
    );
$$;

create or replace function public.app_role_can(permission text, fallback_role text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  g_role text;
  roles_cfg jsonb;
begin
  if not public.app_signed_in() then
    return false;
  end if;

  select role into g_role
  from public.access_grants
  where id = auth.uid()::text;

  if g_role is null then
    return false;
  end if;

  if g_role = 'admin' then
    return true;
  end if;

  select data into roles_cfg
  from public.app_config
  where id = 'roles';

  if roles_cfg is not null then
    return coalesce((roles_cfg->'matrix'->g_role->>permission)::boolean, false);
  end if;

  return g_role = fallback_role;
end;
$$;

create or replace function public.app_permitted()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.app_is_owner()
    or public.app_role_can('view', 'viewer')
    or (
      not exists (select 1 from public.app_config where id = 'roles')
      and exists (
        select 1 from public.access_grants
        where id = auth.uid()::text and role = 'editor'
      )
    );
$$;

create or replace function public.app_can_edit()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.app_is_owner() or public.app_role_can('edit', 'editor');
$$;

create or replace function public.app_can_manage()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.app_is_owner() or public.app_role_can('manage', 'admin');
$$;

create or replace function public.app_region_allowed(target_region text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.app_is_owner()
    or exists (
      select 1 from public.access_grants
      where id = auth.uid()::text
        and (
          role = 'admin'
          or '*' = any(regions)
          or coalesce(target_region, '') = any(regions)
        )
    );
$$;

create or replace function public.app_branch_id(code text)
returns text
language plpgsql
immutable
as $$
declare
  s text := btrim(coalesce(code, ''));
  out_s text := '';
  ch text;
  cp int;
  i int;
begin
  for i in 1..char_length(s) loop
    ch := substr(s, i, 1);
    if ch ~ '^[A-Za-z0-9_\-.~:@+]$' then
      out_s := out_s || ch;
    else
      cp := ascii(ch);
      out_s := out_s || '_' || to_hex(cp) || '_';
    end if;
  end loop;
  return left(out_s, 150);
end;
$$;

create or replace function public.app_valid_scoped_data(payload jsonb)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (payload ? 'branchCode')
    and jsonb_typeof(payload->'branchCode') = 'string'
    and exists (
      select 1 from public.branches b
      where (b.id = payload->>'branchCode' or b.id = public.app_branch_id(payload->>'branchCode'))
        and coalesce(b.region, '') = coalesce(payload->>'region', '')
        and public.app_region_allowed(coalesce(payload->>'region', ''))
    );
$$;

-- 4. Enable Row-Level Security on all tables
alter table public.branches enable row level security;
alter table public.locks enable row level security;
alter table public.units enable row level security;
alter table public.plans enable row level security;
alter table public.partners enable row level security;
alter table public.snapshots enable row level security;
alter table public.app_config enable row level security;
alter table public.reports enable row level security;
alter table public.access_grants enable row level security;
alter table public.integrations enable row level security;

-- integrations: service_role only (no client policies)
-- reports: admin read only
drop policy if exists "reports_select_admin" on public.reports;
create policy "reports_select_admin" on public.reports
  for select to authenticated
  using (public.app_is_admin());

-- access_grants policies
drop policy if exists "access_select" on public.access_grants;
create policy "access_select" on public.access_grants
  for select to authenticated
  using (public.app_signed_in() and (id = auth.uid()::text or public.app_is_admin()));

drop policy if exists "access_insert" on public.access_grants;
create policy "access_insert" on public.access_grants
  for insert to authenticated
  with check (
    public.app_is_admin()
    and (public.app_is_owner() or (id <> auth.uid()::text and is_owner = false))
  );

drop policy if exists "access_update" on public.access_grants;
create policy "access_update" on public.access_grants
  for update to authenticated
  using (
    public.app_is_admin()
    and (public.app_is_owner() or id <> auth.uid()::text or role = 'admin')
  )
  with check (
    public.app_is_admin()
    and (
      public.app_is_owner()
      or (is_owner = false and (id <> auth.uid()::text or role = 'admin'))
    )
  );

drop policy if exists "access_delete" on public.access_grants;
create policy "access_delete" on public.access_grants
  for delete to authenticated
  using (public.app_is_admin() and (public.app_is_owner() or (id <> auth.uid()::text and is_owner = false)));

-- branches policies
drop policy if exists "branches_select" on public.branches;
create policy "branches_select" on public.branches
  for select to authenticated
  using (public.app_permitted() and public.app_region_allowed(region));

drop policy if exists "branches_insert" on public.branches;
create policy "branches_insert" on public.branches
  for insert to authenticated
  with check (public.app_can_manage() and public.app_region_allowed(coalesce(data->>'region', '')));

drop policy if exists "branches_update" on public.branches;
create policy "branches_update" on public.branches
  for update to authenticated
  using (public.app_can_edit() and public.app_region_allowed(region))
  with check (
    public.app_can_edit()
    and public.app_region_allowed(coalesce(data->>'region', ''))
    and coalesce(data->>'region', '') = region
  );

drop policy if exists "branches_delete" on public.branches;
create policy "branches_delete" on public.branches
  for delete to authenticated
  using (public.app_can_manage() and public.app_region_allowed(region));

-- locks, units, plans policies
do $$
declare
  col text;
begin
  foreach col in array array['locks', 'units', 'plans'] loop
    execute format('drop policy if exists "%1$s_select" on public.%1$s;', col);
    execute format('create policy "%1$s_select" on public.%1$s for select to authenticated using (public.app_permitted() and public.app_region_allowed(region));', col);

    execute format('drop policy if exists "%1$s_insert" on public.%1$s;', col);
    execute format('create policy "%1$s_insert" on public.%1$s for insert to authenticated with check (public.app_can_edit() and public.app_valid_scoped_data(data));', col);

    execute format('drop policy if exists "%1$s_update" on public.%1$s;', col);
    execute format('create policy "%1$s_update" on public.%1$s for update to authenticated using (public.app_can_edit() and public.app_region_allowed(region)) with check (public.app_can_edit() and public.app_valid_scoped_data(data));', col);

    execute format('drop policy if exists "%1$s_delete" on public.%1$s;', col);
    execute format('create policy "%1$s_delete" on public.%1$s for delete to authenticated using (public.app_can_manage() and public.app_valid_scoped_data(data));', col);
  end loop;
end;
$$;

-- partners policies
drop policy if exists "partners_select" on public.partners;
create policy "partners_select" on public.partners
  for select to authenticated using (public.app_permitted());

drop policy if exists "partners_insert" on public.partners;
create policy "partners_insert" on public.partners
  for insert to authenticated with check (public.app_can_edit());

drop policy if exists "partners_update" on public.partners;
create policy "partners_update" on public.partners
  for update to authenticated using (public.app_can_edit()) with check (public.app_can_edit());

drop policy if exists "partners_delete" on public.partners;
create policy "partners_delete" on public.partners
  for delete to authenticated using (public.app_can_manage());

-- app_config policies
drop policy if exists "app_config_select" on public.app_config;
create policy "app_config_select" on public.app_config
  for select to authenticated using (public.app_permitted());

drop policy if exists "app_config_insert" on public.app_config;
create policy "app_config_insert" on public.app_config
  for insert to authenticated
  with check (public.app_is_admin() or (id <> 'roles' and public.app_can_manage()));

drop policy if exists "app_config_update" on public.app_config;
create policy "app_config_update" on public.app_config
  for update to authenticated
  using (public.app_is_admin() or (id <> 'roles' and public.app_can_manage()))
  with check (public.app_is_admin() or (id <> 'roles' and public.app_can_manage()));

drop policy if exists "app_config_delete" on public.app_config;
create policy "app_config_delete" on public.app_config
  for delete to authenticated
  using (public.app_is_admin() or (id <> 'roles' and public.app_can_manage()));

-- snapshots policies
drop policy if exists "snapshots_select" on public.snapshots;
create policy "snapshots_select" on public.snapshots
  for select to authenticated using (public.app_permitted());

drop policy if exists "snapshots_insert" on public.snapshots;
create policy "snapshots_insert" on public.snapshots
  for insert to authenticated with check (public.app_can_edit());

drop policy if exists "snapshots_update" on public.snapshots;
create policy "snapshots_update" on public.snapshots
  for update to authenticated using (public.app_can_manage()) with check (public.app_can_manage());

drop policy if exists "snapshots_delete" on public.snapshots;
create policy "snapshots_delete" on public.snapshots
  for delete to authenticated using (public.app_can_manage());

-- 5. Bootstrap Owner Helper (run once in SQL Editor after owner logs in)
create or replace function public.bootstrap_owner(owner_email text)
returns text
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  target_uid uuid;
  target_email text;
begin
  select id, email into target_uid, target_email
  from auth.users
  where lower(email) = lower(btrim(owner_email))
  limit 1;

  if target_uid is null then
    raise exception 'User with email % has not signed in yet. Please sign in once first.', owner_email;
  end if;

  insert into public.access_grants (id, email, role, regions, is_owner, data)
  values (
    target_uid::text,
    lower(target_email),
    'admin',
    array['*'],
    true,
    jsonb_build_object(
      'uid', target_uid::text,
      'email', lower(target_email),
      'role', 'admin',
      'regions', jsonb_build_array('*'),
      'owner', true
    )
  )
  on conflict (id) do update set
    email = excluded.email,
    role = 'admin',
    regions = array['*'],
    is_owner = true,
    data = excluded.data;

  return 'Owner granted to ' || lower(target_email) || ' (' || target_uid::text || ')';
end;
$$;

-- 6. Storage bucket & policies (private bucket 'assets')
insert into storage.buckets (id, name, public)
values ('assets', 'assets', false)
on conflict (id) do nothing;

drop policy if exists "assets_select" on storage.objects;
create policy "assets_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'assets' and public.app_permitted());

drop policy if exists "assets_insert" on storage.objects;
create policy "assets_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'assets' and public.app_can_edit());

drop policy if exists "assets_update" on storage.objects;
create policy "assets_update" on storage.objects
  for update to authenticated
  using (bucket_id = 'assets' and public.app_can_edit())
  with check (bucket_id = 'assets' and public.app_can_edit());

drop policy if exists "assets_delete" on storage.objects;
create policy "assets_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'assets' and public.app_can_manage());

-- 7. Realtime publication
do $$
declare
  t text;
begin
  foreach t in array array[
    'branches','locks','units','plans','partners','snapshots','app_config','access_grants'
  ] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I;', t);
    end if;
  end loop;
end;
$$;
