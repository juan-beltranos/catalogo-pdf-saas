-- Independent previous prices; existing general and audience prices remain unchanged.
alter table public.products add column audience_original_prices jsonb not null default '{}'::jsonb
  check (jsonb_typeof(audience_original_prices) = 'object');

create or replace function public.validate_audience_original_prices()
returns trigger language plpgsql security invoker set search_path='' as $$
declare audiences jsonb; entry record;
begin
  if tg_op='UPDATE' and new.audience_original_prices is not distinct from old.audience_original_prices then return new; end if;
  if not public.audience_prices_has_access(new.business_id) and new.audience_original_prices <> '{}'::jsonb then
    raise exception 'Los descuentos por público requieren Business o Suscripción';
  end if;
  select coalesce(c.store_data->'price_audiences','[]'::jsonb) into audiences from public.catalogs c where c.id=new.catalog_id for update;
  for entry in select * from jsonb_each(new.audience_original_prices) loop
    if jsonb_typeof(entry.value)<>'number' then raise exception 'El precio anterior del público debe ser numérico'; end if;
    if (entry.value::text)::numeric<0 then raise exception 'El precio anterior no puede ser negativo'; end if;
    if not exists(select 1 from jsonb_array_elements(audiences) a where a->>'id'=entry.key) then raise exception 'Público no válido para este catálogo'; end if;
  end loop;
  return new;
end; $$;
create trigger validate_audience_original_prices before insert or update of audience_original_prices, business_id, catalog_id on public.products
for each row execute function public.validate_audience_original_prices();

create or replace function public.save_catalog_price_audience(target_catalog uuid, audience_id uuid, audience_name text, remove_audience boolean default false)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  audiences jsonb;
  result jsonb;
  column_name text;
begin
  if not exists(select 1 from public.catalogs c join public.businesses b on b.id=c.business_id where c.id=target_catalog and b.owner_id=(select auth.uid()) and b.plan in ('business','subscription') and (c.is_primary or b.plan='subscription')) then raise exception 'Esta función requiere la versión Business o Suscripción'; end if;
  perform 1 from public.businesses where id=(select business_id from public.catalogs where id=target_catalog) for update;
  select coalesce(store_data->'price_audiences','[]'::jsonb) into audiences from public.catalogs where id=target_catalog for update;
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
    update public.products set audience_prices = audience_prices - audience_id::text,
      audience_original_prices = audience_original_prices - audience_id::text
      where catalog_id = target_catalog and (audience_prices ? audience_id::text or audience_original_prices ? audience_id::text);
  end if;
  update public.catalogs set store_data=jsonb_set(store_data,'{price_audiences}',result) where id=target_catalog;
  update public.businesses set price_audiences=result where id=(select business_id from public.catalogs where id=target_catalog and is_primary);
  return result;
end; $$;

notify pgrst, 'reload schema';
