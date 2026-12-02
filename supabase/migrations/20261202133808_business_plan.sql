-- Business includes Premium and audience prices; multi-catalog access remains Subscription-only.
begin;
alter table public.businesses drop constraint businesses_plan_check;
alter table public.businesses drop constraint businesses_lifetime_plan_check;
alter table public.businesses add constraint businesses_plan_check check (plan in ('basic','pro','premium','business','subscription'));
alter table public.businesses add constraint businesses_lifetime_plan_check check (lifetime_plan in ('basic','pro','premium','business','subscription'));
alter table public.registration_tokens drop constraint registration_tokens_plan_check;
alter table public.registration_tokens add constraint registration_tokens_plan_check check (plan in ('basic','pro','premium','business'));

create or replace function public.audience_prices_has_access(target_business uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists(select 1 from public.businesses where id=target_business and plan in ('business','subscription'));
$$;
revoke all on function public.audience_prices_has_access(uuid) from public, anon;
grant execute on function public.audience_prices_has_access(uuid) to authenticated, service_role;

create or replace function public.guard_audience_access()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if tg_table_name='businesses' then
    if new.price_audiences is distinct from old.price_audiences and not public.audience_prices_has_access(new.id) then
      raise exception 'Los públicos requieren la versión Business o Suscripción';
    end if;
  else
    if new.store_data->'price_audiences' is distinct from old.store_data->'price_audiences' and not public.audience_prices_has_access(new.business_id) then
      raise exception 'Los públicos requieren la versión Business o Suscripción';
    end if;
  end if;
  return new;
end; $$;


create or replace function public.validate_audience_prices()
returns trigger language plpgsql security invoker set search_path='' as $$
declare audiences jsonb; entry record;
begin
  if tg_op='UPDATE' and new.audience_prices is not distinct from old.audience_prices then return new; end if;
  if not public.audience_prices_has_access(new.business_id) and
    (tg_op='UPDATE' or new.audience_prices<>'{}'::jsonb) then raise exception 'Los precios por público requieren la versión Business o Suscripción'; end if;
  select coalesce(c.store_data->'price_audiences','[]'::jsonb) into audiences from public.catalogs c where c.id=new.catalog_id for update;
  for entry in select * from jsonb_each(new.audience_prices) loop
    if jsonb_typeof(entry.value)<>'number' then raise exception 'El precio del público debe ser numérico'; end if;
    if (entry.value::text)::numeric<0 then raise exception 'El precio no puede ser negativo'; end if;
    if not exists(select 1 from jsonb_array_elements(audiences) a where a->>'id'=entry.key) then raise exception 'Público no válido para este catálogo'; end if;
  end loop;
  return new;
end; $$;


create or replace function public.enforce_catalog_plan_limits()
returns trigger language plpgsql set search_path = '' as $$
declare
  business_plan text;
  product_count integer;
  image_count integer;
  category_count integer;
begin
  -- Serialize writes for a business before checking its distinct categories.
  perform 1 from public.businesses where id = new.business_id for update;
  -- Old clients can still write category; new clients write categories.
  if tg_op = 'INSERT' then
    if cardinality(coalesce(new.categories, '{}'::text[])) = 0 and trim(coalesce(new.category, '')) <> '' then
      new.categories := array[new.category];
    end if;
  elsif new.category is distinct from old.category and new.categories is not distinct from old.categories then
    new.categories := array[new.category];
  end if;
  select coalesce(array_agg(name order by position), '{}'::text[]) into new.categories
  from (
    select (array_agg(trim(value) order by ord))[1] as name, min(ord) as position
    from unnest(coalesce(new.categories, '{}'::text[])) with ordinality as names(value, ord)
    where trim(coalesce(value, '')) <> ''
    group by lower(trim(value))
  ) normalized;
  new.category := coalesce(new.categories[1], '');
  select plan into business_plan from public.businesses where id = new.business_id;
  if business_plan is null then raise exception 'Negocio no válido'; end if;
  if public.subscription_has_access(new.business_id) then return new; end if;

  select count(*), count(*) filter (where image_url is not null and image_url <> '')
    into product_count, image_count from public.products
    where catalog_id = new.catalog_id and (tg_op = 'INSERT' or id <> new.id);
  if tg_op = 'INSERT' and business_plan = 'basic' and product_count >= 20 then raise exception 'El plan Básico admite hasta 20 productos'; end if;
  if tg_op = 'INSERT' and business_plan = 'pro' and product_count >= 200 then raise exception 'El plan Pro admite hasta 200 productos'; end if;
  if coalesce(new.image_url, '') <> '' and business_plan = 'basic' and image_count >= 20 then raise exception 'El plan Básico admite hasta 20 imágenes'; end if;
  if coalesce(new.image_url, '') <> '' and business_plan = 'pro' and image_count >= 200 then raise exception 'El plan Pro admite hasta 200 imágenes'; end if;

  select count(distinct lower(trim(name))) into category_count
  from (
    select unnest(p.categories) as name from public.products p
    where p.catalog_id = new.catalog_id and (tg_op = 'INSERT' or p.id <> new.id)
    union all
    select unnest(new.categories)
  ) all_categories;
  if business_plan = 'basic' and category_count > 1 then raise exception 'El plan Básico admite 1 categoría'; end if;
  if business_plan = 'pro' and category_count > 10 then raise exception 'El plan Pro admite hasta 10 categorías'; end if;
  if business_plan not in ('premium','business') then new.featured := false; new.hidden := false; end if;
  return new;
end; $$;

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
    update public.products set audience_prices = audience_prices - audience_id::text
      where catalog_id = target_catalog and audience_prices ? audience_id::text;
  end if;
  update public.catalogs set store_data=jsonb_set(store_data,'{price_audiences}',result) where id=target_catalog;
  update public.businesses set price_audiences=result where id=(select business_id from public.catalogs where id=target_catalog and is_primary);
  return result;
end; $$;


create or replace function public.set_business_plan_from_owner()
returns trigger language plpgsql security definer set search_path='' as $$
declare owner_plan text;
begin
  select raw_app_meta_data->>'plan' into owner_plan from auth.users where id=new.owner_id;
  new.plan := case when owner_plan in ('basic','pro','premium','business','subscription') then owner_plan else 'basic' end;
  new.lifetime_plan := new.plan;
  return new;
end; $$;


notify pgrst,'reload schema';
commit;
