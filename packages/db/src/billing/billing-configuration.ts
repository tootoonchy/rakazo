import type {
  BillingConfiguration,
  BillingKind,
  ByokInterval,
  ByokTier,
  ComputerSize,
  DevSandboxSize,
} from "@rakazo/contracts";
import { BillingConfigurationSchema, ByokTierSchema } from "@rakazo/contracts";
import { BRAND } from "@rakazo/contracts/brand";
import { costMarkup } from "./cost-markup.js";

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
  if (configured) refuseTwoMarkups(configured);
}

/**
 * Modified by Agental: `COST_MARKUP` already marks up everything taken from credits, so a price
 * multiple beside it would charge customers twice. The deployment refuses to start instead.
 */
function refuseTwoMarkups(configured: BillingConfiguration) {
  if (costMarkup() === 1) return;
  for (const kind of [
    "model",
    "speech",
    "image",
    "video",
    "meeting",
    "telephony",
    "web_search",
  ] as const) {
    const price = configured.kinds[kind];
    if ("multiple" in price && price.multiple !== 1)
      throw new Error(`BILLING_CONFIGURATION must price ${kind} at multiple 1 beside COST_MARKUP`);
  }
}

/** What the customer pays for a provider cost of this kind; the cost itself without a configuration. */
export function customerPriceUsd(kind: BillingKind, costUsd: number): number {
  const price = billingConfiguration()?.kinds[kind];
  return price && "multiple" in price ? costUsd * price.multiple : costUsd;
}

/**
 * What an hour of computer time at `size` costs the customer, in micros, or null without a
 * configuration. A size the provider cannot confirm is priced as the largest; a small dev sandbox
 * as half a Standard one. Modified by Agental: the configured price is taken at `COST_MARKUP`.
 */
export function computerHourPriceMicros(size: DevSandboxSize | undefined): number | null {
  const price = billingConfiguration()?.kinds.computer;
  if (!price || !("unitPricesUsd" in price)) return null;
  const hour = (unit: ComputerSize) =>
    (price.unitPricesUsd[`${unit}-hour`] ?? 0) * costMarkup() * 1_000_000;
  return Math.round(size === "small" ? hour("standard") / 2 : hour(size ?? "xlarge"));
}

/**
 * What an hour of a per-minute kind costs the customer, in micros: the deployment's price per
 * minute when it sets one, else the provider's cost per minute times the kind's multiple. Zero
 * when the deployment pays the provider nothing, or bills nothing without a configuration.
 * Modified by Agental: either is taken at `COST_MARKUP`.
 */
export function minuteKindHourMicros(
  kind: "meeting" | "telephony",
  providerMinuteCostUsd: number | undefined,
): number {
  const price = billingConfiguration()?.kinds[kind];
  if (!price || !providerMinuteCostUsd || providerMinuteCostUsd <= 0) return 0;
  const minuteUsd =
    "unitPricesUsd" in price
      ? (price.unitPricesUsd.minute ?? 0)
      : providerMinuteCostUsd * price.multiple;
  return Math.round(minuteUsd * costMarkup() * 60 * 1_000_000);
}

/** The most one hold of this kind may cover, in seconds, or undefined when the deployment sets none. */
export function longestHoldSeconds(kind: BillingKind): number | undefined {
  const minutes = billingConfiguration()?.kinds[kind]?.longestHoldMinutes;
  return minutes && minutes * 60;
}

/** A paid tier's terms, or null when the deployment sells no plans and the own-key plan is free. */
export function byokTierTerms(tier: ByokTier) {
  const plans = billingConfiguration()?.plans;
  if (!plans) return null;
  return {
    ...plans[tier],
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

/**
 * Modified by Agental: whether new subscriptions may pick this tier. A brand with one own-key plan
 * sells it as Standard; subscribers of another tier keep that tier's terms.
 */
export function byokTierSold(tier: ByokTier, brand = BRAND): boolean {
  return tier === "standard" || !brand.ownKeyAndCredits;
}

/** The tier's price for new subscriptions billed every `interval`; null when it is not offered. */
export function byokTierPriceCents(tier: ByokTier, interval: ByokInterval): number | null {
  const terms = byokTierTerms(tier);
  if (!terms || !byokTierSold(tier)) return null;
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
): boolean {
  const terms = byokTierTerms(tier);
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
