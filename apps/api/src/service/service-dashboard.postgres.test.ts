// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@rakazo/db";
import { asSystem, createDb } from "@rakazo/db";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ServiceApiDeps } from "./service-api.js";
import { mountServiceApi, SERVICE_API_PATH } from "./service-api.js";

const databaseUrl = process.env.DATABASE_URL;
const dbTests = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

dbTests("service API: routines and bot activity for the dashboard (PostgreSQL)", () => {
  const secret = "test-service-secret-0123456789abcdef";
  const id = `dashboard-${randomUUID()}`;
  const app = new Hono();
  let system: PrismaClient;
  let close: () => Promise<void>;
  const bots: Record<string, string> = {};

  const read = (path: string, token = secret) =>
    app.request(`${SERVICE_API_PATH}/${path}`, { headers: { authorization: `Bearer ${token}` } });

  beforeAll(async () => {
    const db = createDb(databaseUrl!);
    system = asSystem(db.prisma);
    close = async () => {
      await db.prisma.$disconnect();
      await db.pool.end();
    };
    await system.user.create({
      data: { id, name: "Owner", email: `${id}@example.test`, emailVerified: true },
    });
    await system.organization.create({
      data: { id, name: "Kettle", slug: id, createdAt: new Date() },
    });
    await system.space.create({ data: { id, organizationId: id, name: "Kettle" } });
    for (const name of ["CEO", "Leads", "Content"]) {
      const bot = await system.bot.create({
        data: { spaceId: id, userId: id, name, color: "test" },
      });
      bots[name] = bot.id;
    }
    const owner = { spaceId: id, userId: id };
    const next = new Date("2027-01-01T06:00:00.000Z");
    await system.routine.create({
      data: {
        ...owner,
        botId: bots.CEO!,
        name: "Check-in",
        prompt: "Check in.",
        crons: ["0 */6 * * *"],
        active: true,
        nextRunAt: next,
      },
    });
    await system.routine.create({
      data: {
        ...owner,
        botId: bots.Leads!,
        name: "Weekly leads",
        prompt: "Find leads.",
        crons: ["0 10 * * 1"],
      },
    });
    const run = async (bot: string, status: string, createdAt: Date) => {
      const thread = await system.thread.create({ data: { ...owner, botId: bots[bot]! } });
      const task = await system.task.create({
        data: { ...owner, botId: bots[bot]!, threadId: thread.id, prompt: "Work.", status },
      });
      return system.run.create({
        data: {
          ...owner,
          botId: bots[bot]!,
          threadId: thread.id,
          taskId: task.id,
          trigger: "routine",
          status,
          createdAt,
        },
      });
    };
    await run("Content", "completed", new Date("2027-01-01T01:00:00.000Z"));
    await run("CEO", "running", new Date("2027-01-01T02:00:00.000Z"));
    await run("Leads", "waiting_input", new Date("2027-01-01T03:00:00.000Z"));
    // The route under test reads only the database and the secret.
    mountServiceApi(app, { prisma: db.prisma, secret } as ServiceApiDeps);
  });

  afterAll(async () => {
    if (!system) return;
    await system.organization.deleteMany({ where: { id } });
    await system.user.deleteMany({ where: { id } });
    await close();
  });

  it("lists the Space's routines soonest first, a paused one with no next run", async () => {
    const response = await read(`routines?space_id=${id}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      space_id: id,
      routines: [
        {
          id: expect.any(String),
          name: "Check-in",
          bot: { id: bots.CEO, name: "CEO" },
          active: true,
          schedule: ["0 */6 * * *"],
          timezone: "UTC",
          next_run_at: "2027-01-01T06:00:00.000Z",
          last_run_at: null,
        },
        {
          id: expect.any(String),
          name: "Weekly leads",
          bot: { id: bots.Leads, name: "Leads" },
          active: false,
          schedule: ["0 10 * * 1"],
          timezone: "UTC",
          next_run_at: null,
          last_run_at: null,
        },
      ],
    });
  });

  it("says which bots are working or waiting on the owner, and lists the latest runs newest first", async () => {
    const response = await read(`activity?space_id=${id}`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      now: unknown[];
      recent: { bot: { name: string }; status: string }[];
    };
    expect(body.now).toEqual([
      { bot: { id: bots.CEO, name: "CEO" }, state: "working", since: "2027-01-01T02:00:00.000Z" },
      {
        bot: { id: bots.Leads, name: "Leads" },
        state: "waiting_on_owner",
        since: "2027-01-01T03:00:00.000Z",
      },
    ]);
    expect(body.recent.map((run) => [run.bot.name, run.status])).toEqual([
      ["Leads", "waiting_input"],
      ["CEO", "running"],
      ["Content", "completed"],
    ]);
  });

  it("refuses a caller without the secret and an unknown Space", async () => {
    expect(
      (await read(`routines?space_id=${id}`, "wrong-secret-0123456789abcdef0123")).status,
    ).toBe(401);
    const unknown = await read("activity?space_id=no-such-space");
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: "space_not_found" });
  });
});
