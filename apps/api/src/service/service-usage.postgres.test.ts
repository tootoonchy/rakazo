// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import type { PrismaClient } from "@rakazo/db";
import {
  asSystem,
  createDb,
  creditAccount,
  reconcileCreditPurchase,
  reserveCredits,
  settleCredits,
} from "@rakazo/db";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ServiceApiDeps } from "./service-api.js";
import { mountServiceApi, SERVICE_API_PATH } from "./service-api.js";

const databaseUrl = process.env.DATABASE_URL;
const dbTests = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

dbTests("service API: the usage report (PostgreSQL)", () => {
  const secret = "test-service-secret-0123456789abcdef";
  const project = `usage-${process.pid}-${Date.now()}`;
  const id = `project-${project}`;
  const app = new Hono();
  let prisma: PrismaClient;
  let system: PrismaClient;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const db = createDb(databaseUrl!);
    prisma = db.prisma;
    system = asSystem(prisma);
    close = async () => {
      await prisma.$disconnect();
      await db.pool.end();
    };
    await system.organization.create({
      data: { id, name: "Kettle", slug: id, createdAt: new Date() },
    });
    await system.space.create({ data: { id, organizationId: id, name: "Kettle" } });
    await creditAccount(prisma, id);
    // The route under test reads only the database and the secret.
    mountServiceApi(app, { prisma, secret } as ServiceApiDeps);
  });

  afterAll(async () => {
    if (!system) return;
    await system.organization.deleteMany({ where: { id } });
    await close();
  });

  it("reports computer time beside the model calls: its real cost and the credits taken for it", async () => {
    vi.stubEnv("COST_MARKUP", "2");
    await reconcileCreditPurchase(prisma, id, { id: `${id}-paid`, amountCents: 1000 });
    const month = new Date().toISOString().slice(0, 7);
    // Ninety minutes at $0.20 an hour: $0.30 of real cost, held and taken at its price of $0.60.
    const settled = async (kind: "computer" | "telephony", priceUsd: number) =>
      settleCredits(prisma, await reserveCredits(prisma, kind, id, priceUsd), priceUsd);
    await settled("computer", 0.6);
    await settled("telephony", 0.1);
    // Computer time taken before v0.48.0 recorded its real cost, which is reported as it was.
    const before = await reserveCredits(prisma, "computer", id, 0.2, { provider: "computers" });
    await settleCredits(prisma, before, 0.2);
    await system.billingEntry.update({
      where: { id: before },
      data: { usage: { costUsd: 0.05 } },
    });
    const response = await app.request(`${SERVICE_API_PATH}/usage?month=${month}`, {
      headers: { authorization: `Bearer ${secret}` },
    });
    expect(response.status).toBe(200);
    const report = (await response.json()) as { projects: Record<string, unknown>[] };
    expect(report.projects.find((row) => row.external_project_id === project)).toEqual({
      external_project_id: project,
      name: "Kettle",
      cost_usd: 0,
      charged_usd: 0,
      computer_cost_usd: expect.closeTo(0.35, 9),
      computer_charged_usd: expect.closeTo(0.8, 9),
      services_charged_usd: expect.closeTo(0.1, 9),
      credits_granted_usd: 10,
    });
  });

  it("leaves credits that have expired out of the balance", async () => {
    const credits = async () => {
      const response = await app.request(`${SERVICE_API_PATH}/credits?space_id=${id}`, {
        headers: { authorization: `Bearer ${secret}` },
      });
      return (await response.json()) as { has_account: boolean; balance_usd: number };
    };
    const { balance_usd: before } = await credits();
    const lapsed = { id: `${id}-lapsed`, amountCents: 10_000 };
    await reconcileCreditPurchase(prisma, id, lapsed);
    expect((await credits()).balance_usd).toBeCloseTo(before + 100, 6);
    // Its month ended and nothing has cleared it yet.
    await system.modelCreditLot.updateMany({
      where: { organizationId: id, amountMicros: 100_000_000n },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    expect(await credits()).toMatchObject({ has_account: true });
    expect((await credits()).balance_usd).toBeCloseTo(before, 6);
  });
});
