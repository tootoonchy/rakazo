// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import type { PrismaClient } from "@rakazo/db";
import { afterEach, expect, it, vi } from "vitest";

const unpaid = {
  billingAccount: { findFirst: async () => null },
  billingEntry: { findFirst: async () => null },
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
  await expect(
    assertCreditAmountOffered(unpaid, "org", { amountCents: 20_000, monthly: true }),
  ).resolves.toBeUndefined();
});

it("refuses a monthly plan the platform fee uses up, and still sells the same top-up", async () => {
  vi.stubEnv("MONTHLY_PLATFORM_FEE_CENTS", "5000");
  const { assertCreditAmountOffered } = await import("./credit-amounts.js");
  const buy = (amountCents: number, monthly: boolean) =>
    assertCreditAmountOffered(unpaid, "org", { amountCents, monthly });
  await expect(buy(5000, true)).rejects.toMatchObject({ code: "CREDIT_AMOUNT_NOT_OFFERED" });
  await expect(buy(10_000, true)).resolves.toBeUndefined();
  await expect(buy(5000, false)).resolves.toBeUndefined();
});
