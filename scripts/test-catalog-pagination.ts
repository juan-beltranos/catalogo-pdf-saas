import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import WebSocket from "ws";
import { loadCatalogRows, loadLibraryRows } from "../helper/catalogQueries";

// Exercise the real SDK query builder against a Data API with a 1000-row cap.
for (const load of [loadLibraryRows, loadCatalogRows]) {
  for (const total of [0, 20, 500, 1000, 1036, 2501]) {
    const source = Array.from({ length: total }, (_, id) => ({ id: String(id), sort_order: 0 }));
    const offsets: number[] = [];
    let failAt: number | undefined;
    const db = createClient("https://pagination.example.invalid", "test-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      realtime: { transport: WebSocket },
      global: { fetch: async (input) => {
        const url = new URL(String(input));
        const from = Number(url.searchParams.get("offset"));
        const limit = Number(url.searchParams.get("limit"));
        offsets.push(from);
        assert.equal(limit, 500);
        const library = load === loadLibraryRows;
        assert.equal(url.pathname, library ? "/rest/v1/products" : "/rest/v1/catalog_products");
        assert.equal(url.searchParams.get(library ? "business_id" : "catalog_id"), "eq.owner");
        if (library) assert.equal(url.searchParams.get("catalog_id"), "eq.selected");
        assert.equal(url.searchParams.get("order"), library ? "sort_order.asc,id.asc" : "sort_order.asc,product_id.asc");
        if (!library) assert.equal(url.searchParams.get("included"), "eq.true");
        if (from === failAt) return new Response(JSON.stringify({ message: "Page unavailable", code: "42501" }), { status: 403 });
        return new Response(JSON.stringify(source.slice(from, from + Math.min(limit, 1000))), { status: 200 });
      } },
    });
    const run = () => load === loadLibraryRows ? loadLibraryRows(db, "owner", "selected") : loadCatalogRows(db, "owner");
    assert.deepEqual(await run(), source, `Must load all ${total} rows`);
    assert.equal(offsets.length, Math.floor(total / 500) + 1);
    assert.equal(new Set(offsets).size, offsets.length);
    // Reloads must keep the same products, including everything beyond 1000.
    assert.deepEqual(await run(), source);
    if (total > 1000) {
      failAt = 1000;
      await assert.rejects(run(), { message: "Page unavailable" });
    }
  }
}
console.log("CATALOG_PAGINATION_OK library/catalog queries, 1036+ rows, reloads, stable ordering, empty/exact pages, later-page errors");
