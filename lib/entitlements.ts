import { getPlan, type PlanId } from "./plans.ts";

export interface FeatureOverride {
  featureKey: keyof Entitlements;
  enabled?: boolean | null;
  limitValue?: number | null;
  expiresAt?: string | null;
}

export interface Entitlements {
  lifetimePlan: PlanId;
  subscriptionActive: boolean;
  canUseAudiencePrices: boolean;
  maxProducts: number | null;
  maxCategories: number | null;
  maxImages: number | null;
  canCustomizeBrand: boolean;
  canImportExcel: boolean;
  canExportExcel: boolean;
  canUsePremiumProductTools: boolean;
  canUseAdvancedLayouts: boolean;
  canCreateMultipleCatalogs: boolean;
  maxCatalogs: number | null;
  canDuplicateCatalogs: boolean;
}

const isFuture = (value?: string | null, now = new Date()) => {
  if (!value) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && time > now.getTime();
};

export const getEffectiveEntitlements = (
  lifetimePlan: unknown,
  _legacySubscription?: unknown,
  overrides: FeatureOverride[] = [],
  now = new Date(),
): Entitlements => {
  const plan = getPlan(lifetimePlan);
  const subscribed = plan.id === "subscription";
  const result: Entitlements = {
    lifetimePlan: plan.id,
    subscriptionActive: subscribed,
    canUseAudiencePrices: subscribed || plan.id === "business",
    maxProducts: subscribed ? null : plan.products,
    maxCategories: subscribed ? null : plan.categories,
    maxImages: subscribed ? null : plan.images,
    canCustomizeBrand: subscribed || plan.customization,
    canImportExcel: subscribed || plan.excel,
    canExportExcel: subscribed || plan.excel,
    canUsePremiumProductTools: subscribed || plan.premiumProductTools,
    canUseAdvancedLayouts: subscribed || plan.advancedLayouts,
    canCreateMultipleCatalogs: subscribed,
    maxCatalogs: subscribed ? null : 1,
    canDuplicateCatalogs: subscribed,
  };

  // The assigned Subscription version enables all features. Historical
  // subscription periods no longer participate in authorization.
  if (subscribed) return result;

  for (const override of overrides) {
    if (override.expiresAt && !isFuture(override.expiresAt, now)) continue;
    const key = override.featureKey;
    if (["subscriptionActive", "canUseAudiencePrices", "canCreateMultipleCatalogs", "canDuplicateCatalogs", "canUseProductLibrary", "maxCatalogs"].includes(key)) continue;
    if (!(key in result)) continue;
    if (typeof result[key] === "boolean" && override.enabled !== null && override.enabled !== undefined) {
      (result[key] as boolean) = override.enabled;
    } else if ((typeof result[key] === "number" || result[key] === null) && override.limitValue !== undefined) {
      (result[key] as number | null) = override.limitValue;
    }
  }
  return result;
};

export const hasFeature = (entitlements: Entitlements, feature: keyof Entitlements) =>
  entitlements[feature] === true;

export const getFeatureLimit = (entitlements: Entitlements, feature: keyof Entitlements) => {
  const value = entitlements[feature];
  return typeof value === "number" || value === null ? value : undefined;
};
