import { BRAND } from "@rakazo/contracts/brand";
import { describe, expect, it, vi } from "vitest";
import {
  billingConfiguration,
  byokTierSold,
  computerHourPriceMicros,
  minuteKindHourMicros,
  requireBillingConfiguration,
} from "./billing-configuration.js";

describe("billing configuration", () => {
  const valid = billingConfiguration()!;
  const load = (value: unknown) =>
    billingConfiguration({ BILLING_CONFIGURATION: JSON.stringify(value) });

  it("sells no plans when unset", () => {
    expect(billingConfiguration({})).toBeUndefined();
  });

  it.each([
    ["empty", ""],
    ["not JSON", "{"],
    ["an empty object", "{}"],
  ])("refuses to start when %s", (_name, raw) => {
    expect(() => billingConfiguration({ BILLING_CONFIGURATION: raw })).toThrow(
      "Invalid BILLING_CONFIGURATION configuration",
    );
  });

  it("refuses a kind without a price and units a kind is not priced in", () => {
    const { video: _video, ...kinds } = valid.kinds;
    expect(() => load({ ...valid, kinds })).toThrow();
    expect(() =>
      load({ ...valid, kinds: { ...valid.kinds, image: { unitPricesUsd: { minute: 1 } } } }),
    ).toThrow();
    expect(
      load({ ...valid, kinds: { ...valid.kinds, meeting: { unitPricesUsd: { minute: 0.02 } } } })
        ?.kinds.meeting,
    ).toEqual({ unitPricesUsd: { minute: 0.02 } });
  });

  // Modified by Agental: the server's own markup and the configuration's would multiply.
  it("refuses a price multiple beside COST_MARKUP", () => {
    const start = (multiple: number, markup: string) => {
      vi.stubEnv("COST_MARKUP", markup);
      const kinds = {
        ...valid.kinds,
        model: { multiple },
        speech: { multiple: 1 },
        image: { multiple: 1 },
        video: { multiple: 1 },
      };
      vi.stubEnv("BILLING_CONFIGURATION", JSON.stringify({ ...valid, kinds }));
      requireBillingConfiguration(true);
    };
    expect(() => start(3, "1")).not.toThrow();
    expect(() => start(1, "2")).not.toThrow();
    expect(() => start(3, "2")).toThrow("multiple 1 beside COST_MARKUP");
  });

  // Modified by Agental: time is held at its hourly price, so that price carries the markup.
  it("prices an hour of computer, meeting and call time at COST_MARKUP", () => {
    const prices = () => [
      computerHourPriceMicros("standard"),
      computerHourPriceMicros("xlarge"),
      minuteKindHourMicros("telephony", 0.01),
    ];
    const atCost = prices();
    expect(atCost.every((price) => price! > 0)).toBe(true);
    vi.stubEnv("COST_MARKUP", "2");
    expect(prices()).toEqual(atCost.map((price) => price! * 2));
  });

  // Modified by Agental: a brand with one own-key plan sells no other tier.
  it("sells only the standard tier for a brand with one own-key plan", () => {
    const oneplan = { ...BRAND, ownKeyAndCredits: true };
    expect([byokTierSold("standard", oneplan), byokTierSold("pro", oneplan)]).toEqual([
      true,
      false,
    ]);
    expect(byokTierSold("pro", { ...BRAND, ownKeyAndCredits: false })).toBe(true);
  });
});
