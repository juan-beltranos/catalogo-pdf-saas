
import type { WaCountryCode } from "./helper/social";

export interface PriceAudience { id: string; name: string; }

export interface Product {
  audiencePrices?: Record<string, number>;
  audienceOriginalPrices?: Record<string, number>;
  id: string;
  name: string;
  price: number;
  wholesalePrice?: number;
  description: string;
  category?: string;
  categories?: string[];
  image?: string; // base64 o url
  imageId?: string; // apunta a IndexedDB
  imageUnavailable?: boolean; // referencia heredada que no puede reconstruirse
  order?: number;
  featured?: boolean;
  hidden?: boolean;
  quantity?: number;
  originalPrice?: number;
  sku?: string;
}

export type TemplateId = 'minimalist' | 'classic' | 'modern';
export type ImageFit = 'contain' | 'cover' | 'cover-top' | 'square-contain' | 'tall-cover';

export interface StoreInfo {
  priceAudiences?: PriceAudience[];
  name: string;
  whatsapp: string;
  whatsappCountryCode?: WaCountryCode;
  facebook?: string;
  instagram?: string;
  additionalInfo?: string;
  color: string;
  logo?: string;
  logoKey?: string;
  templateId: TemplateId;
  showPrices?: boolean;
  showQuantityInPdf?: boolean;
  showWatermarkInPdf?: boolean;
  imageFit?: ImageFit;
  headerMode?: 'color' | 'image';
  headerImage?: string;
  headerImageKey?: string;
  coverImage?: string;
  coverImageKey?: string;
  pdfProductsPerPage?: number;
}

export type ViewMode = 'editor' | 'preview';
export type CatalogAudience = 'retail' | 'wholesale';

export interface CatalogSummary {
  logoUrl?: string;
  brandColor?: string;
  publicSlug?: string;
  id: string;
  businessId: string;
  name: string;
  description: string;
  status: 'active' | 'archived';
  isPrimary: boolean;
  templateId: TemplateId;
  settings: Record<string, unknown>;
  audience: CatalogAudience;
  productCount: number;
  updatedAt: string;
  readOnly: boolean;
}
