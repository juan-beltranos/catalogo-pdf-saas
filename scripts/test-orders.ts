import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { pdfOrderUrl } from "../lib/orders";

const db = new PGlite();
const owner = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const audience = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const rows = async (sql: string, values: any[] = []) => (await db.query<any>(sql, values)).rows;
const submit = async (payload: Record<string, any>) => (await rows("select public.submit_catalog_order($1) as result", [payload]))[0].result;
const role = async (name: string, user = owner) => db.exec(`reset role; set role ${name}; set test.uid='${user}';`);
try {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key, raw_app_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
    create function auth.role() returns text language sql as $$select current_user::text$$;
    grant usage on schema auth, public to authenticated, anon, service_role;
    insert into auth.users(id,raw_app_meta_data) values ('${owner}','{"plan":"subscription"}'),('${other}','{"plan":"subscription"}');`);
  const directory = new URL("../supabase/migrations/", import.meta.url);
  for (const file of (await readdir(directory)).filter(name => name.endsWith(".sql")).sort()) {
    await db.exec((await readFile(new URL(file, directory), "utf8")).replace("create extension if not exists pgcrypto;", ""));
  }
  // Match Supabase's service role privileges, including SELECT FOR SHARE locks.
  await db.exec("grant select, update on all tables in schema public to service_role;");
  const business = (await rows("insert into businesses(owner_id,name,whatsapp) values ($1,'Principal','3001234567') returning id", [owner]))[0].id;
  await rows("insert into businesses(owner_id,name,whatsapp) values ($1,'Ajeno','3007654321')", [other]);
  const catalog = (await rows("select id from catalogs where business_id=$1 and is_primary", [business]))[0].id;
  await role("authenticated");
  const second = (await rows("select (create_catalog('Segunda tienda')).id"))[0].id;
  await rows("update catalogs set store_data=$1 where id=$2", [{ name: "Segunda tienda", whatsapp: "5512345678", whatsapp_country_code: "52", settings: { showPrices: false } }, second]);
  const product = (await rows("insert into products(business_id,catalog_id,name,price,wholesale_price,quantity,sku) values ($1,$2,'Producto original',100,80,5,'SKU-1') returning id", [business, catalog]))[0].id;
  const siblingProduct = (await rows("insert into products(business_id,catalog_id,name,price) values ($1,$2,'Producto independiente',30) returning id", [business, second]))[0].id;
  await rows("select save_catalog_price_audience($1,$2,'VIP')", [catalog, audience]);
  await rows("update products set audience_prices=$1 where id=$2", [{ [audience]: 0 }, product]);
  const payload = { requestId: crypto.randomUUID(), catalogId: catalog, source: "digital", customerName: "Ana", customerPhone: "573001234567", customerAddress: "Calle 1", notes: "Entregar mañana", audienceId: "", items: [{ productId: product, quantity: 2, unit_price: 1 }] };
  await role("service_role");
  const digital = await submit(payload);
  assert.equal(digital.total, 200);
  assert.equal(digital.status, "pending");
  assert.equal(digital.source, "digital");
  assert.equal(digital.currency, "COP");
  assert.equal(digital.items[0].unit_price, 100);
  assert.equal((await submit(payload)).id, digital.id);
  await assert.rejects(submit({ ...payload, customerName: "Changed" }), /pedido cambió/);
  const pdf = await submit({ ...payload, requestId: crypto.randomUUID(), source: "pdf", audienceId: audience });
  assert.equal(pdf.total, 0);
  assert.equal(pdf.audience_name, "VIP");
  const independent = await submit({ ...payload, requestId: crypto.randomUUID(), catalogId: second, items: [{ productId: siblingProduct, quantity: 1 }] });
  assert.equal(independent.currency, "MXN");
  assert.equal(independent.show_prices, false);
  assert.equal(independent.catalog_name, "Segunda tienda");
  for (const bad of [
    { catalogId: second }, { items: [{ productId: product, quantity: 6 }] },
    { items: [{ productId: product, quantity: 1.5 }] }, { items: [] },
    { items: [{ productId: product, quantity: 1 }, { productId: product, quantity: 1 }] },
    { source: "whatsapp" }, { customerPhone: "bad" }, { customerName: "" }, { audienceId: "unknown" },
  ]) await assert.rejects(submit({ ...payload, ...bad, requestId: crypto.randomUUID() }));
  await role("authenticated");
  assert.equal((await rows("select * from catalog_orders")).length, 3);
  assert.equal((await rows("select * from catalog_orders where catalog_id=$1 and source='pdf'", [catalog])).length, 1);
  await rows("update catalog_orders set status='confirmed' where id=$1", [digital.id]);
  assert.equal((await rows("select status from catalog_orders where id=$1", [digital.id]))[0].status, "confirmed");
  await assert.rejects(rows("update catalog_orders set total=1 where id=$1", [digital.id]), /permission denied/);
  await assert.rejects(rows("update catalog_orders set catalog_id=$1 where id=$2", [second, digital.id]), /permission denied/);
  await assert.rejects(rows("delete from catalog_orders where id=$1", [digital.id]), /permission denied/);
  await assert.rejects(submit({ ...payload, requestId: crypto.randomUUID() }), /permission denied/);
  await role("authenticated", other);
  assert.equal((await rows("select * from catalog_orders")).length, 0);
  assert.equal((await rows("update catalog_orders set status='cancelled' where id=$1 returning id", [digital.id])).length, 0);
  await role("anon");
  await assert.rejects(rows("select * from catalog_orders"), /permission denied/);
  await assert.rejects(submit(payload), /permission denied/);
  await role("authenticated");
  await rows("update products set name='Nombre editado',price=150 where id=$1", [product]);
  await role("service_role");
  assert.equal((await submit(payload)).items[0].name, "Producto original");
  assert.equal((await submit(payload)).total, 200);
  await role("authenticated");
  await rows("update products set hidden=true where id=$1", [product]);
  await role("service_role");
  await assert.rejects(submit({ ...payload, requestId: crypto.randomUUID() }), /no disponible/);
  await role("authenticated");
  await rows("update products set hidden=false where id=$1", [product]);
  await rows("update catalogs set settings=$1 where id=$2", [{ audience: "wholesale" }, catalog]);
  await role("service_role");
  assert.equal((await submit({ ...payload, requestId: crypto.randomUUID() })).total, 160);
  for (let i = 0; i < 10; i++) await submit({ ...payload, requestId: crypto.randomUUID(), customerPhone: "573009999999" });
  await assert.rejects(submit({ ...payload, requestId: crypto.randomUUID(), customerPhone: "573009999999" }), /Demasiados pedidos/);
  await role("authenticated");
  await rows("update catalogs set status='archived' where id=$1", [second]);
  await role("service_role");
  await assert.rejects(submit({ ...payload, requestId: crypto.randomUUID(), catalogId: second, items: [{ productId: siblingProduct, quantity: 1 }] }), /no disponible/);
  await db.exec("reset role");
  await rows("update businesses set lifetime_plan='business' where id=$1", [business]);
  await role("authenticated");
  assert.equal((await rows("select * from catalog_orders")).length, 0);
  await role("service_role");
  await assert.rejects(submit({ ...payload, requestId: crypto.randomUUID() }), /no admite/);
  await db.exec("reset role");
  await rows("update businesses set lifetime_plan='subscription' where id=$1", [business]);
  await role("authenticated");
  await rows("delete from catalogs where id=$1", [second]);
  const historical = (await rows("select * from catalog_orders where id=$1", [independent.id]))[0];
  assert.equal(historical.catalog_id, null);
  assert.equal(historical.items[0].name, "Producto independiente");
  assert.equal(historical.catalog_name, "Segunda tienda");
  const link = new URL(pdfOrderUrl("https://example.com", "/catalogo/tienda?publico=vip", product));
  assert.equal(link.searchParams.get("publico"), "vip");
  assert.equal(link.searchParams.get("origen"), "pdf");
  assert.equal(link.searchParams.get("producto"), product);
  console.log("Orders: full migrations, PDF/digital attribution, independent catalogs, server prices, zero audience prices, currencies, stock validation, idempotency, status updates, RLS, rate limits, downgrade/restore and historical snapshots passed.");
} finally { await db.close(); }
