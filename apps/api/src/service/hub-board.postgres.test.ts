// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { JobPublisher } from "@rakazo/adapter-kit";
import type { CollectionRecordNotice } from "@rakazo/adapters";
import { createBoardAssigneeWaker } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import {
  asSystem,
  createDb,
  hubTicketKey,
  migrateBoardsExclusively,
  runAsSystem,
  saveCollectionRecord,
} from "@rakazo/db";
import { Hono } from "hono";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureHubBoard, hubTicketOfRecord } from "./hub-board.js";
import { forwardTicketChanges } from "./project-hub.js";
import type { ServiceApiDeps } from "./service-api.js";
import { mountServiceApi, SERVICE_API_PATH } from "./service-api.js";

const databaseUrl = process.env.DATABASE_URL;
const dbTests = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

dbTests("service API: the project hub's tickets (PostgreSQL)", () => {
  const secret = "test-service-secret-0123456789abcdef";
  const db = databaseUrl ? createDb(databaseUrl) : (undefined as never);
  let system: PrismaClient;
  let id: string;
  let actor: Actor;
  let bots: Record<"operator" | "leads", string>;
  let app: Hono;
  let hubFetch: ReturnType<typeof vi.fn<typeof fetch>>;
  let notify: (notice: CollectionRecordNotice) => Promise<void>;

  const send = (body: Record<string, unknown>) =>
    app.request(`${SERVICE_API_PATH}/tickets`, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
      body: JSON.stringify({ space_id: id, ...body }),
    });
  const read = (externalId: string) =>
    app.request(
      `${SERVICE_API_PATH}/tickets?${new URLSearchParams({ space_id: id, external_id: externalId })}`,
      { headers: { authorization: `Bearer ${secret}` } },
    );
  const runs = () =>
    system.run.findMany({
      where: { spaceId: id },
      orderBy: { createdAt: "asc" },
      select: { botId: true, trigger: true, status: true, prompt: true },
    });
  const recordOf = (externalId: string) =>
    system.collectionRecordKey.findFirstOrThrow({
      where: { spaceId: id, value: hubTicketKey(externalId) },
      select: { recordId: true, collectionId: true },
    });

  beforeAll(() => {
    system = asSystem(db.prisma);
  });
  beforeEach(async () => {
    id = `board-${randomUUID()}`;
    await system.user.create({
      data: { id, name: "Owner", email: `${id}@example.test`, emailVerified: true },
    });
    await system.organization.create({
      data: { id, name: "Kettle", slug: id, createdAt: new Date() },
    });
    await system.space.create({ data: { id, organizationId: id, name: "Kettle" } });
    await system.member.create({
      data: { id, organizationId: id, userId: id, role: "owner", createdAt: new Date() },
    });
    const bot = async (name: string, spawnKey: string) => {
      const owner = { spaceId: id, userId: id };
      const made = await system.bot.create({ data: { ...owner, name, color: "test", spawnKey } });
      await system.thread.create({ data: { ...owner, botId: made.id } });
      return made.id;
    };
    bots = {
      operator: await bot("Operator", "service:operator"),
      leads: await bot("Leads", "service:leads"),
    };
    actor = { userId: id, spaceId: id, email: `${id}@example.test`, isDeploymentOwner: false };
    hubFetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }));
    const jobs = { enqueue: vi.fn(async () => {}) } as unknown as JobPublisher;
    notify = forwardTicketChanges(createBoardAssigneeWaker({ prisma: system, jobs }), {
      prisma: db.prisma,
      hub: { url: "https://hub.example.test/events", secret: "hub-secret", fetch: hubFetch },
    });
    app = new Hono();
    mountServiceApi(app, { prisma: db.prisma, secret, onRecordChange: notify } as ServiceApiDeps);
  });
  afterEach(async () => {
    await system.organization.deleteMany({ where: { id } });
    await system.user.deleteMany({ where: { id } });
  });
  afterAll(async () => {
    await db?.prisma.$disconnect();
    await db?.pool.end();
  });

  it("puts a ticket on the board once, starts its bot and reads it back", async () => {
    const first = await send({ external_id: "task_1", title: "Write the plan" });
    expect(first.status).toBe(200);
    const made = await first.json();
    expect(made).toMatchObject({
      ref: "AGT-1",
      status: "todo",
      title: "Write the plan",
      created: true,
    });
    const again = await (await send({ external_id: "task_1", title: "Changed" })).json();
    expect(again).toEqual({ ...made, created: false });
    expect(await (await read("task_1")).json()).toEqual({
      ticket_id: made.ticket_id,
      ref: "AGT-1",
      status: "todo",
      title: "Write the plan",
      updated_at: made.updated_at,
    });
    expect((await read("task_none")).status).toBe(404);
    const [run, ...more] = await runs();
    expect(more).toEqual([]);
    expect(run).toMatchObject({ botId: bots.operator, trigger: "tickets", status: "queued" });
    expect(run!.prompt).toContain("AGT-1");
  });

  it("numbers tickets made at once one after another, and makes a repeat only once", async () => {
    const answers = await Promise.all(
      ["a", "b", "c", "a"].map(async (externalId) =>
        (await send({ external_id: externalId, title: externalId })).json(),
      ),
    );
    expect(new Set(answers.map((answer) => answer.ref))).toEqual(
      new Set(["AGT-1", "AGT-2", "AGT-3"]),
    );
    expect(answers.filter((answer) => answer.created)).toHaveLength(3);
  });

  it("tells the hub how a ticket moves, and keeps the hub's id when a bot rewrites the record", async () => {
    await send({ external_id: "task_1", title: "Write the plan" });
    await vi.waitFor(() => expect(hubFetch).toHaveBeenCalledTimes(1));
    const { recordId, collectionId } = await recordOf("task_1");
    const values = {
      status: "done",
      comments: "[2027-01-02 03:04] Operator: Plan written.",
    };
    await runAsSystem("test save", () =>
      saveCollectionRecord(
        db.prisma,
        { spaceId: id, userId: id, botId: bots.operator },
        { collectionId, recordId, values, keys: [{ kind: "source", value: "mine" }] },
      ),
    );
    const saved = await system.collectionRecord.findUniqueOrThrow({ where: { id: recordId } });
    await notify({
      spaceId: id,
      botId: bots.operator,
      change: {
        collectionId,
        record: {
          id: recordId,
          values: saved.values as Record<string, unknown>,
          archivedAt: null,
        },
        previousValues: { assignee: "Operator" },
      },
    } as CollectionRecordNotice);
    await vi.waitFor(() => expect(hubFetch).toHaveBeenCalledTimes(2));
    expect(JSON.parse(String(hubFetch.mock.calls[1]![1]!.body))).toEqual({
      type: "ticket.updated",
      space_id: id,
      external_id: "task_1",
      ref: "AGT-1",
      title: "Write the plan",
      status: "done",
      assignee: "Operator",
      updated_at: saved.updatedAt.toISOString(),
      completed_at: saved.updatedAt.toISOString(),
      comments: [
        {
          id: expect.any(String),
          author: "Operator",
          by_bot: true,
          body: "Plan written.",
          at: "2027-01-02T03:04:00.000Z",
        },
      ],
    });
    // The bot that changed the record was not started on it again.
    expect(await runs()).toHaveLength(1);
  });

  it("starts the bot a record is handed to, never on other changes or by its own hand", async () => {
    const board = await runAsSystem("test board", () => ensureHubBoard(db.prisma, actor));
    const wake = createBoardAssigneeWaker({
      prisma: system,
      jobs: { enqueue: vi.fn(async () => {}) } as unknown as JobPublisher,
    });
    const change = (
      values: Record<string, unknown>,
      previousValues: Record<string, unknown> | null,
      botId?: string,
    ) =>
      wake({
        spaceId: id,
        botId,
        change: {
          collectionId: board.id,
          record: { id: "record-1", values, archivedAt: null },
          previousValues,
        },
      } as CollectionRecordNotice);
    await change({ assignee: "leads", status: "todo" }, null, bots.leads);
    await change({ assignee: "leads", status: "doing" }, { assignee: "leads" });
    await change({ assignee: "leads", status: "done" }, null);
    await change({ assignee: "Someone else", status: "todo" }, null);
    expect(await runs()).toEqual([]);
    await change({ assignee: "leads", status: "todo" }, { assignee: "Operator" }, bots.operator);
    expect((await runs()).map((run) => run.botId)).toEqual([bots.leads]);
  });

  it("finds the tickets of an earlier release after they are copied, and numbers on from them", async () => {
    const migration = (name: string) =>
      readFileSync(
        new URL(`../../../../packages/db/prisma/migrations/${name}/migration.sql`, import.meta.url),
        "utf8",
      );
    // The app's own login may not make tables, so the earlier release's come from the owner's.
    const owner = createDb(process.env.DATABASE_MIGRATION_URL ?? databaseUrl!);
    for (const name of [
      "20261009120000_add_boards",
      "20261231230000_ticket_archive",
      "20270101120000_ticket_external_id",
    ])
      await owner.pool.query(migration(name));
    try {
      await owner.pool.query("GRANT SELECT ON boards, tickets, ticket_comments TO rakazo_app");
      await owner.pool.query(
        `INSERT INTO boards (id, "spaceId", name, "ticketPrefix", "updatedAt")
         VALUES ('board-1', $1, 'Board', 'AGT', now())`,
        [id],
      );
      await owner.pool.query(
        `INSERT INTO tickets (id, "boardId", "spaceId", number, title, status, "externalId", "assigneeBotId", "updatedAt")
         VALUES ('ticket-7', 'board-1', $1, 7, 'Old ticket', 'review', 'task_old', $2, now()),
                ('ticket-8', 'board-1', $1, 8, 'Made by hand', 'todo', NULL, NULL, now())`,
        [id, bots.operator],
      );
      // An API and a worker start together: each ticket is copied once.
      await Promise.all([
        migrateBoardsExclusively(db.pool, db.prisma),
        migrateBoardsExclusively(db.pool, db.prisma),
      ]);
      expect(await system.collectionRecord.count({ where: { spaceId: id } })).toBe(2);
      expect(await (await read("task_old")).json()).toMatchObject({
        ticket_id: "ticket-7",
        ref: "AGT-7",
        status: "review",
        title: "Old ticket",
      });
      expect(
        await (await send({ external_id: "task_old", title: "Old ticket" })).json(),
      ).toMatchObject({ ticket_id: "ticket-7", created: false });
      expect(await (await send({ external_id: "task_new", title: "New" })).json()).toMatchObject({
        ref: "AGT-9",
        created: true,
      });
      // A ticket made by hand was never the hub's to hear about.
      const [byHand] = await system.collectionRecordKey.findMany({
        where: { spaceId: id, value: "board_ticket:ticket-8" },
      });
      expect(await hubTicketOfRecord(system, id, byHand!.recordId)).toBeNull();
    } finally {
      await owner.pool.query("DROP TABLE ticket_comments, tickets, boards");
      await owner.prisma.$disconnect();
      await owner.pool.end();
    }
  });
});
