// @vitest-environment jsdom
// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).

import { i18n } from "@lingui/core";
import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../../lib/query/rpc", () => ({ rpc: {}, selectedSpaceId: () => null }));
vi.mock("../account/AccountMenu", () => ({ AccountMenu: () => null }));

import { OwnKeyOrCredits } from "./OwnKeyOrCredits";

i18n.activate("en");

const status = {
  canManage: true,
  creditPurchasesEnabled: true,
  byokPriceCents: 9900,
  byokFreeUntil: null,
  trialAvailable: false,
  trialDays: 7,
};
const billing = { selectFunding: vi.fn(), purchaseCredits: vi.fn() };
const openBilling = vi.fn();
let container: HTMLElement;
let unmount: () => void;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
});

afterEach(() => {
  act(() => unmount());
  container.remove();
  vi.clearAllMocks();
});

async function render(choice: object) {
  const root = createRoot(container);
  unmount = () => root.unmount();
  await act(async () => {
    root.render(
      <OwnKeyOrCredits
        status={choice as never}
        client={{ billing } as never}
        openBilling={openBilling}
        dismissible
      />,
    );
    await flush();
  });
}

async function click(label: string) {
  await act(async () => {
    container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)?.click();
    await flush();
  });
}

it("says what part of a monthly payment is credits when the deployment charges a fee", async () => {
  await render({ ...status, monthlyPlatformFeeCents: 5000 });
  expect(container.textContent).toContain("of model credits.");
  expect(container.textContent).not.toContain("AI usage included.");
  // The fee uses up the $20 and $50 plans, so the picker starts on the first that includes credits.
  await click("Subscribe to AI included");
  expect(billing.purchaseCredits).toHaveBeenCalledWith(
    expect.objectContaining({ amountCents: 10_000, monthly: true }),
  );
});

it("sells the own-key plan and monthly credits as separate purchases", async () => {
  billing.selectFunding.mockResolvedValue({ url: "https://checkout.example/own-key" });
  billing.purchaseCredits.mockResolvedValue({ url: "https://checkout.example/credits" });
  await render(status);

  await click("Subscribe with your own AI");
  expect(billing.selectFunding).toHaveBeenCalledWith(expect.objectContaining({ funding: "byok" }));
  expect(openBilling).toHaveBeenLastCalledWith("https://checkout.example/own-key", "checkout");

  await click("Subscribe to AI included");
  expect(billing.purchaseCredits).toHaveBeenCalledWith(expect.objectContaining({ monthly: true }));
  expect(openBilling).toHaveBeenLastCalledWith(
    "https://checkout.example/credits",
    expect.objectContaining({ monthlyAmountCents: expect.any(Number) }),
  );
});
