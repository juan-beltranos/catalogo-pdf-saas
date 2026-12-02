import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const owner = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const audience = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const query = async (sql, values = []) => (await db.query(sql, values)).rows;
const migrationDir = new URL("../supabase/migrations/", import.meta.url);
try {
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key, raw_app_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
    create function auth.role() returns text language sql as $$select current_user::text$$;
    grant usage on schema auth, public to authenticated, anon;
    insert into auth.users(id) values ('${owner}'),('${other}');`);
  const files = (await readdir(migrationDir)).filter(file => file.endsWith(".sql")).sort();
  const latest = files.find(file => file.includes("independent_subscription_catalogs"));
  for (const file of files.filter(file => file < latest)) {
    const sql = (await readFile(new URL(file, migrationDir), "utf8")).replace("create extension if not exists pgcrypto;", "");
    await db.exec(sql);
  }
  const business = (await query("insert into businesses(owner_id,name) values ($1,'Original') returning id", [owner]))[0].id;
  await db.query("insert into businesses(owner_id,name) values ($1,'Other')", [other]);
  const primary = (await query("select id, public_slug from catalogs where business_id=$1 and is_primary", [business]))[0];
  await db.query("insert into subscriptions(business_id,status) values ($1,'active')", [business]);
  await db.exec(`set role authenticated; set test.uid='${owner}';`);
  await db.query("select save_price_audience($1,$2,'Legacy VIP')", [business, audience]);
  const oldEdition = (await query("select (create_catalog('Legacy edition')).id"))[0].id;
  const product = (await query("insert into products(business_id,name,price,audience_prices) values ($1,'Original product',100,$2) returning id", [business, { [audience]: 90 }]))[0].id;
  await db.query("insert into catalog_products(catalog_id,product_id,price_override,description_override) values ($1,$2,70,'Special')", [oldEdition, product]);
  await db.exec("reset role");
  await db.exec(await readFile(new URL(latest, migrationDir), "utf8"));
  for (const file of files.filter(file => file > latest)) await db.exec(await readFile(new URL(file, migrationDir), "utf8"));
  assert.equal((await query("select plan from businesses where id=$1", [business]))[0].plan, "subscription");
  assert.equal((await query("select public_slug from catalogs where id=$1", [primary.id]))[0].public_slug, primary.public_slug);
  const migrated = (await query("select * from products where catalog_id=$1", [oldEdition]))[0];
  assert.notEqual(migrated.id, product);
  assert.equal(Number(migrated.price), 70);
  assert.equal(migrated.description, "Special");
  assert.deepEqual(migrated.audience_prices, { [audience]: 90 });
  await db.exec(`set role authenticated; set test.uid='${owner}';`);
  const second = (await query("select (create_catalog('Independent')).id"))[0].id;
  const secondSlug = (await query("select public_slug from catalogs where id=$1", [second]))[0].public_slug;
  assert.equal(secondSlug, 'independent');
  await db.query("update businesses set name='Renamed primary' where id=$1", [business]);
  assert.equal((await query("select public_slug from catalogs where id=$1", [second]))[0].public_slug, secondSlug);
  await assert.rejects(db.query("select save_price_audience($1,$2,'Old RPC')", [business, audience]), /permission denied/);
  assert.deepEqual((await query("select store_data from catalogs where id=$1", [second]))[0].store_data, { name: 'Independent' });
  assert.equal((await query("select * from products where catalog_id=$1", [second])).length, 0);
  await db.query("update catalogs set store_data=$1 where id=$2", [{ name: "Second store", color: "#000000" }, second]);
  assert.equal((await query("select name from businesses where id=$1", [business]))[0].name, "Renamed primary");
  await db.query("select save_catalog_price_audience($1,$2,'VIP')", [second, audience]);
  const independentProduct = (await query("insert into products(business_id,catalog_id,name,price,audience_prices,categories) values ($1,$2,'Second',50,$3,ARRAY['Second category']) returning id", [business, second, { [audience]: 40 }]))[0].id;
  assert.equal((await query("select * from catalog_products where catalog_id=$1", [primary.id])).length, 1);
  await assert.rejects(db.query("insert into catalog_products(catalog_id,product_id) values ($1,$2)", [primary.id, independentProduct]), /otro catálogo/);
  await assert.rejects(db.query("update products set catalog_id=$1 where id=$2", [primary.id, independentProduct]), /mover/);
  const copy = (await query("select (duplicate_catalog($1,'Copy')).id", [second]))[0].id;
  const copied = (await query("select * from products where catalog_id=$1", [copy]))[0];
  assert.notEqual(copied.id, independentProduct);
  await db.query("update products set name='Edited copy',price=80 where id=$1", [copied.id]);
  assert.equal((await query("select name from products where id=$1", [independentProduct]))[0].name, "Second");
  await db.query("select save_catalog_price_audience($1,$2,'',true)", [copy, audience]);
  assert.deepEqual((await query("select audience_prices from products where id=$1", [independentProduct]))[0].audience_prices, { [audience]: 40 });
  await db.query("delete from catalogs where id=$1", [copy]);
  assert.equal((await query("select * from products where id=$1", [copied.id])).length, 0);
  await db.exec(`set test.uid='${other}';`);
  await assert.rejects(db.query("select duplicate_catalog($1,'Stolen')", [second]), /autorizado/);
  await assert.rejects(db.query("select save_catalog_price_audience($1,$2,'Stolen')", [second, audience]), /Suscripción/);
  assert.equal((await query("update products set price=1 where id=$1 returning id", [independentProduct])).length, 0);
  await db.exec(`set test.uid='${owner}';`);
  // Ordinary clients cannot promote their version.
  for (const requestedPlan of ["premium", "business", "subscription"]) {
    await db.query("update businesses set plan=$1,lifetime_plan=$1 where id=$2", [requestedPlan, business]);
    assert.equal((await query("select plan from businesses where id=$1", [business]))[0].plan, "subscription");
  }
  assert.equal((await query("select plan from businesses where id=$1", [business]))[0].plan, "subscription");
  for (const plan of ["basic", "pro", "premium"]) {
    await db.exec("reset role");
    await db.query("update businesses set lifetime_plan=$1 where id=$2", [plan, business]);
    await db.exec(`set role authenticated; set test.uid='${owner}';`);
    await assert.rejects(db.query("select create_catalog('Forbidden')"), /Suscripción/);
    await assert.rejects(db.query("select save_catalog_price_audience($1,$2,'VIP')", [primary.id, audience]), /Suscripción/);
    await assert.rejects(db.query("update products set audience_prices=$1 where id=$2", [{ [audience]: 2 }, product]), /Suscripción/);
    await assert.rejects(db.query("update products set name='Forbidden' where id=$1", [independentProduct]), /lectura/);
    await assert.rejects(db.query("delete from products where id=$1", [independentProduct]), /lectura/);
    await db.query("update products set name=$1 where id=$2", [plan + ' compatible', product]);
    assert.equal((await query("select name from products where id=$1", [product]))[0].name, plan + ' compatible');
    if (plan !== 'premium') {
      const categories = plan === 'basic' ? ['One'] : Array.from({ length: 10 }, (_, i) => 'Category ' + i);
      await db.query("update products set categories=$1 where id=$2", [categories, product]);
      await assert.rejects(db.query("insert into products(business_id,name,categories) values ($1,'Category overflow',ARRAY['Extra'])", [business]), /categorías|categoría/);
      await db.query("update products set categories='{}',featured=true,hidden=true where id=$1", [product]);
      assert.equal((await query("select featured from products where id=$1", [product]))[0].featured, false);
      const max = plan === 'basic' ? 20 : 200;
      await db.query("insert into products(business_id,catalog_id,name,price) select $1,$2,'Limit '||i,1 from generate_series(1,$3) i", [business, primary.id, max - 1]);
      await assert.rejects(db.query("insert into products(business_id,name,price) values ($1,'Overflow',1)", [business]), /productos/);
      await db.query("delete from products where catalog_id=$1 and id<>$2", [primary.id, product]);
    } else {
      await db.query("update products set featured=true,hidden=true where id=$1", [product]);
      assert.equal((await query("select featured from products where id=$1", [product]))[0].featured, true);
    }
  }
  await db.exec("reset role");
  await db.query("update businesses set lifetime_plan='business' where id=$1", [business]);
  await db.exec(`set role authenticated; set test.uid='${owner}';`);
  assert.equal((await query("select subscription_has_access($1) as access", [business]))[0].access, false);
  await assert.rejects(db.query("select create_catalog('Business extra')"), /Suscripción/);
  await assert.rejects(db.query("select duplicate_catalog($1,'Business copy')", [primary.id]), /Suscripción/);
  await assert.rejects(db.query("select save_catalog_price_audience($1,$2,'Business sibling')", [second, audience]), /Business o Suscripción/);
  await assert.rejects(db.query("update products set name='Business sibling edit' where id=$1", [independentProduct]), /lectura/);
  await db.query("select save_catalog_price_audience($1,$2,'Business VIP')", [primary.id, audience]);
  await db.query("update products set audience_prices=$1,featured=true,hidden=true where id=$2", [{ [audience]: 0 }, product]);
  await db.query("insert into products(business_id,catalog_id,name,price,categories,image_url) select $1,$2,'Business limit '||i,1,ARRAY['Business category '||i],'https://example.invalid/image.png' from generate_series(1,201) i", [business, primary.id]);
  assert.equal((await query("select count(*)::int as count from products where catalog_id=$1", [primary.id]))[0].count, 202);
  await db.query("delete from products where catalog_id=$1 and id<>$2", [primary.id, product]);
  const businessProduct = (await query("select * from products where id=$1", [product]))[0];
  assert.deepEqual(businessProduct.audience_prices, { [audience]: 0 });
  assert.equal(businessProduct.featured, true);
  assert.equal(businessProduct.hidden, true);
  await db.query("select save_catalog_price_audience($1,$2,'Business renamed')", [primary.id, audience]);
  assert.deepEqual((await query("select audience_prices from products where id=$1", [product]))[0].audience_prices, { [audience]: 0 });
  await db.query("select save_catalog_price_audience($1,$2,'',true)", [primary.id, audience]);
  assert.deepEqual((await query("select audience_prices from products where id=$1", [product]))[0].audience_prices, {});
  await db.exec(`set test.uid='${other}';`);
  await assert.rejects(db.query("select save_catalog_price_audience($1,$2,'Stolen Business')", [primary.id, audience]), /Business o Suscripción/);
  await db.exec("reset role");
  await db.query("update businesses set lifetime_plan='subscription' where id=$1", [business]);
  await db.exec(`set role authenticated; set test.uid='${owner}';`);
  assert.deepEqual((await query("select audience_prices from products where id=$1", [independentProduct]))[0].audience_prices, { [audience]: 40 });
  await db.query("update products set name='Restored' where id=$1", [independentProduct]);
  await db.exec("reset role");
  const newOwner = "33333333-3333-4333-8333-333333333333";
  await db.query("insert into auth.users(id,raw_app_meta_data) values ($1,$2)", [newOwner, { plan: "business" }]);
  await db.exec(`set role authenticated; set test.uid='${newOwner}';`);
  const registered = (await query("insert into businesses(owner_id,name,plan,lifetime_plan) values ($1,'New Business','subscription','subscription') returning id,plan,lifetime_plan", [newOwner]))[0];
  assert.equal(registered.plan, "business");
  assert.equal(registered.lifetime_plan, "business");
  assert.equal((await query("select count(*)::int as count from catalogs where business_id=$1 and is_primary", [registered.id]))[0].count, 1);
  await db.exec("set role anon");
  for (const table of ["businesses", "catalogs", "products", "catalog_products"]) {
    await assert.rejects(db.query(`select * from ${table}`), /permission denied/);
  }
  await db.exec(`set role authenticated; set test.uid='${other}';`);
  assert.equal((await query("select * from products where business_id=$1", [business])).length, 0);
  assert.equal((await query("select * from catalogs where business_id=$1", [business])).length, 0);
  assert.equal((await query("select * from businesses where id=$1", [business])).length, 0);
  await db.exec("set role anon");
  await assert.rejects(db.query("select create_catalog('Anonymous')"), /permission denied/);
  await db.exec("reset role");
  const token = "business-single-use-audit";
  const tokenRow = (await query("insert into registration_tokens(token_value,plan,max_uses) values ($1,'business',1) returning id", [token]))[0];
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    await assert.rejects(db.query("select * from claim_registration_token($1)", [token]), /permission denied/);
    await assert.rejects(db.query("select release_registration_token($1)", [tokenRow.id]), /permission denied/);
    await db.exec("reset role");
  }
  await db.exec("set role service_role");
  assert.equal((await query("select * from claim_registration_token($1)", [token]))[0].plan, "business");
  assert.equal((await query("select * from claim_registration_token($1)", [token])).length, 0);
  await db.query("select release_registration_token($1)", [tokenRow.id]);
  assert.equal((await query("select * from claim_registration_token($1)", [token])).length, 1);
  await db.exec("reset role");
  assert.equal((await query("select used_count from registration_tokens where id=$1", [tokenRow.id]))[0].used_count, 1);
  await db.query("update registration_tokens set enabled=false where id=$1", [tokenRow.id]);
  await db.exec("set role service_role");
  await db.query("select release_registration_token($1)", [tokenRow.id]);
  assert.equal((await query("select * from claim_registration_token($1)", [token])).length, 0);
  await db.exec("reset role");
  await db.query("update registration_tokens set enabled=true,expires_at='2000-01-01' where id=$1", [tokenRow.id]);
  await db.exec("set role service_role");
  assert.equal((await query("select * from claim_registration_token($1)", [token])).length, 0);
  console.log("Independent catalogs: full migration chain, legacy preservation, five versions including Business, limits, duplication, audience isolation, downgrade/restore, ownership and anonymous denial passed.");
} finally { await db.close(); }
