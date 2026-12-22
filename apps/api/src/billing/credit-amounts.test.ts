// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import type { PrismaClient } from "@rakazo/db";
import { afterEach, expect, it, vi } from "vitest";

const unpaid = {
  billingAccount: { findFirst: async () => null },
  modelCreditEntry: { findFirst: async () => null },
} as unknown as PrismaClient;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it("sells the $200 Operator plan to an Agental organization that has not paid before", async () => {
  vi.stubEnv("RAKAZO_BRAND", "agental");
  vi.resetModules();
  const { assertCreditAmountOffered, creditAmountsFor } = await import("./credit-amounts.js");
  await expect(creditAmountsFor(unpaid, "org")).resolves.toContain(20_000);
  await expect(assertCreditAmountOffered(unpaid, "org", 20_000)).resolves.toBeUndefined();
});
