// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@rakazo/db";
import { asSystem, createDb } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spaceGrowth } from "./service-growth.js";

const databaseUrl = process.env.DATABASE_URL;
const dbTests = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

dbTests("service API: growth channels for the dashboard (PostgreSQL)", () => {
  const id = `growth-${randomUUID()}`;
  const quiet = `${id}-quiet`;
  const now = new Date("2027-03-10T12:00:00.000Z");
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
  let system: PrismaClient;
  let close: () => Promise<void>;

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
    for (const spaceId of [id, quiet]) {
      await system.space.create({ data: { id: spaceId, organizationId: id, name: "Kettle" } });
    }
    const owner = { spaceId: id, userId: id };
    const bot = async (name: string, spawnKey: string) =>
      (await system.bot.create({ data: { ...owner, name, color: "test", spawnKey } })).id;
    const content = await bot("Content", "service:content");
    const leads = await bot("Leads", "service:leads");
    await system.routine.create({
      data: {
        ...owner,
        botId: content,
        name: "Posts",
        prompt: "Write posts.",
        crons: ["0 9 * * 1"],
        active: true,
        nextRunAt: new Date("2027-03-15T09:00:00.000Z"),
      },
    });

    const thread = await system.thread.create({ data: { ...owner, botId: content } });
    const task = await system.task.create({
      data: { ...owner, botId: content, threadId: thread.id, prompt: "Post.", status: "completed" },
    });
    const run = await system.run.create({
      data: {
        ...owner,
        botId: content,
        threadId: thread.id,
        taskId: task.id,
        status: "completed",
        trigger: "routine",
      },
    });
    // A batch stores each action once in `batchActions`; its request has one item per call.
    const effect = (kind: string, status: string, updatedAt: Date, items?: string[]) =>
      system.externalEffect.create({
        data: {
          spaceId: id,
          runId: run.id,
          kind,
          status,
          idempotencyKey: randomUUID(),
          request: items
            ? { tools: items.map((slug) => ({ tool_slug: slug, arguments: {} })) }
            : {},
          result: status === "completed" ? { data: {} } : undefined,
          updatedAt,
          ...(items ? { batchActions: [...new Set(items)] } : {}),
        },
      });
    const batch = "COMPOSIO_MULTI_EXECUTE_TOOL";
    const post = "TWITTER_CREATION_OF_A_POST";
    await effect(batch, "pending", daysAgo(20), [post, post]);
    await effect(post, "pending", daysAgo(1));
    await effect(batch, "completed", daysAgo(2), [post, "GMAIL_SEND_EMAIL"]);
    await effect(batch, "completed", daysAgo(9), [post]);
    await effect(batch, "pending", daysAgo(1), ["GMAIL_SEND_EMAIL"]);
    await effect(post, "denied", daysAgo(1));
    // Calls through the catalog or a bound connection keep their arguments inside an approval
    // envelope; the effect is named after the tool it resolved to.
    const enveloped = (kind: string, request: Prisma.InputJsonArray, batchActions?: string[]) =>
      system.externalEffect.create({
        data: {
          spaceId: id,
          runId: run.id,
          kind,
          status: "pending",
          idempotencyKey: randomUUID(),
          request,
          ...(batchActions ? { batchActions } : {}),
        },
      });
    const marker = "__rakazoCatalogTool";
    const twoPosts = { tools: [{ tool_slug: post }, { tool_slug: post }] };
    await enveloped(post, [
      marker,
      "composio_execute_tool",
      { id: `r:${post}`, arguments: { text: "Hi." } },
    ]);
    await enveloped(
      batch,
      [marker, "composio_execute_tool", { id: `r:${batch}`, arguments: twoPosts }],
      [post],
    );
    await enveloped(
      batch,
      [
        marker,
        "direct",
        { route: { connectorId: "c", resourceId: "r", toolName: batch }, args: twoPosts },
      ],
      [post],
    );
    // A failed call still completes, with the error as its result.
    const failedPost = await effect(post, "completed", daysAgo(1));
    await system.externalEffect.update({
      where: { id: failedPost.id },
      data: { result: { error: "1 out of 1 tools failed" }, updatedAt: daysAgo(1) },
    });
    // More than one page of posts waiting.
    await system.externalEffect.createMany({
      data: Array.from({ length: 501 }, () => ({
        spaceId: id,
        runId: run.id,
        kind: post,
        status: "pending",
        idempotencyKey: randomUUID(),
        request: {},
      })),
    });

    await system.botEmailAddress.create({ data: { name: `leads-${id}`, botId: leads } });
    let n = 0;
    const mail = (sent: boolean, threadId: string, receivedAt: Date, readAt: Date | null = null) =>
      system.botEmailMessage.create({
        data: {
          spaceId: id,
          botId: leads,
          key: `m${n++}`,
          fromAddress: sent ? "leads@example.test" : "ada@example.test",
          fromName: sent ? "Leads" : "Ada",
          verified: true,
          sent,
          to: sent ? ["ada@example.test", "bo@example.test"] : ["leads@example.test"],
          cc: [],
          references: [],
          subject: `Hello ${threadId}`,
          text: "Hi.",
          threadId,
          receivedAt,
          readAt,
        },
      });
    await mail(true, "t1", daysAgo(3));
    await mail(false, "t1", daysAgo(2), daysAgo(1));
    await mail(true, "t2", daysAgo(1));
    await mail(true, "t1", daysAgo(0.5));
    await mail(true, "t3", daysAgo(30));
    await mail(false, "t3", daysAgo(1));
    // Someone wrote in first and the bot answered: that is not a reply to outreach.
    await mail(false, "t4", daysAgo(5));
    await mail(true, "t4", daysAgo(4));
  });

  afterAll(async () => {
    if (!system) return;
    await system.organization.deleteMany({ where: { id } });
    await system.user.deleteMany({ where: { id } });
    await close();
  });

  it("counts posts on X waiting and published this week, and when the next ones are drafted", async () => {
    const growth = await spaceGrowth(system, id, now);
    expect(growth.posts).toEqual({
      networks: [{ network: "X", waiting: 509, published_this_week: 1 }],
      next_draft_at: "2027-03-15T09:00:00.000Z",
    });
  });

  it("counts outreach from the last 14 days, threads that got a reply, and the inbox", async () => {
    const growth = await spaceGrowth(system, id, now);
    expect(growth.mail?.outreach).toMatchObject({ sent: 4, threads: 3, replied: 1 });
    expect(growth.mail?.outreach.recent.map((m) => [m.subject, m.recipients, m.replied])).toEqual([
      ["Hello t1", 2, true],
      ["Hello t2", 2, false],
      ["Hello t1", 2, true],
      ["Hello t4", 2, false],
    ]);
    expect(growth.mail?.inbox.unread).toBe(2);
    expect(growth.mail?.inbox.recent.map((m) => [m.from, m.subject, m.read])).toEqual([
      ["Ada", "Hello t3", false],
      ["Ada", "Hello t1", true],
      ["Ada", "Hello t4", false],
    ]);
  });

  it("reports no mail and no posts for a Space whose bots have neither", async () => {
    expect(await spaceGrowth(system, quiet, now)).toEqual({
      space_id: quiet,
      posts: {
        networks: [{ network: "X", waiting: 0, published_this_week: 0 }],
        next_draft_at: null,
      },
      mail: null,
    });
  });
});
