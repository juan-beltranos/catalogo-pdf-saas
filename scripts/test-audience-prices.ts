import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { audienceColumn, audienceProduct, parseAudiencePrice, readAudiencePrices } from "../helper/audiencePrices";
import type { Product } from "../types";

const audiences = [{ id: "a", name: "Público revendedores" }, { id: "b", name: "VIP" }];
const product: Product = { id: "p", name: "Producto", description: "", price: 100, originalPrice: 120, audiencePrices: { a: 80, b: 0 } };
assert.equal(audienceProduct(product, "a").price, 80);
assert.equal(audienceProduct(product, "a").originalPrice, undefined);
assert.equal(audienceProduct(product, "b").price, 0);
assert.equal(audienceProduct(product, "missing").price, 100);
assert.equal(product.price, 100);
const discounted: Product = { ...product, audienceOriginalPrices: { a: 160, b: 100 } };
assert.deepEqual([audienceProduct(discounted, "a").price, audienceProduct(discounted, "a").originalPrice], [80, 160]);
assert.equal(audienceProduct(discounted, "b").originalPrice, 100);
assert.equal(audienceProduct(discounted, "missing").originalPrice, 120);
assert.equal(audienceProduct(discounted, "").originalPrice, 120);
assert.equal(audienceProduct({ ...discounted, audienceOriginalPrices: { a: 70 } }, "a").originalPrice, undefined);
assert.equal(audienceProduct({ ...product, audienceOriginalPrices: { missing: 250 } }, "missing").originalPrice, 250);
assert.equal(discounted.originalPrice, 120);
assert.equal(discounted.audienceOriginalPrices?.a, 160);
assert.equal(audienceColumn(" Público revendedores "), "publico_publico_revendedores");
for (const [input, expected] of [[20000, 20000], ["$20.000", 20000], ["20,000", 20000], ["20.000,50", 20000.5], ["20000.50", 20000.5], ["0", 0]] as const) assert.equal(parseAudiencePrice(input), expected);
for (const invalid of ["abc", "1..2", "1.2.3", "-10", -1, Infinity, "12abc", "1,23,456"]) assert.ok(Number.isNaN(parseAudiencePrice(invalid)), String(invalid));

const book = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet([
  { id: "p", [audienceColumn(audiences[0].name)]: 75, publico_vip: 0 },
  { id: "p", [audienceColumn(audiences[0].name)]: "", publico_vip: "" },
]), "Productos");
const roundtrip = XLSX.read(XLSX.write(book, { type: "buffer", bookType: "xlsx" }));
const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(roundtrip.Sheets.Productos, { defval: "", raw: false });
assert.deepEqual(readAudiencePrices(rows[0], audiences, parseAudiencePrice), { a: 75, b: 0 });
assert.deepEqual({ ...product.audiencePrices, ...readAudiencePrices(rows[1], audiences, parseAudiencePrice) }, product.audiencePrices);
assert.throws(() => readAudiencePrices({ publico_vip: "invalid" }, audiences, parseAudiencePrice));
assert.deepEqual(readAudiencePrices(rows[0], [{ ...audiences[0], name: "Nuevo nombre" }, audiences[1]], parseAudiencePrice), { b: 0 });
assert.equal(audienceProduct(product, audiences[0].id).price, 80); // Renaming keeps the ID and price.
console.log("Audience prices: resolution, zero, fallback, validation, stable IDs and Excel roundtrip passed.");
