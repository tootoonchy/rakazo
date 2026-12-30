// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { describe, expect, it, vi } from "vitest";
import {
  chargedMicros,
  costMarkup,
  coveredCostUsd,
  creditsGrantedCents,
  paidServiceMarkup,
} from "./cost-markup.js";

describe("cost markup", () => {
  it("charges at cost when unset, as upstream does", () => {
    expect(costMarkup({})).toBe(1);
    expect(chargedMicros(1.5)).toBe(1_500_000n);
  });

  it("charges the markup over real cost, rounded up, and never marks up an already priced service", () => {
    vi.stubEnv("COST_MARKUP", "2");
    expect(chargedMicros(1.5)).toBe(3_000_000n);
    expect(chargedMicros(0.0000004)).toBe(1n);
    expect(chargedMicros(1.5, "services")).toBe(1_500_000n);
    expect(coveredCostUsd(3_000_000n)).toBe(1.5);
  });

  it("keeps the platform fee out of a monthly plan's credits, and never out of a top-up", () => {
    const fee = { MONTHLY_PLATFORM_FEE_CENTS: "5000" };
    const monthly = { amountCents: 20_000, expiresAt: "2027-02-01T00:00:00.000Z" };
    expect(creditsGrantedCents(monthly, fee)).toBe(15_000);
    expect(creditsGrantedCents({ amountCents: 20_000 }, fee)).toBe(20_000);
    expect(creditsGrantedCents({ ...monthly, amountCents: 3000 }, fee)).toBe(0);
    expect(creditsGrantedCents(monthly, {})).toBe(20_000);
  });

  it("adds no second markup to time held at an hourly price that carries it", () => {
    vi.stubEnv("COST_MARKUP", "2");
    for (const kind of ["computer", "meeting", "telephony"]) {
      expect(chargedMicros(0.1, "e2b", kind)).toBe(100_000n);
      expect(coveredCostUsd(100_000n, "e2b", kind)).toBe(0.1);
    }
    expect(chargedMicros(0.1, "openrouter", "model")).toBe(200_000n);
    // A search price that lands just above a whole micro is not rounded up past it.
    expect(chargedMicros(0.007 * 1.1, "json", "web_search")).toBe(15_400n);
  });

  it("charges paid services at the deployment's markup when it sets one, else at their own", () => {
    expect(paidServiceMarkup(1.2, {})).toBe(1.2);
    expect(paidServiceMarkup(1.2, { COST_MARKUP: "2" })).toBe(2);
    expect(() => paidServiceMarkup(1.2, { COST_MARKUP: "abc" })).toThrow("COST_MARKUP");
  });

  it("refuses a markup that would sell below cost or is not a number", () => {
    for (const value of ["0.5", "0", "-2", "abc", "11"]) {
      expect(() => costMarkup({ COST_MARKUP: value })).toThrow("COST_MARKUP");
    }
  });
});
