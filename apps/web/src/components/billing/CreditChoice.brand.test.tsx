// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import type { BillingStatus } from "@rakazo/contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import type { RpcClient } from "../../lib/query/rpc";
import { CreditChoice } from "./CreditChoice";

vi.mock("@rakazo/contracts/brand", async (load) => {
  const brands = await load<typeof import("@rakazo/contracts/brand")>();
  return { ...brands, BRAND: brands.BRANDS.agental };
});
vi.mock("../account/AccountMenu", () => ({ AccountMenu: () => null }));

const status = {
  canManage: true,
  creditPurchasesEnabled: true,
  byokPriceCents: 9900,
  byokAnnualPriceCents: 99000,
  monthlyPlatformFeeCents: 5000,
  freePeriodEnded: true,
} as BillingStatus;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  i18n.load("en", {});
  i18n.activate("en");
});

it("sells the own-key plan beside monthly credits, each saying what it includes", async () => {
  const purchaseCredits = vi.fn(async () => ({ url: "https://billing.example/credits" }));
  const openBilling = vi.fn();
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <CreditChoice
        dismissible
        status={status}
        client={{ billing: { purchaseCredits } } as unknown as RpcClient}
        openBilling={openBilling}
      />,
    ),
  );
  const [ownKey, credits] = Array.from(container.querySelectorAll("h2"), (h) => h.textContent);
  expect([ownKey, credits]).toEqual(["Your own AI", "AI included"]);
  expect(container.textContent).toContain("of model credits.");
  // The own-key plan pays for no AI, and upstream's free period was never this brand's.
  expect(container.textContent).not.toContain("AI included. Bring your");
  expect(container.textContent).not.toContain("early user");

  await act(async () =>
    container.querySelector<HTMLButtonElement>('[aria-label="Subscribe to AI included"]')!.click(),
  );
  const [[input]] = purchaseCredits.mock.calls as unknown as [[{ amountCents: number }]];
  expect(input).toMatchObject({ monthly: true, amountCents: expect.any(Number) });
  expect(openBilling).toHaveBeenCalledWith("https://billing.example/credits", {
    monthlyAmountCents: input.amountCents,
  });
  act(() => root.unmount());
  container.remove();
});
