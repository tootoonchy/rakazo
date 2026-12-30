// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { recordComputerRunEnd, recordComputerRunStart } from "../computers/computer-runs.js";
import type { PrismaClient } from "../database/client.js";
import { createDb } from "../database/client.js";
import { asSystem } from "../database/row-security.js";
import { computerHourPriceMicros } from "./billing-configuration.js";
import { computerTimeLeft } from "./computer-holds.js";
import { creditAccount, reconcileCreditPurchase } from "./model-credits.js";
import { reconcileWebSearchHold, reserveWebSearch, settleWebSearch } from "./web-search-holds.js";

const suite = process.env.VERIFY_DATABASE && process.env.DATABASE_URL ? describe : describe.skip;
suite("holds at COST_MARKUP (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let system: PrismaClient;
  let settings: { modelCreditsEnabled: boolean } | null;
  let id: string;
  const dollars = async () => Number((await creditAccount(system, id)).balanceMicros) / 1e6;

  beforeAll(async () => {
    db = createDb(process.env.DATABASE_URL!);
    system = asSystem(db.prisma);
    settings = await system.deploymentSettings.findUnique({
      where: { id: "default" },
      select: { modelCreditsEnabled: true },
    });
    await system.deploymentSettings.upsert({
      where: { id: "default" },
      create: { id: "default", modelCreditsEnabled: true },
      update: { modelCreditsEnabled: true },
    });
  });
  beforeEach(async () => {
    vi.stubEnv("COST_MARKUP", "2");
    id = `hold-markup-${process.pid}-${crypto.randomUUID()}`;
    await system.organization.create({
      data: { id, name: id, slug: id, createdAt: new Date() },
    });
    await system.space.create({ data: { id, organizationId: id, name: "General" } });
    await system.user.create({
      data: { id, name: "Hold", email: `${id}@rakazo.test`, emailVerified: true },
    });
    await system.computer.create({
      data: { id, spaceId: id, userId: id, scopeKey: id, homeKey: id, kind: "e2b" },
    });
    await reconcileCreditPurchase(system, id, { id: `${id}-paid`, amountCents: 1000 });
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await system.computer.deleteMany({ where: { id } });
    await system.user.deleteMany({ where: { id } });
    await system.space.deleteMany({ where: { id } });
    await system.organization.deleteMany({ where: { id } });
  });
  afterAll(async () => {
    if (settings)
      await system.deploymentSettings.update({ where: { id: "default" }, data: settings });
    await db.prisma.$disconnect();
    await db.pool.end();
  });

  const startRun = async (startedAt: Date) => {
    await recordComputerRunStart(
      system,
      {
        id,
        spaceId: id,
        userId: id,
        kind: "e2b",
        providerRef: "ref",
        hourlyPriceMicros: computerHourPriceMicros("standard")!,
      },
      startedAt,
    );
  };

  it("takes an hour of computer time at the markup once, not twice", async () => {
    const startedAt = new Date(Date.now() - 3_600_000);
    await startRun(startedAt);
    await recordComputerRunEnd(system, { id, runningSince: startedAt }, "stopped");
    // A Standard hour costs $0.05, so $0.10 of the $10 is taken.
    expect(await dollars()).toBeCloseTo(9.9, 3);
  });

  it("stops a computer at the day's cap instead of failing the check", async () => {
    vi.stubEnv("DAILY_CREDIT_CAP_CENTS", "1");
    const startedAt = new Date();
    await startRun(startedAt);
    // One cent pays six minutes at $0.10 an hour, and the hold cannot grow past it.
    const late = new Date(startedAt.getTime() + 6 * 60_000);
    expect(await computerTimeLeft(system, id, late)).toMatchObject({ usedUp: true });
  });

  it("charges a search at the markup, also when only the reconciler settles it", async () => {
    const attribution = { userId: id, spaceId: id, botId: id, runId: id, provider: "json" };
    await reserveWebSearch(system, id, `${id}-1`, 0.01, attribution);
    await settleWebSearch(system, `${id}-1`, 0.01);
    expect(await dollars()).toBeCloseTo(9.98, 6);
    const hold = await reserveWebSearch(system, id, `${id}-2`, 0.01, attribution);
    await reconcileWebSearchHold(system, hold);
    expect(await dollars()).toBeCloseTo(9.96, 6);
  });
});
