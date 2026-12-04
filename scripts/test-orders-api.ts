import assert from "node:assert/strict";
import { POST } from "../app/api/orders/route";

const originalFetch = globalThis.fetch;
const previousUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const previousKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://orders-test.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-key";
const catalogId = "11111111-1111-4111-8111-111111111111";
const productId = "22222222-2222-4222-8222-222222222222";
let plan = "subscription";
let rpcFailure = false;
let showPrices = true;
let rpcPayload: any;
let calls = 0;
globalThis.fetch = async (input, options) => {
  calls++;
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  assert.equal(url.origin, "https://orders-test.supabase.co");
  if (url.pathname.endsWith("/catalogs")) return Response.json([{ business_id: "business", is_primary: false, store_data: { whatsapp: "5512345678", whatsapp_country_code: "52" } }]);
  if (url.pathname.endsWith("/businesses")) return Response.json({ plan, whatsapp: "3001234567", whatsapp_country_code: "57" });
  assert.ok(url.pathname.endsWith("/rpc/submit_catalog_order"));
  rpcPayload = JSON.parse(String(options?.body)).payload;
  if (rpcFailure) return Response.json({ code: "P0001", message: "Demasiados pedidos. Espera unos minutos e intenta de nuevo" }, { status: 400 });
  return Response.json({ reference: "PED-TEST", catalog_name: "Segunda tienda", source: rpcPayload.source, audience_name: "VIP", customer_name: "Ana", customer_phone: "573001234567", customer_address: "Calle 1", notes: "Sin bolsa", currency: "MXN", show_prices: showPrices, items: [{ name: "Producto", sku: "P-1", quantity: 2, unit_price: 25 }], total: 50 });
};
const payload = { requestId: crypto.randomUUID(), catalogId, source: "pdf", customerName: " Ana ", customerPhone: "525512345678", customerAddress: "Calle 1", notes: "Sin bolsa", audienceId: "vip", total: 1, businessId: "forged", items: [{ productId, quantity: 2, price: 0 }] };
const send = (body: unknown, origin = "https://app.test") => POST(new Request("https://app.test/api/orders", { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body) }));
try {
  assert.equal((await send(payload, "https://other.test")).status, 403);
  for (const bad of [{ customerPhone: "invalid" }, { customerName: "" }, { source: "unknown" }, { items: [] }, { items: [{ productId, quantity: 0 }] }, { notes: "a".repeat(2001) }, { catalogId: "bad" }]) {
    assert.equal((await send({ ...payload, ...bad })).status, 400);
  }
  assert.equal((await POST(new Request("https://app.test/api/orders", { method: "POST", body: "a".repeat(32769) }))).status, 413);
  assert.equal((await POST(new Request("https://app.test/api/orders", { method: "POST", body: "invalid json" }))).status, 400);
  assert.equal(calls, 0, "Invalid requests must never reach Supabase");
  let response = await send(payload);
  assert.equal(response.status, 200);
  let result = await response.json();
  assert.deepEqual(Object.keys(result).sort(), ["reference", "whatsappUrl"]);
  const whatsapp = new URL(result.whatsappUrl);
  assert.equal(whatsapp.pathname, "/525512345678", "Use the independent catalog's phone");
  assert.doesNotMatch(whatsapp.searchParams.get("text")!, /Catálogo:|Origen:|Segunda tienda|Catálogo PDF/);
  assert.equal(rpcPayload.source, "pdf");
  assert.match(whatsapp.searchParams.get("text")!, /TOTAL/);
  assert.equal(rpcPayload.customerName, "Ana");
  assert.equal(rpcPayload.customerPhone, "525512345678", "Do not duplicate an existing store country code");
  assert.equal(rpcPayload.total, undefined);
  assert.equal(rpcPayload.businessId, undefined);
  assert.deepEqual(rpcPayload.items, [{ productId, quantity: 2 }]);
  response = await send({ ...payload, customerPhone: "5512345678" });
  assert.equal(response.status, 200);
  assert.equal(rpcPayload.customerPhone, "525512345678", "Infer the customer's country code from the independent store");
  showPrices = false;
  response = await send({ ...payload, source: "digital" });
  result = await response.json();
  assert.doesNotMatch(new URL(result.whatsappUrl).searchParams.get("text")!, /Catálogo:|Origen:|Segunda tienda|Catálogo digital/);
  assert.equal(rpcPayload.source, "digital");
  assert.doesNotMatch(new URL(result.whatsappUrl).searchParams.get("text")!, /TOTAL|\$|50/);
  rpcFailure = true;
  assert.equal((await send(payload)).status, 429);
  plan = "business";
  assert.equal((await send(payload)).status, 403);
  console.log("Orders API: input/body/origin validation, plan gating, independent store WhatsApp, price field stripping, PDF/digital messages, hidden prices and rate-limit responses passed.");
} finally {
  globalThis.fetch = originalFetch;
  if (previousUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL; else process.env.NEXT_PUBLIC_SUPABASE_URL = previousUrl;
  if (previousKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY; else process.env.SUPABASE_SERVICE_ROLE_KEY = previousKey;
}
