-- Historical snapshots survive edits/deletion of products and catalogs.
create table public.catalog_orders (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique default ('PED-' || upper(substr(replace(gen_random_uuid()::text, '-', ''),1,16))),
  request_id uuid not null unique,
  request_signature text not null,
  business_id uuid not null references public.businesses(id) on delete cascade,
  catalog_id uuid references public.catalogs(id) on delete set null,
  catalog_name text not null,
  source text not null check (source in ('pdf','digital')),
  status text not null default 'pending' check (status in ('pending','confirmed','preparing','completed','cancelled')),
  customer_name text not null check (length(customer_name) between 1 and 120),
  customer_phone text not null check (customer_phone ~ '^[0-9]{7,15}$'),
  customer_address text not null default '' check (length(customer_address) <= 500),
  notes text not null default '' check (length(notes) <= 2000),
  audience_name text not null default '',
  currency text not null check (currency in ('COP','MXN','BOB','USD','CLP','PEN','ARS')),
  show_prices boolean not null,
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 100),
  total numeric(20,2) not null check (total >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index catalog_orders_business_date_idx on public.catalog_orders(business_id,created_at desc,id desc);
create index catalog_orders_catalog_date_idx on public.catalog_orders(business_id,catalog_id,created_at desc,id desc);
create index catalog_orders_phone_date_idx on public.catalog_orders(catalog_id,customer_phone,created_at desc);
alter table public.catalog_orders enable row level security;
revoke all on public.catalog_orders from anon, authenticated;
grant select on public.catalog_orders to authenticated;
grant update(status) on public.catalog_orders to authenticated;
grant all on public.catalog_orders to service_role;
create policy "subscription owners read orders" on public.catalog_orders for select to authenticated using (
  exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=(select auth.uid()) and b.plan='subscription')
);
create policy "subscription owners update order status" on public.catalog_orders for update to authenticated using (
  exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=(select auth.uid()) and b.plan='subscription')
) with check (
  exists(select 1 from public.businesses b where b.id=business_id and b.owner_id=(select auth.uid()) and b.plan='subscription')
);
create function public.touch_catalog_order() returns trigger language plpgsql set search_path='' as $$
begin new.updated_at := now(); return new; end; $$;
create trigger catalog_order_updated before update on public.catalog_orders for each row execute function public.touch_catalog_order();

-- Called exclusively by the server. No anonymous writes or client-supplied prices.
create function public.submit_catalog_order(payload jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare
  cat public.catalogs; account public.businesses; store jsonb; saved public.catalog_orders;
  entry jsonb; product public.products; link public.catalog_products; qty integer; price numeric;
  snapshot jsonb := '[]'; amount numeric := 0; audience text := coalesce(payload->>'audienceId','');
  audience_label text := ''; phone text := payload->>'customerPhone'; currency_code text;
begin
  if payload->>'source' not in ('pdf','digital') or payload->>'source' is null
    or coalesce(trim(payload->>'customerName'),'')='' or length(payload->>'customerName')>120
    or phone is null or phone !~ '^[0-9]{7,15}$'
    or jsonb_typeof(payload->'items') is distinct from 'array'
    or jsonb_array_length(payload->'items') not between 1 and 100
    or length(coalesce(payload->>'customerAddress',''))>500 or length(coalesce(payload->>'notes',''))>2000
  then raise exception 'Revisa los datos del pedido'; end if;
  -- Serialize retries and phone limits across all application instances.
  perform pg_advisory_xact_lock(hashtextextended(payload->>'requestId',0));
  select * into saved from public.catalog_orders where request_id=(payload->>'requestId')::uuid;
  if found then
    if saved.request_signature <> md5(payload::text) then raise exception 'El pedido cambió. Inicia un nuevo envío'; end if;
    return to_jsonb(saved);
  end if;
  select * into cat from public.catalogs where id=(payload->>'catalogId')::uuid and status='active' for share;
  if not found then raise exception 'Catálogo no disponible'; end if;
  select * into account from public.businesses where id=cat.business_id for share;
  if account.plan <> 'subscription' then raise exception 'Este catálogo no admite registro de pedidos'; end if;
  store := case when cat.is_primary then to_jsonb(account) else cat.store_data end;
  if coalesce(store->>'whatsapp','')='' then raise exception 'La tienda no tiene WhatsApp configurado'; end if;
  if audience<>'' then
    select a->>'name' into audience_label from jsonb_array_elements(coalesce(store->'price_audiences','[]')) a where a->>'id'=audience;
    if audience_label is null then raise exception 'Público no disponible'; end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(cat.id::text || phone,0));
  if (select count(*) from public.catalog_orders where catalog_id=cat.id and customer_phone=phone and created_at>now()-interval '10 minutes')>=10
  then raise exception 'Demasiados pedidos. Espera unos minutos e intenta de nuevo'; end if;
  if (select count(distinct i->>'productId') from jsonb_array_elements(payload->'items') i) <> jsonb_array_length(payload->'items')
  then raise exception 'Hay productos repetidos'; end if;
  for entry in select * from jsonb_array_elements(payload->'items') loop
    if coalesce(entry->>'quantity','') !~ '^[0-9]{1,4}$' then raise exception 'Cantidad no válida'; end if;
    qty := (entry->>'quantity')::integer;
    if qty not between 1 and 9999 then raise exception 'Cantidad no válida'; end if;
    select * into product from public.products where id=(entry->>'productId')::uuid and catalog_id=cat.id for share;
    if not found then raise exception 'Producto no disponible en este catálogo'; end if;
    select * into link from public.catalog_products where catalog_id=cat.id and product_id=product.id and included;
    if not found or coalesce(link.hidden_override,product.hidden,false) then raise exception 'Producto no disponible'; end if;
    if product.quantity is not null and qty>product.quantity then raise exception 'Stock insuficiente para %',product.name; end if;
    price := coalesce(link.price_override,case when cat.settings->>'audience'='wholesale' then coalesce(product.wholesale_price,product.price) else product.price end);
    if audience<>'' and product.audience_prices ? audience then price := (product.audience_prices->>audience)::numeric; end if;
    snapshot := snapshot || jsonb_build_array(jsonb_build_object('product_id',product.id,'name',product.name,'sku',coalesce(product.sku,''),'quantity',qty,'unit_price',price));
    amount := amount + price*qty;
  end loop;
  currency_code := case coalesce(store->>'whatsapp_country_code','57') when '52' then 'MXN' when '591' then 'BOB' when '593' then 'USD' when '56' then 'CLP' when '51' then 'PEN' when '54' then 'ARS' else 'COP' end;
  insert into public.catalog_orders(request_id,request_signature,business_id,catalog_id,catalog_name,source,customer_name,customer_phone,customer_address,notes,audience_name,currency,show_prices,items,total)
  values((payload->>'requestId')::uuid,md5(payload::text),cat.business_id,cat.id,cat.name,payload->>'source',trim(payload->>'customerName'),phone,coalesce(payload->>'customerAddress',''),coalesce(payload->>'notes',''),coalesce(audience_label,''),currency_code,coalesce((store->'settings'->>'showPrices')::boolean,true),snapshot,amount)
  returning * into saved;
  return to_jsonb(saved);
end; $$;
revoke all on function public.submit_catalog_order(jsonb) from public,anon,authenticated;
grant execute on function public.submit_catalog_order(jsonb) to service_role;
