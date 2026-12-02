-- Public catalogs are rendered by Next.js with the server-only key. Direct
-- table access would reveal every audience price, hidden product and owner ID.
begin;
drop policy if exists "public read active catalogs" on public.catalogs;
drop policy if exists "public read active catalog products" on public.catalog_products;
drop policy if exists "public read businesses with active catalogs" on public.businesses;
drop policy if exists "public read products in active catalogs" on public.products;
drop policy if exists "public read enabled digital catalogs" on public.catalogs;
drop policy if exists "public read enabled digital catalog products" on public.catalog_products;
drop policy if exists "public read businesses with digital catalogs" on public.businesses;
drop policy if exists "public read products in digital catalogs" on public.products;
revoke select on public.businesses, public.products, public.catalogs, public.catalog_products from anon;
notify pgrst, 'reload schema';
commit;
