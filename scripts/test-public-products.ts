import assert from "node:assert/strict";
import { publicProducts } from "../helper/publicProducts";
import type { Product } from "../types";

const source: Product[] = [
  { id: "visible", name: "Visible", price: 100, originalPrice: 120, description: "Visible description", audiencePrices: { vip: 0, distributors: 60 }, wholesalePrice: 50, imageId: "private-key" },
  { id: "fallback", name: "General price", price: 200, description: "", quantity: undefined },
  { id: "hidden", name: "Private product", price: 999, description: "Private description", hidden: true, audiencePrices: { vip: 1 } },
];
const vip = publicProducts(source, "vip");
assert.deepEqual(vip.map(product => [product.id, product.price]), [["visible", 0], ["fallback", 200]]);
assert.equal(vip[0].originalPrice, undefined);
assert.equal(vip[1].quantity, undefined);
assert.equal(publicProducts(source)[0].price, 100);
assert.equal(publicProducts(source, "unknown")[0].price, 100);
const discounted = publicProducts([{ ...source[0], audienceOriginalPrices: { vip: 200, distributors: 300 } }], "vip");
assert.equal(discounted[0].originalPrice, 200);
assert.equal(discounted[0].price, 0);
assert.ok(!JSON.stringify(discounted).includes("audienceOriginalPrices"));
assert.ok(!JSON.stringify(discounted).includes("distributors"));
const serialized = JSON.stringify(vip);
for (const secret of ["audiencePrices", "wholesalePrice", "imageId", "private-key", "Private product", "Private description", "distributors"]) assert.ok(!serialized.includes(secret), secret);
assert.equal(source[0].price, 100);
assert.deepEqual(source[0].audiencePrices, { vip: 0, distributors: 60 });
console.log("Public payload: hidden products excluded, selected/zero/fallback prices, private fields removed and source preserved.");
