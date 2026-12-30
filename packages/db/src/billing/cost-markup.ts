// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).

/** Usage whose recorded cost is already the customer's price, so no markup is added on top. */
const ALREADY_PRICED_PROVIDER = "services";
/** Kinds held and charged by the hour, at a price that already carries the markup. */
const HOURLY_PRICED_KINDS: ReadonlySet<string> = new Set(["computer", "meeting", "telephony"]);
const MICROS = 1_000_000;

/**
 * `COST_MARKUP`: how many dollars of credits a dollar of real cost takes. Unset is 1, the
 * upstream behavior (credits are spent at cost). A hosted deployment that must never sell below
 * cost sets it above 1; 2 means every dollar the provider reports takes two dollars of credits.
 * The real cost is still what `usage_records.costUsd` records, so cost and what was charged can
 * be compared per organization. A value that is not a number from 1 to 10 refuses to start work
 * rather than silently charging at cost.
 */
export function costMarkup(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.COST_MARKUP?.trim();
  if (!raw) return 1;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 1 || value > 10) {
    throw new Error("COST_MARKUP must be a number from 1 to 10");
  }
  return value;
}

/**
 * The markup on a paid service call. A deployment that sets `COST_MARKUP` charges every kind of
 * cost at it; without one the paid services keep `upstream`, their own markup.
 */
export function paidServiceMarkup(upstream: number, env: NodeJS.ProcessEnv = process.env): number {
  return env.COST_MARKUP?.trim() ? costMarkup(env) : upstream;
}

/**
 * How many times its cost a charge takes. A paid service call is recorded at the customer's price
 * already, and so is time billed by the hour: its hourly price carries the markup, because holds
 * and time left are counted in it.
 */
const markupOn = (provider?: string | null, kind?: string | null) =>
  provider === ALREADY_PRICED_PROVIDER || (kind && HOURLY_PRICED_KINDS.has(kind))
    ? 1
    : costMarkup();

/** The credits (in micro-dollars) a cost takes, rounded up so a charge is never below cost. */
export function chargedMicros(
  costUsd: number,
  provider?: string | null,
  kind?: string | null,
): bigint {
  const micros = costUsd * markupOn(provider, kind) * MICROS;
  // A fixed search price and its multiplier can land just above a whole micro.
  if (kind === "web_search") {
    const whole = Math.round(micros);
    if (whole > 0 && Math.abs(micros - whole) <= 2 * Number.EPSILON * micros) return BigInt(whole);
  }
  return BigInt(Math.ceil(micros));
}

/** The largest real cost a hold of credits covers: the inverse of {@link chargedMicros}. */
export function coveredCostUsd(
  heldMicros: bigint,
  provider?: string | null,
  kind?: string | null,
): number {
  return Math.max(0, Number(heldMicros)) / MICROS / markupOn(provider, kind);
}

/**
 * `MONTHLY_PLATFORM_FEE_CENTS`: the part of each monthly plan payment that is the deployment's
 * fee, not credits. Unset is 0 (every cent paid becomes credits, as upstream). With 5000, a $200
 * monthly payment grants $150 of credits. One-time top-ups carry no fee: all of a top-up is
 * credits. A payment smaller than the fee (after a refund, say) grants nothing rather than less
 * than nothing.
 */
export function creditsGrantedCents(
  purchase: { amountCents: number; expiresAt?: string },
  env: NodeJS.ProcessEnv = process.env,
): number {
  if (!purchase.expiresAt) return purchase.amountCents;
  return Math.max(0, purchase.amountCents - monthlyPlatformFeeCents(env));
}

/** The `MONTHLY_PLATFORM_FEE_CENTS` each monthly plan payment carries; 0 when unset. */
export function monthlyPlatformFeeCents(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.MONTHLY_PLATFORM_FEE_CENTS?.trim();
  if (!raw) return 0;
  const fee = Number(raw);
  if (!Number.isSafeInteger(fee) || fee < 0) {
    throw new Error("MONTHLY_PLATFORM_FEE_CENTS must be a whole number of cents, 0 or more");
  }
  return fee;
}

/**
 * `DAILY_CREDIT_CAP_CENTS`: the most credits one organization's work may take in a UTC day,
 * whatever its balance. Unset is no cap, the upstream behavior. It bounds what a runaway bot or a
 * mistake can spend before anyone looks: at the cap new work is refused until the next day.
 */
export function dailyCreditCapMicros(env: NodeJS.ProcessEnv = process.env): bigint | null {
  const raw = env.DAILY_CREDIT_CAP_CENTS?.trim();
  if (!raw) return null;
  const cents = Number(raw);
  if (!Number.isSafeInteger(cents) || cents <= 0) {
    throw new Error("DAILY_CREDIT_CAP_CENTS must be a whole number of cents above 0");
  }
  return BigInt(cents) * 10_000n;
}
