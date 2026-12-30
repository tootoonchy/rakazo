# Billing for the Agental white-label

Upstream sells credits at cost: a dollar paid is a dollar of credits, and a model call takes
exactly what the provider charged. The hosted deployment never sells below cost. This page says
how that is set, what a person pays and gets, and what is still missing.

## What a person pays, as hosted

The hosted deployment sets `COST_MARKUP=2` and `MONTHLY_PLATFORM_FEE_CENTS=5000`.

| Payment                | Credits granted                                            | How credits are spent                                                                                                         |
| ---------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Operator, $200 a month | $150 (15,000 credits): the $50 platform fee is not credits | Everything the deployment pays for (model calls, computer time, meetings, calls, web search, media) takes twice its real cost |
| Top-up, any amount     | All of it: a top-up carries no fee                         | The same, at twice real cost                                                                                                  |
| Own Key, $99 a month   | None: calls on the person's own key are not charged        | Computer time comes from the plan's included credits, see below                                                               |

The plan page says this as it is: with a fee, the Credits plan reads "Includes $150 of model
credits." instead of "All $200 goes to model usage.", and "Models at provider cost" is shown only
when `COST_MARKUP` is 1. Both are read from the server, so a deployment without a fee or a markup
shows upstream's copy.

## Built

| Setting                      | Effect                                                                                                                                                                                                                                                   | Unset                      |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `COST_MARKUP`                | Credits taken per dollar of real cost, on the deployment's own key. `2` takes two dollars of credits for each dollar the provider reports. Applied when credits are held before a call and when the call is settled, so a hold always covers the charge. | `1`: at cost, as upstream  |
| `MONTHLY_PLATFORM_FEE_CENTS` | The part of each monthly plan payment that is the deployment's fee, not credits. `5000` turns a $200 monthly payment into $150 of credits. A monthly amount the fee uses up ($50 or less here) is not sold. A one-time top-up carries no fee.            | `0`: every cent is credits |
| `DAILY_CREDIT_CAP_CENTS`     | The most credits one organization's work may take in a UTC day, whatever its balance. `2000` stops new work after $20 of credits in a day. Open holds count, so work in flight cannot overshoot it.                                                      | No daily cap, as upstream  |

- **A client can have its own daily cap.** `POST /api/v1/service/credits` with `daily_cap_cents`
  sets it for one Space's organization; `null` returns it to `DAILY_CREDIT_CAP_CENTS`. The change
  is written to the billing audit journal. `GET` on the same path shows the cap in force and what
  the day has taken so far.
- **Usage alerts, in the app only.** A member is told once when their organization has used
  50%, 80% and all of its credits: what work took since credits were last added, measured
  against that plus what is left. Adding credits starts the count again, also for someone who
  was away when they were added. The app reads the balance again whenever the server signals
  that runs changed, so a level reached while the app stays open is announced then. A finished
  run signals every Space of its organization, because the credits are shared. An owner is offered
  the billing settings from the alert. The service API reports the same level as `alert_level`
  on `GET /api/v1/service/credits`. No email is sent.
- **Top up to continue.** When a run stops for want of credits, an owner who can buy them is
  offered "Top up to continue", which opens the billing settings where credits are added. The
  alert at nothing left offers the same. Anyone else keeps the upstream action (connect a model).
  The hub can send an owner straight there: a sign-in link with `open: "billing"`, offered only
  while `top_up_available` is true.
- **Cheap models by default, premium by opt-in.** `PREMIUM_MODEL_OUTPUT_USD` is a price in
  dollars per million output tokens. A model the deployment pays for at or above it is premium,
  and credits run it only for an organization the operator has turned premium models on for:
  `POST /api/v1/service/credits` with `premium_models: true` (journaled, like the daily cap).
  Unset, no model is premium, as upstream. The price is the model registry's, or the tariff in
  `MODEL_CREDIT_OFFERINGS` when the deployment lists its offerings. It is checked when a bot's
  model is chosen and again before each call, where the person sees "This model is not included
  in your plan. Choose another model." A model run on a person's own key or subscription is
  never limited. The model everyone starts on is the deployment's default, chosen by
  `PI_DEFAULT_PROVIDER` and `PI_DEFAULT_MODEL` (or `defaultOfferingId` in
  `MODEL_CREDIT_OFFERINGS`): keep it below the threshold. The server warns at startup when it is
  not, and refuses to start on a threshold that is not a number above 0.
- **Real cost stays recorded.** `usage_records.costUsd` is still what the provider charged (for
  the hosted model provider, the cost it reports per generation). What was taken is in
  `model_credit_entries`. The two can be compared per organization.
- **Fail closed.** This is upstream behavior and the markup does not weaken it: credits are held
  before each model call, and a call whose hold the balance cannot cover does not start. At zero
  nothing starts. A call already admitted finishes, so a balance can end slightly below zero by
  the difference between a call's estimate and its real cost.
- **A person's own key is never charged credits.** Calls on a key the person connected are not
  metered against credits at all (upstream behavior).
- **Report.** `GET /api/v1/service/usage?month=YYYY-MM` on the service API gives, per provisioned
  project: real cost, credits taken, and credits granted from payments that month. Computer time
  is reported beside the model calls (`computer_cost_usd`, `computer_charged_usd`), and so is
  what paid services, speech, images and video took (`services_charged_usd`).
- **Computer time, meetings and calls from credits.** Since upstream 0.48 these are held on the
  credit ledger a stretch at a time and charged for their exact duration, for every plan. The
  prices per hour or minute in `BILLING_CONFIGURATION` are the real cost, and the customer pays
  them at `COST_MARKUP`: a computer costs $0.10, $0.20 or $0.40 an hour by size. The markup is in
  the hourly price itself, so the hours a person is shown and the credits held agree, and it is
  not added again when the time is charged. The daily cap counts this time and stops it like
  anything else. Web search on the deployment's key is held and charged at `COST_MARKUP` too.
- **Removed in 0.48.** `COMPUTER_USAGE_BILLING` did this for organizations on credits before
  upstream had it, and is no longer read. A computer already running at that deploy is charged
  from the new release's first look at it.
- **Paid services follow the markup.** Services a bot pays for are charged at `COST_MARKUP`
  when it is set, instead of their own fixed markup. Connector calls that cost nothing are not
  charged.
- **Speech, images and video are paid from credits.** They take the provider's cost at
  `COST_MARKUP`, like model calls, and count toward the daily cap. Someone on the own-key plan
  has no included credits, so these stop there unless credits were bought or the person
  connected a provider of their own.
- **A bad value stops work.** A `COST_MARKUP` that is not a number from 1 to 10 raises an error
  instead of quietly charging at cost.

Do not combine `COST_MARKUP` with `MODEL_CREDIT_OFFERINGS` tariffs: a tariff already replaces the
recorded cost with a customer price, and the markup would be applied on top of it.

## Prices and plans in `BILLING_CONFIGURATION`

Since upstream 0.47 the plans' prices and what each includes come from `BILLING_CONFIGURATION`
(see `docs/self-host-billing.md#billing-configuration`), not from the code. The API and the workers
refuse to start without it once billing is configured. Both need the same value.

- `COST_MARKUP` stays the one markup here. Beside it, `model`, `speech`, `image`, `video`,
  `web_search`, and `meeting` and `telephony` when priced by multiple, must have a `multiple` of 1:
  the server refuses to start on anything else, because the two would multiply.
- `kinds.computer.unitPricesUsd` must hold `standard-hour`, `large-hour` and `xlarge-hour`, at the
  real cost. The server refuses to start without them.
- `allowances` and each plan's `computerAllowanceCents` are accepted and ignored since 0.48. What a
  plan includes is `includedCreditCents`, and `limits` caps how much of it each kind may take.
- Only `standard` is sold, as Own Key: 9900 cents a month, 99000 a year, `computerSize` `xlarge`. While its
  `legacyPriceCents` are the same two prices it is granted no credits, so it includes no computer
  time either. To include $40 of computer time at cost again, set `legacyPriceCents` to null,
  `includedCreditCents` to 8000 (time is charged at twice its cost), and `limits` to 8000 for
  `computer` and 0 for every other kind, so the included credits pay for nothing else.
- `pro`, `max` and `ultra` must be present for the file to be valid. This brand never offers them.

## The two plans, and how far configuration gets

| Plan                   | Wanted                                                                         | Today                                                                                                                                                                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Operator, $200 a month | $50 fee and 15,000 credits (1 credit = $0.01, so $150) on the deployment's key | The $200 monthly credit plan with `MONTHLY_PLATFORM_FEE_CENTS=5000` grants $150 of credits, spent at `COST_MARKUP`. The balance is shown in dollars, not in credits.                                                                       |
| Own key, $99 a month   | The person's own key; only computer minutes metered                            | The one own-key plan this brand sells (`ownKeyAndCredits` in the brand config), in place of upstream's tiers: $99 a month. Its computer time depends on the plan's included credits, see above. Calls on the person's key are not charged. |
| Yearly                 | 10 times the monthly price                                                     | Own key: $990 a year. Credit plans are monthly only.                                                                                                                                                                                       |

## Creating the plans in Stripe

`pnpm billing:plans` creates the two plans as Stripe products with a monthly and a yearly price
each, so they can be reviewed in the dashboard before anyone pays. It reads `STRIPE_SECRET_KEY`
and runs only with a test-mode key: a live key is refused before any request is sent. Live
products are made by a person, on purpose.

```sh
pnpm billing:plans           # prints what it would create or change
pnpm billing:plans --apply   # makes the changes
```

| Product  | Monthly | Yearly (10 months) | Lookup keys                                                    |
| -------- | ------- | ------------------ | -------------------------------------------------------------- |
| Operator | $200    | $2,000             | `rakazo_monthly_credits_20000`, `rakazo_yearly_credits_200000` |
| Own Key  | $99     | $990               | `rakazo_byok_monthly_9900`, `rakazo_byok_yearly_99000`         |

Running it again changes nothing. A price is never edited: if an amount here changes, the script
creates the new price, moves the lookup key to it and archives the old one, which leaves people
already subscribed to the old price as they are. A product archived or renamed by hand is put
back. A price billing already sells under its own product (made at a first checkout) is left
where it is, with its lookup key, so the people subscribed to it keep their tier.

Billing finds a price by its lookup key, so no price id needs to be set anywhere. The two monthly
prices are the ones billing asks for today. The two yearly prices are not sold by the server yet:
it has no yearly credit plan. The own-key prices are the ones billing
sells, read from `BILLING_CONFIGURATION`, so set it for `pnpm billing:plans` too.

The $50 fee inside the Operator price is not a Stripe setting. The server takes it from each
monthly payment when `MONTHLY_PLATFORM_FEE_CENTS` is `5000`; the product's metadata records the
split for whoever reads the dashboard.

## Not built yet

- **No yearly Operator plan.** Credit plans are monthly only, so the Operator's yearly price
  exists in Stripe but is not sold.
- **Computer rates are set by hand** in `BILLING_CONFIGURATION`, not read from what the computer
  provider really bills. They are the cost that `COST_MARKUP` multiplies, so check them against
  the provider's invoice.
- **A credit is shown in dollars.** The app shows balances, alerts and the plan page in
  dollars ($150), not in credits (15,000). The project hub shows both.

## Tested

A database test (`model-credits.postgres.test.ts`) funds an account with $10, sets a 2x markup,
and checks: a call that may cost $3 holds $6; settling it at a real cost of $2 takes $4; the
remaining $6 covers $3 of real cost and not $3.01; and at a zero balance a one-cent call is
refused. Unit tests cover the markup arithmetic, the paid-services exception, bad values, and the
platform fee on monthly payments and top-ups.
