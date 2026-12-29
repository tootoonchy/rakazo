// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { Trans, useLingui } from "@lingui/react/macro";
import { ORPCError } from "@orpc/client";
import type { BillingStatus, ByokInterval, ByokTier } from "@rakazo/contracts";
import {
  billingPortalOffered,
  defaultMonthlyAmount,
  ModelCreditAmountSchema,
  offeredMonthlyAmounts,
} from "@rakazo/contracts";
import { formatBillingAmount, formatMonthlyPrice } from "@rakazo/i18n/billing";
import { bestEffort } from "@rakazo/logging/best-effort";
import { Button, toast } from "@rakazo/ui-web";
import { useEffect, useRef, useState } from "react";
import { useSignOut } from "../../lib/auth/sign-out";
import { desktopBridge } from "../../lib/platform/desktop";
import type { RpcClient } from "../../lib/query/rpc";
import { rpc } from "../../lib/query/rpc";
import { AccountMenu } from "../account/AccountMenu";
import type { BillingTarget } from "./CreditChoice";
import { PlanCard } from "./CreditChoice";
import type { CreditAmount } from "./PlanControls";
import { ByokIntervalToggle, ByokTierSelect, CreditAmountSelect } from "./PlanControls";

/** "$12 / month", the way a plan card shows its price. */
function MonthlyPrice({ cents }: { cents: number }) {
  const { i18n } = useLingui();
  return (
    <p className="flex items-baseline gap-1">
      <span className="text-display font-medium tracking-tight">
        {formatBillingAmount(cents, "usd", i18n.locale)}
      </span>
      <span className="text-body text-muted-foreground">
        <Trans>/ month</Trans>
      </span>
    </p>
  );
}

/**
 * The plan choice of a brand that sells one own-key plan beside monthly credits, as upstream's
 * was until it moved to plans with AI included.
 */
export function OwnKeyOrCredits({
  status,
  client,
  openBilling = (url) => window.location.assign(url),
  dismissible = false,
  initialTier = "standard",
  initialInterval = "year",
}: {
  status: BillingStatus;
  client: RpcClient;
  openBilling?: (url: string, target: BillingTarget) => void;
  dismissible?: boolean;
  initialTier?: ByokTier;
  initialInterval?: ByokInterval;
}) {
  const { t, i18n } = useLingui();
  const features = [
    t`Bots and browser automation`,
    t`Scheduled routines`,
    t`Web, desktop and mobile`,
  ];
  const trialDays = status.trialDays;
  const [chosenAmount, setAmount] = useState<CreditAmount | null>(null);
  const amount = chosenAmount ?? defaultMonthlyAmount(status);
  const [chosenInterval, setByokInterval] = useState(initialInterval);
  const tiers = status.byokTiers ?? [];
  const [chosenTier, setTier] = useState(initialTier);
  const tier = tiers.some((candidate) => candidate.tier === chosenTier) ? chosenTier : "standard";
  const offer = tiers.find((candidate) => candidate.tier === tier);
  const monthlyCents = offer?.monthlyPriceCents ?? status.byokPriceCents;
  const annualCents = offer ? offer.annualPriceCents : status.byokAnnualPriceCents;
  // A tier offered monthly only bills monthly whatever was picked before.
  const interval = annualCents ? chosenInterval : "month";
  const fee = status.monthlyPlatformFeeCents ?? 0;
  const creditsIncluded = formatBillingAmount(Math.max(0, amount - fee), "usd", i18n.locale);
  const [pending, setPending] = useState(false);
  const { logOut, signingOut } = useSignOut("/sign-in", toast.error);
  // A choice that answers after the plans were closed must not leave the app.
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);
  const target = desktopBridge() ? { client: "desktop" as const } : undefined;
  function go(url: string, destination: BillingTarget = "checkout") {
    if (!closed.current) openBilling(url, destination);
  }
  // Reported once, as first shown, and only when required: opened from the app it is not a
  // first plan choice.
  useEffect(() => {
    if (dismissible) return;
    void bestEffort(
      "report the plans screen",
      Promise.resolve().then(() =>
        rpc.analytics.screen({
          screen: "plans",
          surface: desktopBridge() ? "desktop" : "web",
        }),
      ),
    );
  }, []);
  async function choose(ownKey: boolean) {
    setPending(true);
    const terms = { ...target, interval, ...(offer ? { tier } : {}) };
    try {
      if (ownKey && status.byokFreeUntil) {
        go((await client.billing.checkout(terms)).url);
      } else if (ownKey) {
        const { url } = await client.billing.selectFunding({ funding: "byok", ...terms });
        if (url) go(url);
        else if (!closed.current) window.location.assign("/onboarding");
      } else {
        const { url } = await client.billing.purchaseCredits({
          ...target,
          amountCents: amount,
          monthly: true,
        });
        go(url, { monthlyAmountCents: amount });
      }
    } catch (error) {
      // A second attempt can discover that the first checkout already completed.
      if (!dismissible && error instanceof ORPCError && error.code === "CONFLICT") {
        const current = await bestEffort(
          "check access after a checkout conflict",
          client.billing.refresh(),
        );
        if (closed.current) return;
        if (current?.access) {
          window.location.assign("/onboarding");
          return;
        }
      }
      toast.error(t`Could not open billing`);
    } finally {
      // Desktop opens the URL in the system browser and this page stays, so re-enable.
      setPending(false);
    }
  }
  async function openPortal() {
    setPending(true);
    try {
      go((await client.billing.portal(target)).url, "portal");
    } catch {
      toast.error(t`Could not open billing`);
    } finally {
      setPending(false);
    }
  }
  return (
    <div
      data-testid="billing-paywall"
      className="mx-auto flex min-h-dvh max-w-3xl flex-col justify-center gap-8 px-6 py-12"
    >
      {dismissible ? null : (
        <AccountMenu disabled={pending} signingOut={signingOut} onLogOut={() => void logOut()} />
      )}
      <div className="flex flex-col gap-2">
        <h1 className="text-heading1 font-medium">
          <Trans>Choose how to use Rakazo</Trans>
        </h1>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <PlanCard
          title={<Trans>Your own AI</Trans>}
          titleAction={
            monthlyCents && annualCents ? (
              <ByokIntervalToggle
                monthlyCents={monthlyCents}
                annualCents={annualCents}
                value={interval}
                onChange={setByokInterval}
              />
            ) : null
          }
          price={
            tiers.length > 1 ? (
              <ByokTierSelect
                wide
                tiers={tiers}
                interval={interval}
                value={tier}
                disabled={pending}
                onChange={(next) => setTier(next.tier)}
              />
            ) : (
              <div className="flex h-12 items-center">
                {monthlyCents && annualCents ? (
                  <MonthlyPrice
                    cents={interval === "year" ? Math.round(annualCents / 12) : monthlyCents}
                  />
                ) : (
                  <p className="text-display font-medium tracking-tight">
                    {monthlyCents ? (
                      formatMonthlyPrice(monthlyCents, i18n.locale)
                    ) : (
                      <Trans>Free</Trans>
                    )}
                  </p>
                )}
              </div>
            )
          }
          detail={<Trans>Works with your ChatGPT or Claude plan.</Trans>}
          features={features}
          action={
            <Button
              className="w-full bg-background dark:bg-transparent"
              variant="outline"
              disabled={pending || !status.canManage}
              aria-label={
                status.byokPriceCents && !status.trialAvailable
                  ? t`Subscribe with your own AI`
                  : undefined
              }
              onClick={() => void choose(true)}
            >
              {!status.byokPriceCents ? (
                <Trans>Connect my own</Trans>
              ) : status.trialAvailable ? (
                <Trans>Start {trialDays}-day free trial</Trans>
              ) : (
                <Trans>Subscribe</Trans>
              )}
            </Button>
          }
        />
        <PlanCard
          title={<Trans>AI included</Trans>}
          price={
            <CreditAmountSelect
              monthly
              monthlyFeeCents={fee}
              offered={offeredMonthlyAmounts(status)}
              value={amount}
              onChange={(next) => setAmount(ModelCreditAmountSchema.parse(next))}
            />
          }
          detail={
            // Modified by Agental: a deployment's monthly fee is not credits.
            fee ? (
              <Trans>Includes {creditsIncluded} of model credits.</Trans>
            ) : (
              <Trans>No API key needed. AI usage included.</Trans>
            )
          }
          features={features}
          action={
            <Button
              className="w-full"
              disabled={pending || !status.canManage || !status.creditPurchasesEnabled}
              aria-label={t`Subscribe to AI included`}
              onClick={() => void choose(false)}
            >
              <Trans>Subscribe</Trans>
            </Button>
          }
        />
      </div>
      {billingPortalOffered(status) ? (
        <Button
          className="self-center"
          variant="ghost"
          disabled={pending}
          onClick={() => void openPortal()}
        >
          <Trans>Manage billing</Trans>
        </Button>
      ) : null}
    </div>
  );
}
