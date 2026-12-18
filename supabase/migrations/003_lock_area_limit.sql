-- Validate the area stored for all lock groups against the branch Location.
create index if not exists branches_code_idx on public.branches ((data->>'code'));

create function public.area_number(value text)
returns numeric
language sql immutable strict
set search_path = ''
as $$
  select case when btrim(value) ~ '^[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][+-]?[0-9]+)?$'
    then btrim(value)::numeric end;
$$;

create function public.location_remaining_area(location jsonb)
returns numeric
language sql immutable strict
set search_path = ''
as $$
  select floor((public.area_number(location->>'total') - public.area_number(location->>'store')
    - public.area_number(location->>'park')) * 100 + 0.5) / 100;
$$;

create function public.lock_row_area(lock_data jsonb)
returns numeric
language sql immutable
set search_path = ''
as $$
  select coalesce(public.area_number(lock_data->>'area'), 0)
    * coalesce(public.area_number(lock_data->>'count'), 0);
$$;

create function public.branch_lock_area(code text)
returns numeric
language sql volatile
set search_path = ''
as $$
  select coalesce(sum(public.lock_row_area(l.data)), 0)
  from public.locks l where l.branch_code = code;
$$;

create function public.check_lock_area()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  codes text[];
  code text;
  remaining numeric;
  total numeric;
begin
  -- Decreases remain possible for older rows that already exceeded the limit.
  if TG_OP = 'INSERT' then
    select array_agg(distinct n.branch_code order by n.branch_code) into codes
    from new_rows n where public.lock_row_area(n.data) > 0;
  else
    select array_agg(distinct n.branch_code order by n.branch_code) into codes
    from new_rows n left join old_rows o on o.id = n.id and o.branch_code = n.branch_code
    where public.lock_row_area(n.data) > public.lock_row_area(o.data);
  end if;

  foreach code in array coalesce(codes, array[]::text[]) loop
    -- Serialize with other lock writes and Location updates for the same branch.
    select public.location_remaining_area(b.data->'loc') into remaining
    from public.branches b where b.data->>'code' = code
    order by b.id limit 1 for no key update;
    if remaining is null then
      raise exception 'กรุณากรอกพื้นที่ใน Location ให้ครบก่อนเพิ่มพื้นที่ล็อค' using errcode = '23514';
    end if;
    total := public.branch_lock_area(code);
    if total > remaining then
      raise exception 'พื้นที่ล็อครวมมากกว่าจำนวนพื้นที่เหลือ % ตร.ม.', trim_scale(total - remaining)
        using errcode = '23514';
    end if;
  end loop;
  return null;
end;
$$;

create trigger locks_area_after_insert after insert on public.locks
referencing new table as new_rows for each statement execute function public.check_lock_area();

create trigger locks_area_after_update after update on public.locks
referencing old table as old_rows new table as new_rows for each statement execute function public.check_lock_area();

create function public.check_location_lock_area()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  remaining numeric := public.location_remaining_area(new.data->'loc');
  total numeric;
begin
  if remaining is not distinct from public.location_remaining_area(old.data->'loc') then
    return new;
  end if;
  total := public.branch_lock_area(new.data->>'code');
  if total > 0 and remaining is null then
    raise exception 'กรุณากรอกพื้นที่ใน Location ให้ครบสำหรับล็อคที่บันทึกไว้' using errcode = '23514';
  end if;
  if total > 0 and total > remaining then
    raise exception 'พื้นที่ล็อครวมมากกว่าจำนวนพื้นที่เหลือ % ตร.ม.', trim_scale(total - remaining)
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger branches_area_before_update before update of data on public.branches
for each row execute function public.check_location_lock_area();

revoke execute on function public.area_number(text), public.location_remaining_area(jsonb),
  public.lock_row_area(jsonb), public.branch_lock_area(text), public.check_lock_area(),
  public.check_location_lock_area() from public, anon, authenticated;
