import { getEffectiveEntitlements } from "../../../lib/entitlements";
import { publicProducts } from "../../../helper/publicProducts";
import { loadCatalogRows } from "../../../helper/catalogQueries";
import { createClient } from "@supabase/supabase-js";
import { cache } from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { catalogShareMetadata, isCatalogId, publicCatalogPath } from "../../../helper/publicCatalog";
import { DigitalCatalog } from "../../../components/DigitalCatalog";
import type { Product, StoreInfo } from "../../../types";

export const dynamic = "force-dynamic";

type CatalogPageProps = { params: Promise<{ id: string }>; searchParams: Promise<{ publico?: string | string[]; origen?: string | string[]; producto?: string | string[] }> };

const loadPublicCatalog = cache(async (identifier: string) => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  // This runs only on the server. The service key avoids relying on public
  // table policies; never pass it to the client component.
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return null;
  const db = createClient(url, key, { auth: { persistSession: false } });
  const { data: catalog, error: catalogError } = await db.from("catalogs").select("id,name,business_id,template_id,settings,is_primary,public_slug,store_data")
    .eq(isCatalogId(identifier) ? "id" : "public_slug", identifier).eq("status", "active").maybeSingle();
  if (catalogError) throw catalogError;
  if (!catalog) return { db, catalog: null, business: null, ordersEnabled: false };
  const { data: business, error } = await db.from("businesses").select("name,whatsapp,whatsapp_country_code,facebook,instagram,additional_info,color,template_id,logo_url,header_image_url,cover_image_url,settings,price_audiences,plan")
    .eq("id", catalog.business_id).maybeSingle();
  if (error) throw error;
  const store = catalog.is_primary ? business : catalog.store_data;
  if (store && !getEffectiveEntitlements(business?.plan).canUseAudiencePrices) store.price_audiences = [];
  return { db, catalog, business: store, ordersEnabled: business?.plan === "subscription" };
});

export async function generateMetadata({ params, searchParams }: CatalogPageProps): Promise<Metadata> {
  const { id } = await params;
  const data = await loadPublicCatalog(id).catch(() => null);
  if (!data?.catalog || !data.business) return { title: "Catálogo no disponible", robots: { index: false, follow: false } };
  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host") || requestHeaders.get("host") || "localhost:3000";
  const protocol = requestHeaders.get("x-forwarded-proto") || (host.startsWith("localhost") ? "http" : "https");
  const origin = process.env.NEXT_PUBLIC_APP_ORIGIN || process.env.APP_ORIGIN || `${protocol}://${host}`;
  const query = (await searchParams).publico;
  const audienceId = Array.isArray(query) ? query[0] : query;
  if (audienceId && !data.business.price_audiences?.some((a: { id: string }) => a.id === audienceId)) notFound();
  return catalogShareMetadata({ name: data.business.name, catalogName: data.catalog.name, logo: data.business.logo_url,
    path: publicCatalogPath(data.catalog.public_slug || data.catalog.id, audienceId), origin });
}

export default async function DigitalCatalogPage({ params, searchParams }: CatalogPageProps) {
  const { id } = await params;
  const queryParams = await searchParams;
  const publicParam = queryParams.publico;
  const orderSource = queryParams.origen === "pdf" ? "pdf" : "digital";
  const initialProductId = typeof queryParams.producto === "string" ? queryParams.producto : undefined;
  const audienceId = Array.isArray(publicParam) ? publicParam[0] : publicParam;
  let data: Awaited<ReturnType<typeof loadPublicCatalog>>;
  try { data = await loadPublicCatalog(id); }
  catch (error) {
    console.error("Digital catalog lookup failed:", error);
    return <CatalogMessage title="No se pudo cargar el catálogo" detail="Revisa la conexión del servidor con Supabase e intenta de nuevo." />;
  }
  if (!data) return <CatalogMessage title="Catálogo no disponible" detail="Falta configurar la conexión de Supabase en el servidor." />;
  const { db, catalog, business } = data;
  if (!catalog || !business) notFound();
  if (catalog.public_slug && id !== catalog.public_slug) {
    const destination = new URL(publicCatalogPath(catalog.public_slug, audienceId), "https://catalog.local");
    if (orderSource === "pdf") destination.searchParams.set("origen", "pdf");
    if (initialProductId) destination.searchParams.set("producto", initialProductId);
    redirect(destination.pathname + destination.search);
  }
  let links: Awaited<ReturnType<typeof loadCatalogRows>>;
  try { links = await loadCatalogRows(db, catalog.id); }
  catch (error) {
    console.error("Digital catalog products lookup failed:", error);
    return <CatalogMessage title="No se pudo cargar el catálogo" detail="Revisa la conexión del servidor con Supabase e intenta de nuevo." />;
  }
  const storeInfo: StoreInfo = {
    name: business.name || "", whatsapp: business.whatsapp || "", whatsappCountryCode: business.whatsapp_country_code,
    facebook: business.facebook || "", instagram: business.instagram || "", additionalInfo: business.additional_info || "",
    color: business.color || "#3b82f6", templateId: business.template_id || catalog.template_id || "minimalist",
    logo: business.logo_url || "", headerImage: business.header_image_url || "", coverImage: business.cover_image_url || "",
    ...(business.settings || {}), priceAudiences: business.price_audiences || [],
  };
  const audience = audienceId ? storeInfo.priceAudiences?.find(item => item.id === audienceId) : undefined;
  if (audienceId && !audience) notFound();
  const products: Product[] = (links || []).flatMap((link: any) => {
    const row = Array.isArray(link.products) ? link.products[0] : link.products;
    if (!row) return [];
    if (link.hidden_override ?? row.hidden) return [];
    return [{ id: row.id, name: row.name, sku: row.sku || "", price: link.price_override == null ? (catalog.settings?.audience === "wholesale" ? Number(row.wholesale_price ?? row.price) : Number(row.price)) : Number(link.price_override),
      audiencePrices: row.audience_prices || {},
      audienceOriginalPrices: row.audience_original_prices || {},
      originalPrice: row.original_price == null ? undefined : Number(row.original_price), description: link.description_override ?? row.description ?? "",
      category: row.category || "", categories: row.categories,  image: row.image_url || "", order: Number(row.sort_order) || 0, featured: row.featured,
      hidden: link.hidden_override ?? row.hidden, quantity: row.quantity == null ? undefined : Number(row.quantity) }];
  }).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  return <DigitalCatalog key={`${catalog.id}:${audience?.id || ""}:${initialProductId || ""}:${orderSource}`} catalogName={catalog.name} storeInfo={storeInfo} products={publicProducts(products, audience?.id)} audienceName={audience?.name} catalogId={catalog.id} audienceId={audience?.id} ordersEnabled={data.ordersEnabled} orderSource={orderSource} initialProductId={initialProductId} />;
}

function CatalogMessage({ title, detail }: { title: string; detail: string }) {
  return <main className="grid min-h-screen place-items-center bg-slate-50 p-6 text-center"><section className="max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm"><h1 className="text-xl font-bold text-slate-900">{title}</h1><p className="mt-2 text-sm text-slate-600">{detail}</p></section></main>;
}
