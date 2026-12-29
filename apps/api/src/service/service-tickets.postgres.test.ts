// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { randomUUID } from "node:crypto";
import type { RouterClient } from "@orpc/server";
import { createRouterClient } from "@orpc/server";
import type { PrismaClient } from "@rakazo/db";
import { asSystem, createDb } from "@rakazo/db";
import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";
import { forwardTicketChanges } from "./project-hub.js";
import type { ServiceApiDeps } from "./service-api.js";
import { mountServiceApi, SERVICE_API_PATH } from "./service-api.js";

const databaseUrl = process.env.DATABASE_URL;
const dbTests = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

dbTests("service API: the project hub's tickets (PostgreSQL)", () => {
  const secret = "test-service-secret-0123456789abcdef";
  const id = `tickets-${randomUUID()}`;
  const app = new Hono();
  const jobs = { enqueue: async () => {}, cancel: async () => {} };
  const events = { append: async () => {}, publishSpace: async () => {} };
  const sent: Record<string, unknown>[] = [];
  let system: PrismaClient;
  let close: () => Promise<void>;
  let client: RouterClient<ReturnType<typeof createRouter>>;
  const bots: Record<string, string> = {};

  const createTicket = async (externalId: string, title: string) => {
    const response = await app.request(`${SERVICE_API_PATH}/tickets`, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
      body: JSON.stringify({ space_id: id, external_id: externalId, title, assignee: "leads" }),
    });
    expect(response.status).toBe(200);
    return (await response.json()) as { ticket_id: string; ref: string; created: boolean };
  };
  const readTicket = async (externalId: string) =>
    (
      await app.request(`${SERVICE_API_PATH}/tickets?space_id=${id}&external_id=${externalId}`, {
        headers: { authorization: `Bearer ${secret}` },
      })
    ).json();
  const wokenRuns = (bot: string) =>
    system.run.count({ where: { spaceId: id, botId: bots[bot]!, trigger: "tickets" } });

  beforeAll(async () => {
    const db = createDb(databaseUrl!);
    system = asSystem(db.prisma);
    close = async () => {
      await db.prisma.$disconnect();
      await db.pool.end();
    };
    const email = `${id}@example.test`;
    await system.user.create({ data: { id, name: "Owner", email, emailVerified: true } });
    await system.organization.create({
      data: { id, name: "Kettle", slug: `project-${id}`, createdAt: new Date() },
    });
    await system.space.create({ data: { id, organizationId: id, name: "Kettle" } });
    await system.member.create({
      data: { id, organizationId: id, userId: id, role: "owner", createdAt: new Date() },
    });
    await system.spaceMember.create({
      data: {
        id,
        organizationId: id,
        spaceId: id,
        userId: id,
        role: "owner",
        createdAt: new Date(),
      },
    });
    for (const [name, spawnKey] of [
      ["Leads", "service:leads"],
      ["Content", "service:content"],
    ] as const) {
      const bot = await system.bot.create({
        data: { spaceId: id, userId: id, name, color: "test", spawnKey },
      });
      bots[name] = bot.id;
      await system.thread.create({ data: { spaceId: id, userId: id, botId: bot.id } });
    }
    const hubFetch = async (_url: unknown, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)));
      return new Response(null, { status: 200 });
    };
    const router = createRouter({
      prisma: db.prisma,
      env: {},
      jobs,
      events,
      onTicketChange: forwardTicketChanges({
        prisma: db.prisma,
        hubs: [
          {
            prefix: "project-",
            hub: {
              url: "https://hub.example",
              secret: "hub-secret",
              fetch: hubFetch as typeof fetch,
            },
          },
        ],
      }),
    } as unknown as RouterDeps);
    client = createRouterClient(router, {
      context: { actor: { userId: id, spaceId: id, email, isDeploymentOwner: false } },
    });
    mountServiceApi(app, { prisma: db.prisma, secret, jobs } as unknown as ServiceApiDeps);
  });

  beforeEach(() => {
    sent.length = 0;
  });

  afterAll(async () => {
    if (!system) return;
    await system.organization.deleteMany({ where: { id } });
    await system.user.deleteMany({ where: { id } });
    await close();
  });

  it("puts a ticket on the board once, numbers it and wakes its bot", async () => {
    const [first, repeat] = await Promise.all([
      createTicket("task_1", "Find shops"),
      createTicket("task_1", "Find shops"),
    ]);
    expect(first.ticket_id).toBe(repeat.ticket_id);
    expect([first.created, repeat.created].sort()).toEqual([false, true]);
    expect(await wokenRuns("Leads")).toBe(1);
    const second = await createTicket("task_2", "Find more shops");
    expect([first.ref, second.ref]).toEqual(["AGT-1", "AGT-2"]);
  });

  it("tells the hub of an edit, wakes a new assignee and keeps the tie to the hub", async () => {
    const { ticket_id: recordId } = await createTicket("task_3", "Write a post");
    const { collectionId } = await system.collectionRecord.findUniqueOrThrow({
      where: { id: recordId },
    });
    // What the copy from an old board leaves, so the ticket is not copied again.
    const copied = { spaceId: id, collectionId, recordId, kind: "source", value: "board_ticket:3" };
    await system.collectionRecordKey.create({ data: copied });
    await client.collections.records.save({
      collectionId,
      recordId,
      values: { status: "review", assignee: "Content", comments: "Draft is ready." },
      // A save cannot take another ticket's place at the hub.
      keys: [{ kind: "source", value: "hub_ticket:task_2" }],
    });
    expect(await system.collectionRecordKey.count({ where: copied })).toBe(1);

    expect(await wokenRuns("Content")).toBe(1);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      type: "ticket.updated",
      space_id: id,
      external_id: "task_3",
      status: "review",
      assignee: "Content",
      comments: [{ body: "Draft is ready.", by_bot: false }],
    });
    expect(await readTicket("task_3")).toMatchObject({ ticket_id: recordId, status: "review" });
    expect(await readTicket("task_2")).toMatchObject({ title: "Find more shops" });
  });

  it("says nothing to the hub about a record it did not create", async () => {
    const board = await system.collection.findFirstOrThrow({ where: { spaceId: id } });
    await client.collections.records.save({
      collectionId: board.id,
      values: { title: "My own", status: "todo" },
    });
    await createTicket("task_4", "Marker");
    const marker = await system.collectionRecord.findFirstOrThrow({
      where: { spaceId: id, keys: { some: { value: "hub_ticket:task_4" } } },
    });
    await client.collections.records.save({
      collectionId: board.id,
      recordId: marker.id,
      values: { status: "doing" },
    });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ external_id: "task_4" });
  });
});
