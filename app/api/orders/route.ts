import { createClient } from "@supabase/supabase-js";
import { isCatalogId } from "../../../helper/publicCatalog";
import { normalizeWaNumber } from "../../../helper/social";
import { formatCurrency } from "../../../constants";
import type { CatalogOrder } from "../../../lib/orders";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const allowedOrigins = new Set([new URL(request.url).origin]);
  const configuredOrigin = process.env.NEXT_PUBLIC_APP_ORIGIN || process.env.APP_ORIGIN;
  if (configuredOrigin) {
    try { allowedOrigins.add(new URL(configuredOrigin).origin); } catch { /* Keep the request origin when configuration is incomplete. */ }
  }
  if (origin && !allowedOrigins.has(origin)) return Response.json({ error: "Origen no permitido." }, { status: 403 });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return Response.json({ error: "El registro de pedidos no está disponible. Intenta más tarde." }, { status: 503 });
  try {
    const reader = request.body?.getReader();
    if (!reader) return Response.json({ error: "Pedido vacío." }, { status: 400 });
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 32768) { await reader.cancel(); return Response.json({ error: "El pedido es demasiado grande." }, { status: 413 }); }
      chunks.push(chunk.value);
    }
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
    catch { return Response.json({ error: "Pedido no válido." }, { status: 400 }); }
    if (!body || !isCatalogId(body.catalogId || "") || !isCatalogId(body.requestId || "") ||
      !["pdf", "digital"].includes(body.source) || !Array.isArray(body.items) || !body.items.length || body.items.length > 100 ||
      body.items.some((item: any) => !item || !isCatalogId(item.productId || "") || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 9999) ||
      typeof body.customerName !== "string" || !body.customerName.trim() || body.customerName.length > 120 ||
      typeof body.customerPhone !== "string" || !/^[0-9]{7,15}$/.test(body.customerPhone) ||
      (body.audienceId && (typeof body.audienceId !== "string" || body.audienceId.length > 120)) ||
      [body.customerAddress, body.notes].some(value => value != null && typeof value !== "string") ||
      (body.customerAddress?.length || 0) > 500 || (body.notes?.length || 0) > 2000) {
      return Response.json({ error: "Revisa los productos, tu nombre y tu número de celular." }, { status: 400 });
    }
    const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: cat, error: lookupError } = await db.from("catalogs").select("business_id,is_primary,store_data").eq("id", body.catalogId).eq("status", "active").maybeSingle();
    if (lookupError) throw lookupError;
    if (!cat) return Response.json({ error: "Catálogo no disponible." }, { status: 404 });
    const { data: account, error: accountError } = await db.from("businesses").select("plan,whatsapp,whatsapp_country_code").eq("id", cat.business_id).single();
    if (accountError) throw accountError;
    if (account.plan !== "subscription") return Response.json({ error: "Este catálogo no admite registro de pedidos." }, { status: 403 });
    const store = cat.is_primary ? account : cat.store_data;
    const phone = normalizeWaNumber(store.whatsapp || "", store.whatsapp_country_code);
    if (!phone) return Response.json({ error: "La tienda no tiene WhatsApp configurado." }, { status: 400 });
    const customerPhone = normalizeWaNumber(body.customerPhone, store.whatsapp_country_code);
    if (!/^[0-9]{7,15}$/.test(customerPhone)) return Response.json({ error: "Revisa tu número de celular." }, { status: 400 });
    // Send only supported fields; all prices and totals are resolved in Postgres.
    const { data, error } = await db.rpc("submit_catalog_order", { payload: {
      requestId: body.requestId, catalogId: body.catalogId, source: body.source,
      customerName: body.customerName.trim(), customerPhone,
      customerAddress: body.customerAddress?.trim() || "", notes: body.notes?.trim() || "",
      audienceId: body.audienceId || "",
      items: body.items.map((item: any) => ({ productId: item.productId, quantity: item.quantity })),
    } });
    if (error) {
      if (error.code === "P0001") return Response.json({ error: error.message }, { status: error.message.startsWith("Demasiados") ? 429 : 400 });
      throw error;
    }
    const order = data as CatalogOrder;
    const text = [
      `*NUEVO PEDIDO · ${order.reference}*`,
      ...(order.audience_name ? [`Público: ${order.audience_name}`] : []), "",
      ...order.items.map(item => `${item.quantity} × ${item.name}${item.sku ? ` (${item.sku})` : ""}${order.show_prices ? ` · ${formatCurrency(item.unit_price * item.quantity, order.currency)}` : ""}`),
      ...(order.show_prices ? ["", `*TOTAL: ${formatCurrency(order.total, order.currency)}*`] : []),
      "", `Nombre: ${order.customer_name}`, `Teléfono: +${order.customer_phone}`,
      ...(order.customer_address ? [`Entrega: ${order.customer_address}`] : []),
      ...(order.notes ? [`Notas: ${order.notes}`] : []), "", "Quedo atento a la confirmación de disponibilidad y entrega.",
    ].join("\n");
    return Response.json({ reference: order.reference, whatsappUrl: `https://wa.me/${phone}?text=${encodeURIComponent(text)}` }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Order submission failed:", error);
    return Response.json({ error: "No pudimos registrar el pedido. Intenta de nuevo; tu carrito se conserva." }, { status: 503 });
  }
}
