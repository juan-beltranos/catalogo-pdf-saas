import assert from "node:assert/strict";
import { getEffectiveEntitlements } from "../lib/entitlements.ts";
import { PLANS, isPlanId } from "../lib/plans.ts";
for (const plan of ["basic", "pro", "premium", "business", "subscription"]) {
  assert.equal(isPlanId(plan), true);
  const access = getEffectiveEntitlements(plan);
  assert.equal(access.maxProducts, PLANS[plan].products);
  assert.equal(access.maxCategories, PLANS[plan].categories);
  assert.equal(access.canCustomizeBrand, PLANS[plan].customization);
  assert.equal(access.canImportExcel, PLANS[plan].excel);
  assert.equal(access.canUsePremiumProductTools, PLANS[plan].premiumProductTools);
  assert.equal(access.canUseAdvancedLayouts, PLANS[plan].advancedLayouts);
  for (const feature of ["subscriptionActive", "canCreateMultipleCatalogs", "canDuplicateCatalogs"]) {
    assert.equal(access[feature], plan === "subscription");
  }
  const overridden = getEffectiveEntitlements(plan, { status: "active", currentPeriodEnd: "2099-01-01" }, [
    { featureKey: "canUseAudiencePrices", enabled: true },
    { featureKey: "canCreateMultipleCatalogs", enabled: true },
    { featureKey: "canDuplicateCatalogs", enabled: true },
  ]);
  assert.equal(access.canUseAudiencePrices, plan === "business" || plan === "subscription");
  assert.equal(overridden.canUseAudiencePrices, plan === "business" || plan === "subscription");
  assert.equal(overridden.canCreateMultipleCatalogs, plan === "subscription");
  assert.equal(overridden.canDuplicateCatalogs, plan === "subscription");
}
assert.equal(isPlanId("invalid"), false);
assert.equal(getEffectiveEntitlements("invalid").lifetimePlan, "basic");
assert.equal(getEffectiveEntitlements("basic", null, [{ featureKey: "maxProducts", limitValue: 75 }]).maxProducts, 75);
console.log("Entitlements: five versions, existing features and subscription-only permissions passed.");
