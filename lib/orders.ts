import type { CatalogCurrency } from "../helper/social";

export const orderStatuses = {
  pending: "Pendiente", confirmed: "Confirmado", preparing: "En preparación",
  completed: "Completado", cancelled: "Cancelado",
} as const;
export type OrderStatus = keyof typeof orderStatuses;
export type OrderSource = "pdf" | "digital";
export interface OrderItem {
  product_id: string; name: string; sku: string; quantity: number; unit_price: number;
}
export interface CatalogOrder {
  id: string; reference: string; business_id: string; catalog_id: string | null;
  catalog_name: string; source: OrderSource; status: OrderStatus; created_at: string;
  customer_name: string; customer_phone: string; customer_address: string; notes: string;
  audience_name: string; currency: CatalogCurrency; show_prices: boolean;
  items: OrderItem[]; total: number;
}

export function pdfOrderUrl(origin: string, catalogPath: string, productId: string) {
  const url = new URL(catalogPath, origin);
  url.searchParams.set("origen", "pdf");
  url.searchParams.set("producto", productId);
  return url.href;
}
