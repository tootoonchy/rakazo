// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { Trans, useLingui } from "@lingui/react/macro";
import type { BillingStatus } from "@rakazo/contracts";
import {
  DEFAULT_MONTHLY_CREDIT_AMOUNT,
  ModelCreditAmountSchema,
  offeredCreditAmounts,
} from "@rakazo/contracts";
import { formatBillingAmount } from "@rakazo/i18n/billing";
import { Button } from "@rakazo/ui-web";
import { useState } from "react";
import type { PlanFeature } from "./PlanCard";
import { PlanCard } from "./PlanCard";
import type { CreditAmount } from "./PlanControls";
import { CreditAmountSelect } from "./PlanControls";

/** The plan paid in monthly model credits, for a brand that sells it beside its own-key plan. */
export function CreditPlanCard({
  status,
  pending,
  features,
  onChoose,
}: {
  status: BillingStatus;
  pending: boolean;
  features: PlanFeature[];
  onChoose: (amountCents: CreditAmount) => void;
}) {
  const { t, i18n } = useLingui();
  const [amount, setAmount] = useState<CreditAmount>(DEFAULT_MONTHLY_CREDIT_AMOUNT);
  const fee = status.monthlyPlatformFeeCents ?? 0;
  const creditsIncluded = formatBillingAmount(Math.max(0, amount - fee), "usd", i18n.locale);
  return (
    <PlanCard
      title={<Trans>AI included</Trans>}
      price={
        <CreditAmountSelect
          monthly
          offered={offeredCreditAmounts(status)}
          value={amount}
          onChange={(next) => setAmount(ModelCreditAmountSchema.parse(next))}
        />
      }
      detail={
        // A deployment's monthly fee is not credits.
        fee ? (
          <Trans>Includes {creditsIncluded} of model credits.</Trans>
        ) : (
          <Trans>No API key needed. AI usage included.</Trans>
        )
      }
      features={[t`Bots and browser automation`, ...features]}
      action={
        <Button
          className="w-full"
          disabled={pending || !status.canManage || !status.creditPurchasesEnabled}
          aria-label={t`Subscribe to AI included`}
          onClick={() => onChoose(amount)}
        >
          <Trans>Subscribe</Trans>
        </Button>
      }
    />
  );
}
