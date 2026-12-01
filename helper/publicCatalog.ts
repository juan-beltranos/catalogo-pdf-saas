import type { Metadata } from "next";

export const isCatalogId = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export function publicCatalogPath(identifier: string, audienceId = "") {
  return `/catalogo/${encodeURIComponent(identifier)}${audienceId ? `?publico=${encodeURIComponent(audienceId)}` : ""}`;
}

export function catalogShareMetadata({ name, catalogName, logo, path, origin }: {
  name: string; catalogName: string; logo?: string; path: string; origin: string;
}): Metadata {
  const title = name || catalogName || "Catálogo digital";
  const description = `Explora el catálogo de ${title} y realiza tu pedido por WhatsApp.`;
  const url = new URL(path, origin).href;
  const images = logo && /^https?:\/\//i.test(logo) ? [{ url: logo, alt: `Logo de ${title}` }] : [];
  return {
    title, description, alternates: { canonical: url },
    openGraph: { type: "website", title, description, siteName: title, locale: "es_CO", url, images },
    twitter: { card: "summary", title, description, images: images.map(image => image.url) },
  };
}
