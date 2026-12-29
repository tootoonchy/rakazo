// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import type { PrismaClient } from "@rakazo/db";
import { asSystem, createDb } from "@rakazo/db";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ServiceApiDeps } from "./service-api.js";
import { hubPrefix, mountServiceApi, SERVICE_API_PATH } from "./service-api.js";

const databaseUrl = process.env.DATABASE_URL;
const dbTests = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

dbTests("service API: several hubs on one deployment (PostgreSQL)", () => {
  const main = "main-service-secret-0123456789abcdef";
  const visa = "visa-service-secret-0123456789abcdef";
  const run = `${process.pid}-${Date.now()}`;
  const mainSpace = `hubs-main-${run}`;
  const visaSpace = `hubs-visa-${run}`;
  const ownSpace = `hubs-own-${run}`;
  const app = new Hono();
  let system: PrismaClient;
  let close: () => Promise<void>;

  const describeProject = (spaceId: string, token: string) =>
    app.request(`${SERVICE_API_PATH}/project`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ space_id: spaceId, project_type: "startup", project_name: "Kettle" }),
    });

  beforeAll(async () => {
    const db = createDb(databaseUrl!);
    system = asSystem(db.prisma);
    close = async () => {
      await db.prisma.$disconnect();
      await db.pool.end();
    };
    for (const [id, slug] of [
      [mainSpace, `${hubPrefix()}${run}`],
      [visaSpace, `${hubPrefix("visa")}${run}`],
      [ownSpace, `org-${run}`],
    ] as const) {
      await system.organization.create({
        data: { id, name: "Kettle", slug, createdAt: new Date() },
      });
      await system.space.create({
        data: { id, organizationId: id, name: "Kettle", isDefault: true },
      });
    }
    mountServiceApi(app, {
      prisma: db.prisma,
      secret: main,
      hubs: [{ id: "visa", secret: visa }],
    } as ServiceApiDeps);
  });

  afterAll(async () => {
    if (!system) return;
    await system.organization.deleteMany({
      where: { id: { in: [mainSpace, visaSpace, ownSpace] } },
    });
    await close();
  });

  it("lets each hub reach its own Spaces only", async () => {
    expect((await describeProject(visaSpace, visa)).status).toBe(200);
    expect((await describeProject(mainSpace, main)).status).toBe(200);
    const crossed = await describeProject(mainSpace, visa);
    expect(crossed.status).toBe(404);
    expect(await crossed.json()).toEqual({ error: "space_not_found" });
    expect((await describeProject(visaSpace, main)).status).toBe(404);
    // A Space a person made in the app belongs to no hub.
    expect((await describeProject(ownSpace, main)).status).toBe(404);
    expect((await describeProject(visaSpace, "not-a-hub-secret-0123456789abcdef")).status).toBe(
      401,
    );
  });
});
