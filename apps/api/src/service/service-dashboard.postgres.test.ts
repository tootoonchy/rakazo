// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { randomUUID } from "node:crypto";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { asSystem, createDb } from "@rakazo/db";
import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ServiceApiDeps } from "./service-api.js";
import { mountServiceApi, SERVICE_API_PATH } from "./service-api.js";
import type { RoutineActions } from "./service-routines.js";

const databaseUrl = process.env.DATABASE_URL;
const dbTests = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

dbTests("service API: routines and bot activity for the dashboard (PostgreSQL)", () => {
  const secret = "test-service-secret-0123456789abcdef";
  const id = `dashboard-${randomUUID()}`;
  const app = new Hono();
  let system: PrismaClient;
  let close: () => Promise<void>;
  const bots: Record<string, string> = {};

  const routines: Record<string, string> = {};
  const updates: unknown[] = [];
  let refuse: Error | null = null;
  // The app's own routine procedures have their own tests; these record what the hub asked for.
  const actions: RoutineActions = {
    update: async (actor, input) => {
      if (refuse) throw refuse;
      updates.push({ userId: actor.userId, ...input });
    },
    runNow: async (_actor, routineId) => ({ runId: `run-of-${routineId}` }),
  };

  const read = (path: string, token = secret) =>
    app.request(`${SERVICE_API_PATH}/${path}`, { headers: { authorization: `Bearer ${token}` } });
  const send = (path: string, body: unknown) =>
    app.request(`${SERVICE_API_PATH}/${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });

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
    await system.member.create({
      data: {
        id: `${id}-owner`,
        organizationId: id,
        userId: id,
        role: "owner",
        createdAt: new Date(),
      },
    });
    const starters = { CEO: "service:ceo", Leads: "service:leads", Content: null };
    for (const [name, spawnKey] of Object.entries(starters)) {
      const bot = await system.bot.create({
        data: { spaceId: id, userId: id, name, color: "test", spawnKey },
      });
      bots[name] = bot.id;
    }
    const owner = { spaceId: id, userId: id };
    const next = new Date("2027-01-01T06:00:00.000Z");
    routines.checkIn = (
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
      })
    ).id;
    routines.leads = (
      await system.routine.create({
        data: {
          ...owner,
          botId: bots.Leads!,
          name: "Weekly leads",
          prompt: "Find leads.",
          crons: ["0 10 * * 1"],
        },
      })
    ).id;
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
    mountServiceApi(app, { prisma: db.prisma, secret, routines: actions } as ServiceApiDeps);
  });

  beforeEach(() => {
    updates.length = 0;
    refuse = null;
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
          category: "ceo",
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
          category: "leads",
          active: false,
          schedule: ["0 10 * * 1"],
          timezone: "UTC",
          next_run_at: null,
          last_run_at: null,
        },
      ],
    });
  });

  it("says which bots are working, waiting on the owner or idle, and lists the latest runs newest first", async () => {
    const response = await read(`activity?space_id=${id}`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      bots: unknown[];
      recent: { bot: { name: string }; status: string }[];
    };
    expect(body.bots).toEqual([
      {
        bot: { id: bots.CEO, name: "CEO" },
        category: "ceo",
        state: "working",
        since: "2027-01-01T02:00:00.000Z",
      },
      {
        bot: { id: bots.Leads, name: "Leads" },
        category: "leads",
        state: "waiting_on_owner",
        since: "2027-01-01T03:00:00.000Z",
      },
      { bot: { id: bots.Content, name: "Content" }, category: null, state: "idle", since: null },
    ]);
    expect(body.recent.map((run) => [run.bot.name, run.status])).toEqual([
      ["Leads", "waiting_input"],
      ["CEO", "running"],
      ["Content", "completed"],
    ]);
  });

  it("turns a routine off and sets the CEO's check-in hours as the Space's owner", async () => {
    const off = await send("routines", { space_id: id, routine_id: routines.leads, active: false });
    expect(off.status).toBe(200);
    expect(((await off.json()) as { id: string }).id).toBe(routines.leads);
    const hours = await send("routines", {
      space_id: id,
      routine_id: routines.checkIn,
      check_in_hours: 12,
    });
    expect(hours.status).toBe(200);
    expect(updates).toEqual([
      { userId: id, routineId: routines.leads, active: false },
      { userId: id, routineId: routines.checkIn, crons: ["0 */12 * * *"] },
    ]);
  });

  it("sets check-in hours only on the CEO's routines, and only to hours that divide a day", async () => {
    const leads = await send("routines", {
      space_id: id,
      routine_id: routines.leads,
      check_in_hours: 6,
    });
    expect(leads.status).toBe(400);
    expect(await leads.json()).toEqual({ error: "not_a_ceo_routine" });
    const odd = await send("routines", {
      space_id: id,
      routine_id: routines.checkIn,
      check_in_hours: 5,
    });
    expect(odd.status).toBe(400);
    expect(await send("routines", { space_id: id, routine_id: routines.checkIn })).toHaveProperty(
      "status",
      400,
    );
    expect(updates).toEqual([]);
  });

  it("answers the app's refusal of a change with a stable code", async () => {
    refuse = new ClientError("BAD_REQUEST", "This routine needs a trigger.");
    const refused = await send("routines", {
      space_id: id,
      routine_id: routines.checkIn,
      active: true,
    });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "routine_change_refused" });
  });

  it("wakes a routine now, and only one in the Space", async () => {
    const woken = await send("routines/wake", { space_id: id, routine_id: routines.checkIn });
    expect(woken.status).toBe(200);
    expect(await woken.json()).toEqual({
      routine_id: routines.checkIn,
      run_id: `run-of-${routines.checkIn}`,
    });
    const elsewhere = await send("routines/wake", { space_id: id, routine_id: "no-such-routine" });
    expect(elsewhere.status).toBe(404);
    expect(await elsewhere.json()).toEqual({ error: "routine_not_found" });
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
