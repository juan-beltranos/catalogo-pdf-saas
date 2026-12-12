import type { Product, PriceAudience } from "../types";
export const audienceColumn = (name: string) => 'publico_' + name.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
export function parseAudiencePrice(value: unknown): number {
 if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : NaN;
 let text = String(value).trim().replace(/^[$€£]\s*/, "").replace(/\s/g, "");
 if (!/^\d+(?:[.,]\d+)*$/.test(text)) return NaN;
 const separators = text.match(/[.,]/g) || [];
 const decimal = text.includes(".") && text.includes(",")
   ? (text.lastIndexOf(".") > text.lastIndexOf(",") ? "." : ",")
   : separators.length === 1 && text.split(/[.,]/)[1].length !== 3 ? separators[0] : undefined;
 if (decimal) {
   const parts = text.split(decimal);
   if (parts.length !== 2) return NaN;
   const whole = parts[0];
   if (/[.,]/.test(whole) && !/^\d{1,3}(?:[.,]\d{3})+$/.test(whole)) return NaN;
   text = whole.replace(/[.,]/g, "") + "." + parts[1];
 } else {
   if (separators.length && !/^\d{1,3}(?:[.,]\d{3})+$/.test(text)) return NaN;
   text = text.replace(/[.,]/g, "");
 }
 const amount = Number(text);
 return Number.isFinite(amount) && amount >= 0 ? amount : NaN;
}
export function audienceProduct(product: Product, audienceId: string): Product {
 if (!audienceId) return product;
 const customPrice = product.audiencePrices?.[audienceId];
 const hasPrice = typeof customPrice === "number" && Number.isFinite(customPrice) && customPrice >= 0;
 const price = hasPrice ? customPrice : product.price;
 const customOriginal = product.audienceOriginalPrices?.[audienceId];
 const originalPrice = customOriginal === undefined ? (hasPrice ? undefined : product.originalPrice) : customOriginal;
 return { ...product, price, originalPrice: typeof originalPrice === "number" && Number.isFinite(originalPrice) && originalPrice > price ? originalPrice : undefined };
}
export function readAudiencePrices(row: Record<string, unknown>, audiences: PriceAudience[], parse: (value: unknown) => number) {
 const prices: Record<string, number> = {};
 for (const audience of audiences) {
  const key = Object.keys(row).find(key => /^publico_/i.test(key) && audienceColumn(key.replace(/^publico_/i, "")) === audienceColumn(audience.name));
  if (!key || row[key] == null || String(row[key]).trim() === "") continue;
  if (!/\d/.test(String(row[key]))) throw new Error('Precio inválido en ' + key);
  const value = parse(row[key]);
  if (!Number.isFinite(value) || value < 0) throw new Error('Precio inválido en ' + key);
  prices[audience.id] = value;
 }
 return prices;
}
