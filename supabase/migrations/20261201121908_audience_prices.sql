-- Prices stay on the shared product; existing ownership RLS applies.
alter table public.businesses add column price_audiences jsonb not null default '[]'::jsonb check (jsonb_typeof(price_audiences) = 'array');
alter table public.products add column audience_prices jsonb not null default '{}'::jsonb
  check (jsonb_typeof(audience_prices) = 'object');

create or replace function public.save_price_audience(target_business uuid, audience_id uuid, audience_name text, remove_audience boolean default false)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  audiences jsonb;
  result jsonb;
  column_name text;
begin
  select price_audiences into audiences
  from public.businesses where id = target_business and owner_id = (select auth.uid()) for update;
  if not found then raise exception 'Negocio no autorizado'; end if;
  if audience_id is null then raise exception 'Público inválido'; end if;
  column_name := regexp_replace(lower(translate(trim(audience_name), 'áéíóúüñÁÉÍÓÚÜÑ', 'aeiouunAEIOUUN')), '[^a-z0-9]+', '_', 'g');
  column_name := trim(both '_' from column_name);
  if not remove_audience then
    if coalesce(column_name, '') = '' then raise exception 'Escribe un nombre de público válido'; end if;
    if exists (select 1 from jsonb_array_elements(audiences) a where a->>'id' <> audience_id::text and
      trim(both '_' from regexp_replace(lower(translate(trim(a->>'name'), 'áéíóúüñÁÉÍÓÚÜÑ', 'aeiouunAEIOUUN')), '[^a-z0-9]+', '_', 'g')) = column_name)
    then raise exception 'Ya existe un público con ese nombre o columna Excel'; end if;
  end if;
  select coalesce(jsonb_agg(case when a->>'id' = audience_id::text then jsonb_build_object('id', audience_id, 'name', trim(audience_name)) else a end), '[]'::jsonb)
    into result from jsonb_array_elements(audiences) a where not remove_audience or a->>'id' <> audience_id::text;
  if not remove_audience and not exists(select 1 from jsonb_array_elements(audiences) a where a->>'id' = audience_id::text) then
    result := result || jsonb_build_array(jsonb_build_object('id', audience_id, 'name', trim(audience_name)));
  end if;
  if remove_audience then
    update public.products set audience_prices = audience_prices - audience_id::text
      where business_id = target_business and audience_prices ? audience_id::text;
  end if;
  update public.businesses set price_audiences = result where id = target_business;
  return result;
end; $$;
revoke all on function public.save_price_audience(uuid, uuid, text, boolean) from public, anon;
grant execute on function public.save_price_audience(uuid, uuid, text, boolean) to authenticated;

create or replace function public.validate_audience_prices()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare audiences jsonb; entry record;
begin
  select price_audiences into audiences from public.businesses where id = new.business_id for update;
  for entry in select * from jsonb_each(new.audience_prices) loop
    if jsonb_typeof(entry.value) <> 'number' then raise exception 'El precio del público debe ser numérico'; end if;
    if (entry.value::text)::numeric < 0 then raise exception 'El precio no puede ser negativo'; end if;
    if not exists (select 1 from jsonb_array_elements(audiences) a where a->>'id' = entry.key) then raise exception 'Público no válido para este negocio'; end if;
  end loop;
  return new;
end; $$;
create trigger validate_audience_prices before insert or update of audience_prices, business_id on public.products
for each row execute function public.validate_audience_prices();
notify pgrst, 'reload schema';
