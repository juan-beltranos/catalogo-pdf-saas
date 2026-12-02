-- One account, independently owned catalog data. No legacy rows or URLs are removed.
begin;
alter table public.businesses drop constraint if exists businesses_plan_check;
alter table public.businesses drop constraint if exists businesses_lifetime_plan_check;
alter table public.businesses add constraint businesses_plan_check check (plan in ('basic','pro','premium','subscription'));
alter table public.businesses add constraint businesses_lifetime_plan_check check (lifetime_plan in ('basic','pro','premium','subscription'));

-- Preserve existing active paid access as the new explicitly assigned version.
update public.businesses b set plan='subscription', lifetime_plan='subscription'
where public.subscription_has_access(b.id);
create or replace function public.subscription_has_access(target_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.businesses where id=target_business and plan='subscription');
$$;
revoke all on function public.subscription_has_access(uuid) from public, anon;
grant execute on function public.subscription_has_access(uuid) to authenticated;

alter table public.catalogs add column store_data jsonb not null default '{}'::jsonb
  check (jsonb_typeof(store_data)='object');
update public.catalogs c set store_data = to_jsonb(b) - array['id','owner_id','plan','lifetime_plan','license_edition','license_purchased_at','created_at','updated_at']
from public.businesses b where b.id=c.business_id;
alter table public.products add column catalog_id uuid references public.catalogs(id) on delete cascade;
update public.products p set catalog_id=c.id from public.catalogs c where c.business_id=p.business_id and c.is_primary;

-- Materialize each existing secondary edition, including all its overrides.
-- Disable write validation only inside this migration transaction.
alter table public.products disable trigger user;
alter table public.catalog_products disable trigger user;
do $$
declare link record; copied public.products;
begin
  for link in select cp.*, c.settings from public.catalog_products cp join public.catalogs c on c.id=cp.catalog_id where not c.is_primary loop
    select * into copied from public.products where id=link.product_id;
    copied.id := gen_random_uuid(); copied.catalog_id := link.catalog_id;
    copied.price := coalesce(link.price_override, case when link.settings->>'audience'='wholesale' then coalesce(copied.wholesale_price,copied.price) else copied.price end);
    copied.description := coalesce(link.description_override,copied.description);
    copied.hidden := coalesce(link.hidden_override,copied.hidden); copied.sort_order := link.sort_order;
    insert into public.products select copied.*;
    update public.catalog_products set product_id=copied.id, price_override=null, description_override=null, hidden_override=null
      where catalog_id=link.catalog_id and product_id=link.product_id;
  end loop;
end; $$;
alter table public.products enable trigger user;
alter table public.catalog_products enable trigger user;
alter table public.products alter column catalog_id set not null;
create index products_catalog_sort_idx on public.products(catalog_id,sort_order,id);
update public.catalogs set settings=settings - 'audience';

create or replace function public.guard_catalog_product()
returns trigger language plpgsql security invoker set search_path='' as $$
declare primary_catalog boolean;
begin
  if tg_op='DELETE' then
    if pg_trigger_depth()>1 and not exists(select 1 from public.catalogs where id=old.catalog_id) then return old; end if;
    if not exists(select 1 from public.catalogs c where c.id=old.catalog_id and (c.is_primary or public.subscription_has_access(c.business_id))) then
      raise exception 'Catálogo disponible en modo lectura';
    end if;
    return old;
  end if;
  if tg_op='INSERT' and new.catalog_id is null then
    select id into new.catalog_id from public.catalogs where business_id=new.business_id and is_primary;
  end if;
  if tg_op='UPDATE' and (new.catalog_id<>old.catalog_id or new.business_id<>old.business_id) then
    raise exception 'No se puede mover un producto entre catálogos';
  end if;
  select is_primary into primary_catalog from public.catalogs where id=new.catalog_id and business_id=new.business_id;
  if primary_catalog is null then raise exception 'Catálogo no válido para este negocio'; end if;
  if not primary_catalog and not public.subscription_has_access(new.business_id) then raise exception 'Catálogo disponible en modo lectura'; end if;
  return new;
end; $$;
create trigger a_products_guard_catalog before insert or update or delete on public.products for each row execute function public.guard_catalog_product();
create or replace function public.link_product_to_primary_catalog()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.catalog_products(catalog_id,product_id,sort_order) values(new.catalog_id,new.id,new.sort_order) on conflict do nothing;
  return new;
end; $$;
create or replace function public.validate_catalog_product_business()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if not exists(select 1 from public.products p join public.catalogs c on c.id=p.catalog_id
    where c.id=new.catalog_id and p.id=new.product_id and c.business_id=p.business_id) then
    raise exception 'El producto pertenece a otro catálogo';
  end if;
  return new;
end; $$;

create or replace function public.create_catalog(catalog_name text)
returns public.catalogs language plpgsql security definer set search_path='' as $$
declare account public.businesses; created public.catalogs;
begin
  select * into account from public.businesses where owner_id=(select auth.uid()) for update;
  if account.id is null or account.plan<>'subscription' then raise exception 'Esta función requiere la versión Suscripción'; end if;
  insert into public.catalogs(business_id,name,store_data) values(account.id,trim(catalog_name),jsonb_build_object('name',trim(catalog_name))) returning * into created;
  return created;
end; $$;
create or replace function public.duplicate_catalog(source_catalog uuid,catalog_name text)
returns public.catalogs language plpgsql security definer set search_path='' as $$
declare source public.catalogs; created public.catalogs; item public.products;
begin
  select c.* into source from public.catalogs c join public.businesses b on b.id=c.business_id
    where c.id=source_catalog and b.owner_id=(select auth.uid()) and b.plan='subscription';
  if source.id is null then raise exception 'Catálogo no autorizado o versión sin Suscripción'; end if;
  created := public.create_catalog(catalog_name);
  update public.catalogs set store_data=source.store_data,template_id=source.template_id,settings=source.settings where id=created.id returning * into created;
  for item in select * from public.products where catalog_id=source.id loop
    item.id := gen_random_uuid(); item.catalog_id := created.id;
    insert into public.products select item.*;
  end loop;
  return created;
end; $$;
revoke all on function public.create_catalog(text),public.duplicate_catalog(uuid,text) from public,anon;
grant execute on function public.create_catalog(text),public.duplicate_catalog(uuid,text) to authenticated;

-- Keep the primary storefront compatible with existing business fields.
create or replace function public.sync_primary_catalog_store()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  update public.catalogs set store_data=to_jsonb(new) - array['id','owner_id','plan','lifetime_plan','license_edition','license_purchased_at','created_at','updated_at']
    where business_id=new.id and is_primary;
  return new;
end; $$;
create trigger businesses_sync_primary_store after update on public.businesses for each row execute function public.sync_primary_catalog_store();

create or replace function public.guard_audience_access()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if tg_table_name='businesses' then
    if new.price_audiences is distinct from old.price_audiences and not public.subscription_has_access(new.id) then
      raise exception 'Los públicos requieren la versión Suscripción';
    end if;
  else
    if new.store_data->'price_audiences' is distinct from old.store_data->'price_audiences' and not public.subscription_has_access(new.business_id) then
      raise exception 'Los públicos requieren la versión Suscripción';
    end if;
  end if;
  return new;
end; $$;
create trigger businesses_guard_audiences before update of price_audiences on public.businesses for each row execute function public.guard_audience_access();
create trigger catalogs_guard_audiences before update of store_data on public.catalogs for each row execute function public.guard_audience_access();

create or replace function public.validate_audience_prices()
returns trigger language plpgsql security invoker set search_path='' as $$
declare audiences jsonb; entry record;
begin
  if tg_op='UPDATE' and new.audience_prices is not distinct from old.audience_prices then return new; end if;
  if not public.subscription_has_access(new.business_id) and
    (tg_op='UPDATE' or new.audience_prices<>'{}'::jsonb) then raise exception 'Los precios por público requieren la versión Suscripción'; end if;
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
  if business_plan <> 'premium' then new.featured := false; new.hidden := false; end if;
  return new;
end; $$;


create or replace function public.save_catalog_price_audience(target_catalog uuid, audience_id uuid, audience_name text, remove_audience boolean default false)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  audiences jsonb;
  result jsonb;
  column_name text;
begin
  if not exists(select 1 from public.catalogs c join public.businesses b on b.id=c.business_id where c.id=target_catalog and b.owner_id=(select auth.uid()) and b.plan='subscription') then raise exception 'Esta función requiere la versión Suscripción'; end if;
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
revoke all on function public.save_catalog_price_audience(uuid, uuid, text, boolean) from public, anon;
grant execute on function public.save_catalog_price_audience(uuid, uuid, text, boolean) to authenticated;
-- The previous business-wide RPC could mutate prices in sibling catalogs.
revoke all on function public.save_price_audience(uuid, uuid, text, boolean) from public, anon, authenticated;


-- Retire the previous token-based subscription administration endpoint in code;
-- retain historical subscription rows for auditing only.
revoke execute on function public.save_price_audience(uuid,uuid,text,boolean) from authenticated;

create or replace function public.create_primary_catalog_for_business()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.catalogs(business_id,name,is_primary,template_id,settings,store_data)
  values(new.id,coalesce(nullif(trim(new.name),''),'Catálogo principal'),true,new.template_id,new.settings,
    to_jsonb(new) - array['id','owner_id','plan','lifetime_plan','license_edition','license_purchased_at','created_at','updated_at']);
  return new;
end; $$;

create or replace function public.set_business_plan_from_owner()
returns trigger language plpgsql security definer set search_path='' as $$
declare owner_plan text;
begin
  select raw_app_meta_data->>'plan' into owner_plan from auth.users where id=new.owner_id;
  new.plan := case when owner_plan in ('basic','pro','premium','subscription') then owner_plan else 'basic' end;
  new.lifetime_plan := new.plan;
  return new;
end; $$;

-- Renaming the primary store must not change sibling storefront addresses.
create or replace function public.refresh_business_catalog_slugs()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  update public.catalogs set public_slug=null where business_id=new.id and is_primary;
  return null;
end; $$;

create or replace function public.assign_catalog_public_slug()
returns trigger language plpgsql security invoker set search_path='' as $$
declare store_name text; base text; candidate text; attempt integer := 1;
begin
  if new.is_primary then
    select name into store_name from public.businesses where id=new.business_id;
  else
    store_name := coalesce(nullif(new.store_data->>'name',''),new.name);
  end if;
  base := trim(both '-' from regexp_replace(lower(translate(coalesce(store_name,''),
    'áéíóúüñÁÉÍÓÚÜÑ','aeiouunAEIOUUN')), '[^a-z0-9]+','-','g'));
  if coalesce(base,'')='' then base := 'catalogo-'||new.id::text; end if;
  loop
    candidate := base||case when attempt=1 then '' else '-'||attempt::text end;
    begin
      update public.catalogs set public_slug=candidate where id=new.id;
      if not found then raise exception 'No fue posible asignar el enlace del catálogo'; end if;
      exit;
    exception when unique_violation then attempt := attempt+1;
    end;
  end loop;
  return null;
end; $$;
notify pgrst,'reload schema';
commit;
