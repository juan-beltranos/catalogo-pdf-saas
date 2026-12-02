import type { Product } from "../types";
import { audienceProduct } from "./audiencePrices";

// Apply visibility and resolve prices before crossing the server/client boundary.
export function publicProducts(products: Product[], audienceId = ""): Product[] {
  return products.filter(product => !product.hidden).map(product => {
    const resolved = audienceProduct(product, audienceId);
    return {
      id: resolved.id, name: resolved.name, sku: resolved.sku,
      price: resolved.price, originalPrice: resolved.originalPrice,
      description: resolved.description, category: resolved.category,
      categories: resolved.categories, image: resolved.image,
      order: resolved.order, featured: resolved.featured, quantity: resolved.quantity,
    };
  });
}
