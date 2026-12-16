// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { Trans } from "@lingui/react/macro";
import { BRAND } from "@rakazo/contracts/brand";

/** Upstream's guide to the first-account setup link. A brand has no such public guide. */
export function SetupLinkHelp() {
  if (!BRAND.upstreamPromos) return null;
  return (
    <a
      className="text-body text-muted-foreground underline"
      href="https://github.com/elie222/rakazo/blob/main/docs/self-host-accounts.md#first-account-setup-link"
    >
      <Trans>Get a setup link</Trans>
    </a>
  );
}
