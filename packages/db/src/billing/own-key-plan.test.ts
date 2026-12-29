// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { BRANDS } from "@rakazo/contracts/brand";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  billingConfiguration,
  byokTierPriceCents,
  byokTierTerms,
  customerPriceUsd,
  isUnifiedPlanPrice,
} from "./billing-configuration.js";

const own = BRANDS.agental.ownKeyPlan;
afterEach(() => vi.unstubAllEnvs());

describe("a brand that sells one own-key plan", () => {
  it("sells it in Standard's place, and no other tier", () => {
    expect(byokTierPriceCents("standard", "month", own)).toBe(9900);
    expect(byokTierPriceCents("standard", "year", own)).toBe(99000);
    for (const tier of ["pro", "max", "ultra"] as const) {
      expect(byokTierPriceCents(tier, "month", own)).toBeNull();
      // Someone already on the tier keeps what its price pays for.
      expect(byokTierTerms(tier, own)).toMatchObject(billingConfiguration()!.plans[tier]);
    }
  });

  it("never grants that plan included credits, whatever the configuration says", () => {
    expect(isUnifiedPlanPrice("standard", "month", 9900, own)).toBe(false);
    expect(isUnifiedPlanPrice("standard", "year", 99000, own)).toBe(false);
  });
});

describe("the deployment's markup", () => {
  it("replaces the configured multiples, so no cost is marked up twice", () => {
    const configured = billingConfiguration()!;
    vi.stubEnv(
      "BILLING_CONFIGURATION",
      JSON.stringify({
        ...configured,
        kinds: { ...configured.kinds, image: { multiple: 3 }, paid_service: { multiple: 3 } },
      }),
    );
    expect(customerPriceUsd("image", 1)).toBe(3);
    vi.stubEnv("COST_MARKUP", "2");
    // The ledger adds the markup to an image's cost, and takes a service's price as given.
    expect(customerPriceUsd("image", 1)).toBe(1);
    expect(customerPriceUsd("paid_service", 1)).toBe(2);
  });
});
