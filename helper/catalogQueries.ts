import type { SupabaseClient } from "@supabase/supabase-js";

const PAGE_SIZE = 500;

// Never publish a partial catalog if a later page fails. Queries must include a
// unique tie-breaker so products with the same sort_order stay on stable pages.
async function loadAllRows<T>(page: (from: number, to: number) => PromiseLike<{
  data: T[] | null;
  error: { message: string } | null;
}>) {
  const rows: T[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const result = await page(offset, offset + PAGE_SIZE - 1);
    if (result.error) throw result.error;
    const batch = result.data || [];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) return rows;
  }
}

export function loadLibraryRows(db: SupabaseClient, businessId: string, catalogId: string) {
  return loadAllRows((from, to) => {
    let query = db.from("products").select("*").eq("business_id", businessId);
    query = query.eq("catalog_id", catalogId);
    return query.order("sort_order").order("id").range(from, to);
  });
}

export function loadCatalogRows(db: SupabaseClient, catalogId: string) {
  return loadAllRows((from, to) => db.from("catalog_products")
    .select("sort_order,price_override,description_override,hidden_override,products(*)")
    .eq("catalog_id", catalogId).eq("included", true)
    .order("sort_order").order("product_id").range(from, to));
}
