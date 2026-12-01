-- Friendly, unique addresses without changing existing catalog IDs or RLS.
alter table public.catalogs add column public_slug text unique
  check (public_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$');

create function public.assign_catalog_public_slug()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare store_name text; base text; candidate text; attempt integer := 1;
begin
  select name into store_name from public.businesses where id = new.business_id;
  base := trim(both '-' from regexp_replace(lower(translate(
    coalesce(store_name, '') || case when new.is_primary then '' else '-' || new.name end,
    'áéíóúüñÁÉÍÓÚÜÑ', 'aeiouunAEIOUUN')), '[^a-z0-9]+', '-', 'g'));
  if coalesce(base, '') = '' then base := 'catalogo-' || new.id::text; end if;
  loop
    candidate := base || case when attempt = 1 then '' else '-' || attempt::text end;
    begin
      -- Catch uniqueness conflicts rather than reading other owners' private catalogs.
      update public.catalogs set public_slug = candidate where id = new.id;
      if not found then raise exception 'No fue posible asignar el enlace del catálogo'; end if;
      exit;
    exception when unique_violation then attempt := attempt + 1;
    end;
  end loop;
  return null;
end; $$;
create trigger assign_catalog_public_slug after insert or update of public_slug on public.catalogs
for each row when (new.public_slug is null) execute function public.assign_catalog_public_slug();

update public.catalogs set public_slug = null;

-- If the store is renamed, regenerate its URLs; UUID links continue to resolve.
create function public.refresh_business_catalog_slugs()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  update public.catalogs set public_slug = null where business_id = new.id;
  return null;
end; $$;
create trigger refresh_business_catalog_slugs after update of name on public.businesses
for each row when (old.name is distinct from new.name) execute function public.refresh_business_catalog_slugs();

notify pgrst, 'reload schema';
