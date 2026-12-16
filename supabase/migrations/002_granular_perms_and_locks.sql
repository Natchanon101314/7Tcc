-- 7ChumChon (7ชุมชน) Granular Permissions, Per-User Overrides & Atomic change_locks RPC
-- Matches 7CC2 frontend permissions: view, shop, loc, lock, partner, biz, manage, export, perms

-- 1. Granular permission resolver (supports per-user overrides & backward-compatible 'edit' fallback)
create or replace function public.app_user_can(permission text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  g_role text;
  g_is_owner boolean;
  g_data jsonb;
  roles_cfg jsonb;
  ov jsonb;
  mat jsonb;
begin
  if not public.app_signed_in() then
    return false;
  end if;

  select role, is_owner, data
  into g_role, g_is_owner, g_data
  from public.access_grants
  where id = auth.uid()::text;

  if g_role is null then
    return false;
  end if;

  if g_is_owner or g_role = 'admin' then
    return true;
  end if;

  -- Per-user overrides apply to the 5 granular edit permissions
  if permission = any(array['shop', 'loc', 'lock', 'partner', 'biz']) then
    ov := g_data->'overrides';
    if ov is not null and jsonb_typeof(ov->permission) = 'boolean' then
      return (ov->>permission)::boolean;
    end if;
  end if;

  select data into roles_cfg
  from public.app_config
  where id = 'roles';

  if roles_cfg is not null then
    mat := roles_cfg->'matrix'->g_role;
    if mat is not null then
      if jsonb_typeof(mat->permission) = 'boolean' then
        return (mat->>permission)::boolean;
      end if;
      -- Backward compatibility: if granular key not yet saved, fall back to legacy 'edit'
      if permission = any(array['shop', 'loc', 'lock', 'partner', 'biz'])
         and jsonb_typeof(mat->'edit') = 'boolean' then
        return (mat->>'edit')::boolean;
      end if;
    end if;
    return false;
  end if;

  -- Default role fallback before app_config.roles exists
  if permission = 'view' then
    return g_role in ('viewer', 'editor');
  end if;
  if permission = any(array['shop', 'loc', 'lock', 'partner', 'biz', 'edit']) then
    return g_role = 'editor';
  end if;
  return false;
end;
$$;

-- Update app_role_can to delegate to app_user_can so existing callers stay consistent
create or replace function public.app_role_can(permission text, fallback_role text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.app_user_can(permission);
$$;

-- Update app_can_edit to allow any granular edit permission (or legacy 'edit')
create or replace function public.app_can_edit()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.app_is_owner()
    or public.app_user_can('shop')
    or public.app_user_can('loc')
    or public.app_user_can('lock')
    or public.app_user_can('partner')
    or public.app_user_can('biz')
    or public.app_user_can('edit');
$$;

-- 2. Update RLS policies to enforce granular permissions & allow scoped deletion by authorized editors

-- branches: update allowed for shop, loc, biz, or manage within allowed region
drop policy if exists "branches_update" on public.branches;
create policy "branches_update" on public.branches
  for update to authenticated
  using (
    (
      public.app_user_can('shop')
      or public.app_user_can('loc')
      or public.app_user_can('biz')
      or public.app_can_manage()
    )
    and public.app_region_allowed(region)
  )
  with check (
    (
      public.app_user_can('shop')
      or public.app_user_can('loc')
      or public.app_user_can('biz')
      or public.app_can_manage()
    )
    and public.app_region_allowed(coalesce(data->>'region', ''))
    and coalesce(data->>'region', '') = region
  );

-- locks: lock permission (or manage for delete) + valid scoped branch/region
drop policy if exists "locks_insert" on public.locks;
create policy "locks_insert" on public.locks
  for insert to authenticated
  with check (public.app_user_can('lock') and public.app_valid_scoped_data(data));

drop policy if exists "locks_update" on public.locks;
create policy "locks_update" on public.locks
  for update to authenticated
  using (public.app_user_can('lock') and public.app_region_allowed(region))
  with check (public.app_user_can('lock') and public.app_valid_scoped_data(data));

drop policy if exists "locks_delete" on public.locks;
create policy "locks_delete" on public.locks
  for delete to authenticated
  using ((public.app_user_can('lock') or public.app_can_manage()) and public.app_valid_scoped_data(data));

-- units: biz permission (or manage for delete) + valid scoped branch/region
drop policy if exists "units_insert" on public.units;
create policy "units_insert" on public.units
  for insert to authenticated
  with check (public.app_user_can('biz') and public.app_valid_scoped_data(data));

drop policy if exists "units_update" on public.units;
create policy "units_update" on public.units
  for update to authenticated
  using (public.app_user_can('biz') and public.app_region_allowed(region))
  with check (public.app_user_can('biz') and public.app_valid_scoped_data(data));

drop policy if exists "units_delete" on public.units;
create policy "units_delete" on public.units
  for delete to authenticated
  using ((public.app_user_can('biz') or public.app_can_manage()) and public.app_valid_scoped_data(data));

-- plans: shop permission (or manage for delete) + valid scoped branch/region
drop policy if exists "plans_insert" on public.plans;
create policy "plans_insert" on public.plans
  for insert to authenticated
  with check (public.app_user_can('shop') and public.app_valid_scoped_data(data));

drop policy if exists "plans_update" on public.plans;
create policy "plans_update" on public.plans
  for update to authenticated
  using (public.app_user_can('shop') and public.app_region_allowed(region))
  with check (public.app_user_can('shop') and public.app_valid_scoped_data(data));

drop policy if exists "plans_delete" on public.plans;
create policy "plans_delete" on public.plans
  for delete to authenticated
  using ((public.app_user_can('shop') or public.app_can_manage()) and public.app_valid_scoped_data(data));

-- partners: partner permission (or manage for delete)
drop policy if exists "partners_insert" on public.partners;
create policy "partners_insert" on public.partners
  for insert to authenticated
  with check (public.app_user_can('partner'));

drop policy if exists "partners_update" on public.partners;
create policy "partners_update" on public.partners
  for update to authenticated
  using (public.app_user_can('partner'))
  with check (public.app_user_can('partner'));

drop policy if exists "partners_delete" on public.partners;
create policy "partners_delete" on public.partners
  for delete to authenticated
  using (public.app_user_can('partner') or public.app_can_manage());

-- storage.objects ('assets'): shop (branch plans) or biz (unit photos) or manage
drop policy if exists "assets_insert" on storage.objects;
create policy "assets_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'assets'
    and (public.app_user_can('shop') or public.app_user_can('biz') or public.app_can_manage())
  );

drop policy if exists "assets_update" on storage.objects;
create policy "assets_update" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'assets'
    and (public.app_user_can('shop') or public.app_user_can('biz') or public.app_can_manage())
  )
  with check (
    bucket_id = 'assets'
    and (public.app_user_can('shop') or public.app_user_can('biz') or public.app_can_manage())
  );

drop policy if exists "assets_delete" on storage.objects;
create policy "assets_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'assets'
    and (public.app_user_can('shop') or public.app_user_can('biz') or public.app_can_manage())
  );

-- 3. Atomic RPC for decrementing/deleting locks (mirrors IndexedDB changeLocks)
create or replace function public.change_locks(changes jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  item jsonb;
  lock_id text;
  new_count integer;
  cur_data jsonb;
  cur_region text;
begin
  if not public.app_user_can('lock') then
    raise exception 'permission-denied: ไม่มีสิทธิ์แก้ไขหรือลบล็อค' using errcode = '42501';
  end if;

  if changes is null or jsonb_typeof(changes) <> 'array' or jsonb_array_length(changes) = 0 then
    raise exception 'invalid-argument: รายการเปลี่ยนแปลงล็อคไม่ถูกต้อง' using errcode = '22023';
  end if;

  for item in select * from jsonb_array_elements(changes) loop
    lock_id := coalesce(item->>'id', '');
    if lock_id = '' then
      raise exception 'invalid-argument: ไม่พบรหัสล็อค' using errcode = '22023';
    end if;

    if (item->'count') is null or jsonb_typeof(item->'count') <> 'number' then
      raise exception 'invalid-argument: จำนวนล็อคไม่ถูกต้อง' using errcode = '22023';
    end if;
    new_count := (item->>'count')::integer;
    if new_count < 0 then
      raise exception 'invalid-argument: จำนวนล็อคต้องไม่ติดลบ' using errcode = '22023';
    end if;

    select data, region
    into cur_data, cur_region
    from public.locks
    where id = lock_id
    for update;

    if not found then
      raise exception 'not-found: ไม่พบล็อค' using errcode = 'P0002';
    end if;

    if not public.app_region_allowed(cur_region) then
      raise exception 'permission-denied: ไม่มีสิทธิ์จัดการสาขาในภาคนี้' using errcode = '42501';
    end if;

    if new_count = 0 then
      delete from public.locks where id = lock_id;
    else
      update public.locks
      set data = jsonb_set(cur_data, '{count}', to_jsonb(new_count), true)
      where id = lock_id;
    end if;
  end loop;
end;
$$;

revoke all on function public.change_locks(jsonb) from public;
grant execute on function public.change_locks(jsonb) to authenticated;
