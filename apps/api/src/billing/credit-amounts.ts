import type { ModelCreditAmount } from "@rakazo/contracts";
import { MODEL_CREDIT_AMOUNTS } from "@rakazo/contracts";
import { BRAND } from "@rakazo/contracts/brand";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { monthlyPlatformFeeCents } from "@rakazo/db";

/**
 * Large first purchases are often reversed, so an organization that has not paid yet buys less.
 * Modified by Agental: the brand sets the limit, because its own plan can cost more than upstream's.
 */
const FIRST_PURCHASE_MAX_CENTS = BRAND.firstPurchaseMaxCents ?? Number.POSITIVE_INFINITY;
/** Referral rewards and access grants are stored as purchases but were never paid for. */
const UNPAID_PURCHASE_PREFIXES = ["purchase:referral_", "purchase:grant_"];

class CreditAmountNotOfferedError extends ClientError {
  constructor() {
    super(
      "FORBIDDEN",
      "Choose a smaller amount for your first purchase.",
      "CREDIT_AMOUNT_NOT_OFFERED",
    );
  }
}

class MonthlyAmountNotOfferedError extends ClientError {
  constructor() {
    super("FORBIDDEN", "Choose a larger monthly plan.", "CREDIT_AMOUNT_NOT_OFFERED");
  }
}

/**
 * A paid plan invoice, or a credit purchase that kept some of its payment after refunds and
 * disputes. Top-ups never create a plan invoice, so both are read.
 */
async function hasPaid(prisma: PrismaClient, organizationId: string): Promise<boolean> {
  const plan = await prisma.billingAccount.findFirst({
    where: { organizationId, paidAt: { not: null } },
    select: { organizationId: true },
  });
  if (plan) return true;
  const purchase = await prisma.billingEntry.findFirst({
    where: {
      organizationId,
      source: { startsWith: "purchase:" },
      NOT: UNPAID_PURCHASE_PREFIXES.map((prefix) => ({ source: { startsWith: prefix } })),
      amountMicros: { gt: 0n },
    },
    select: { id: true },
  });
  return purchase !== null;
}

export async function creditAmountsFor(
  prisma: PrismaClient,
  organizationId: string,
): Promise<ModelCreditAmount[]> {
  if (await hasPaid(prisma, organizationId)) return [...MODEL_CREDIT_AMOUNTS];
  return MODEL_CREDIT_AMOUNTS.filter((amount) => amount <= FIRST_PURCHASE_MAX_CENTS);
}

export async function assertCreditAmountOffered(
  prisma: PrismaClient,
  organizationId: string,
  { amountCents, monthly }: { amountCents: number; monthly: boolean },
): Promise<void> {
  // The monthly fee would take the whole payment and leave no credits.
  if (monthly && amountCents <= monthlyPlatformFeeCents()) throw new MonthlyAmountNotOfferedError();
  if (amountCents > FIRST_PURCHASE_MAX_CENTS && !(await hasPaid(prisma, organizationId)))
    throw new CreditAmountNotOfferedError();
}
