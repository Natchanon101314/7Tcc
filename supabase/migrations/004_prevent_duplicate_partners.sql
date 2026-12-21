create or replace function public.partner_registry_number(partner jsonb)
returns text
language sql
immutable
strict
set search_path = pg_catalog
as $$
  select regexp_replace(
    coalesce(case when partner->>'ptType' = 'company'
      then partner#>>'{ptInfo,taxId}'
      else partner#>>'{ptInfo,idNo}'
    end, ''), '[^0-9]', '', 'g'
  );
$$;

create index if not exists partners_registry_number_idx
  on public.partners (public.partner_registry_number(data));

create or replace function public.reject_duplicate_partner_number()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
declare
  partner_number text := public.partner_registry_number(new.data);
begin
  if partner_number !~ '^[0-9]{13}$' then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    -- Existing duplicates can still be edited when their registration number stays the same.
    if public.partner_registry_number(old.data) = partner_number then
      return new;
    end if;
  end if;

  -- Serialize writes for this number before reading the registry.
  perform pg_advisory_xact_lock(hashtext('public.partners.registry_number'), hashtext(partner_number));
  if exists (
    select 1 from public.partners p
    where public.partner_registry_number(p.data) = partner_number
      and p.id <> new.id
  ) then
    raise exception 'partner_number_exists' using errcode = '23505';
  end if;
  return new;
end;
$$;

drop trigger if exists partners_reject_duplicate_number on public.partners;
create trigger partners_reject_duplicate_number
  after insert or update of data on public.partners
  for each row execute function public.reject_duplicate_partner_number();
