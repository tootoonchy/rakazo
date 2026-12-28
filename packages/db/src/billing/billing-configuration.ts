import type {
  BillingConfiguration,
  BillingKind,
  ByokInterval,
  ByokTier,
  ComputerSize,
} from "@rakazo/contracts";
import { BillingConfigurationSchema, ByokTierSchema } from "@rakazo/contracts";
import { BRAND } from "@rakazo/contracts/brand";
import { costMarkup, costMarkupSet } from "./cost-markup.js";

let cached: { raw: string; value: BillingConfiguration } | undefined;

/**
 * The deployment's prices and plans, from `BILLING_CONFIGURATION`. Undefined when unset: the
 * deployment sells no plans and meters nothing beyond the credits an organization holds. An
 * invalid or empty value throws, so the API and workers refuse to start.
 */
export function billingConfiguration(
  env: NodeJS.ProcessEnv = process.env,
): BillingConfiguration | undefined {
  const raw = env.BILLING_CONFIGURATION;
  if (raw === undefined) return undefined;
  if (cached?.raw === raw) return cached.value;
  try {
    const value = BillingConfigurationSchema.parse(JSON.parse(raw));
    cached = { raw, value };
    return value;
  } catch {
    // Configuration errors must not echo input, which could contain misplaced secrets.
    throw new Error("Invalid BILLING_CONFIGURATION configuration");
  }
}

/**
 * A deployment that bills must say what its plans cost: without a configuration they would be
 * free, so it refuses to start instead. Only a deployment with billing off runs without one.
 */
export function requireBillingConfiguration(billingEnabled: boolean) {
  const configured = billingConfiguration();
  if (billingEnabled && !configured)
    throw new Error("BILLING_CONFIGURATION is required when billing is enabled");
}

/**
 * What the customer pays for a provider cost of this kind; the cost itself without a configuration.
 * Modified by Agental: a deployment that sets `COST_MARKUP` charges every kind of cost at it, and
 * the ledger applies it to each hold and settlement (`chargedMicros`). The configured multiple is
 * then not applied as well, so nothing is marked up twice. Paid services are the one kind the
 * ledger takes as already priced, so their markup is applied here.
 */
export function customerPriceUsd(kind: BillingKind, costUsd: number): number {
  if (costMarkupSet()) return kind === "paid_service" ? costUsd * costMarkup() : costUsd;
  const price = billingConfiguration()?.kinds[kind];
  return price && "multiple" in price ? costUsd * price.multiple : costUsd;
}

/** The most one hold of this kind may cover, in seconds, or undefined when the deployment sets none. */
export function longestHoldSeconds(kind: BillingKind): number | undefined {
  const minutes = billingConfiguration()?.kinds[kind]?.longestHoldMinutes;
  return minutes && minutes * 60;
}

/** A paid tier's terms, or null when the deployment sells no plans and the own-key plan is free. */
export function byokTierTerms(tier: ByokTier, own = BRAND.ownKeyPlan) {
  const plans = billingConfiguration()?.plans;
  if (!plans) return null;
  // Modified by Agental: a brand that names its own-key plan sells that plan alone, in Standard's
  // place. It includes no credits, which its legacy price says. The other tiers keep their terms
  // for anyone already on one, and are offered to no one.
  if (own && tier === "standard")
    return {
      ...plans.standard,
      ...own,
      legacyPriceCents: { month: own.monthlyPriceCents, year: own.annualPriceCents ?? 0 },
      aiUsageMultiple: undefined,
      sold: true,
    };
  return {
    ...plans[tier],
    sold: !own,
    /** Included usage relative to Standard, e.g. 3 for three times as much. */
    aiUsageMultiple: plans[tier].includedCreditCents / plans.standard.includedCreditCents,
  };
}

/** The own-key plan costs nothing where the deployment sells no plans. */
export function byokPlanFree(): boolean {
  return !billingConfiguration();
}

export function byokTierName(tier: ByokTier): string {
  return byokTierTerms(tier)?.name ?? tier.charAt(0).toUpperCase() + tier.slice(1);
}

/** The largest computer size a tier runs; Standard where no plans are sold. */
export function byokTierComputerSize(tier: ByokTier): ComputerSize {
  return byokTierTerms(tier)?.computerSize ?? "standard";
}

/** The trial's terms, or null where no plans are sold. */
export function trialTerms() {
  return billingConfiguration()?.plans.trial ?? null;
}

/** The allowances kept apart from the wallet, or null where nothing is metered. */
export function allowanceTerms() {
  return billingConfiguration()?.allowances ?? null;
}

/** The tier's price for new subscriptions billed every `interval`; null when it is not offered. */
export function byokTierPriceCents(
  tier: ByokTier,
  interval: ByokInterval,
  own = BRAND.ownKeyPlan,
): number | null {
  const terms = byokTierTerms(tier, own);
  if (!terms?.sold) return null;
  return interval === "year" ? terms.annualPriceCents : terms.monthlyPriceCents;
}

/**
 * Whether a subscribed price is a unified AI-included plan rather than an older own-key-only
 * subscription at or below the plan's legacy price.
 */
export function isUnifiedPlanPrice(
  tier: ByokTier,
  interval: ByokInterval,
  amountCents: number | null | undefined,
  own = BRAND.ownKeyPlan,
): boolean {
  const terms = byokTierTerms(tier, own);
  if (!amountCents || !terms) return false;
  return amountCents > (terms.legacyPriceCents?.[interval] ?? 0);
}

/** Whether a billing snapshot or database record belongs to a unified AI-included plan. */
export function isUnifiedPlanSubscription(
  billing:
    | {
        creditAmountCents?: number | null;
        byokTier?: string | null;
        byokInterval?: string | null;
        byokPriceCents?: number | null;
      }
    | null
    | undefined,
): boolean {
  if (!billing || billing.creditAmountCents) return false;
  const tier = ByokTierSchema.catch("standard").parse(billing.byokTier ?? "standard");
  const interval: ByokInterval = billing.byokInterval === "year" ? "year" : "month";
  return isUnifiedPlanPrice(tier, interval, billing.byokPriceCents);
}

/**
 * The plan whose kind limits apply: the trial while trialing, a unified paid tier while active,
 * else none. Monthly credit plans and older own-key prices carry no limits.
 */
export function limitingPlan(billing: {
  status: string | null;
  byokTier: string | null;
  byokInterval: string | null;
  byokPriceCents: number | null;
  creditAmountCents: number | null;
}) {
  const plans = billingConfiguration()?.plans;
  if (!plans || billing.creditAmountCents) return null;
  if (billing.status === "trialing") return plans.trial;
  if (billing.status !== "active" || !isUnifiedPlanSubscription(billing)) return null;
  return plans[ByokTierSchema.catch("standard").parse(billing.byokTier ?? "standard")];
}

/** Whether any plan limits this kind, so a reservation of any other kind skips the check. */
export function kindHasLimit(kind: BillingKind): boolean {
  const plans = billingConfiguration()?.plans;
  return Boolean(plans && Object.values(plans).some((plan) => plan.limits[kind] !== undefined));
}
