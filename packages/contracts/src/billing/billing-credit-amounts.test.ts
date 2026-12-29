import { describe, expect, it } from "vitest";
import {
  creditAmountChoices,
  defaultMonthlyAmount,
  MODEL_CREDIT_AMOUNTS,
  offeredMonthlyAmounts,
  planUsageMultiple,
} from "./billing.js";

describe("credit amount choices", () => {
  it("offers only current amounts to a plan on one of them", () => {
    expect(creditAmountChoices(2000)).toEqual([...MODEL_CREDIT_AMOUNTS]);
  });
  it("keeps a plan's retired amount so it still shows as chosen", () => {
    expect(creditAmountChoices(50000)).toEqual([...MODEL_CREDIT_AMOUNTS, 50000]);
  });
});

describe("monthly plans on a deployment with a platform fee", () => {
  it("sells only plans that leave credits after the fee, starting on the smallest", () => {
    const status = { monthlyPlatformFeeCents: 5000 };
    expect(offeredMonthlyAmounts(status)).toEqual([10000, 20000]);
    expect(defaultMonthlyAmount(status)).toBe(10000);
    expect(offeredMonthlyAmounts({})).toEqual(MODEL_CREDIT_AMOUNTS);
  });
  it("compares plans by the usage they include, not by price", () => {
    expect(planUsageMultiple(20000, 5000)).toBe(3);
    expect(planUsageMultiple(5000)).toBe(2.5);
  });
});
