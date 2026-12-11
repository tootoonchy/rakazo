// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { POST_ACTIONS } from "@rakazo/adapters";
import type { PrismaClient } from "@rakazo/db";
import { requireSpace } from "./service-dashboard.js";
import { starterSpawnKey } from "./service-starters.js";

const DAY_MS = 86_400_000;
const RECENT = 5;

type PostEffect = { kind: string; status: string; batchActions: unknown; updatedAt: Date };

/** The networks an effect posts to, once per post: each named action in a batch, or the call. */
function networksIn(effect: Pick<PostEffect, "kind" | "batchActions">): string[] {
  const actions = Array.isArray(effect.batchActions) ? effect.batchActions : [effect.kind];
  return actions.flatMap((action) => {
    const post = POST_ACTIONS.find(
      (entry) => typeof action === "string" && action.endsWith(entry.action),
    );
    return post ? [post.network] : [];
  });
}

/** Per network: posts waiting for the owner's approval, and those published since `weekAgo`. */
function postCounts(effects: readonly PostEffect[], weekAgo: Date) {
  const networks = new Map<
    string,
    { network: string; waiting: number; published_this_week: number }
  >();
  for (const { network } of POST_ACTIONS) {
    networks.set(network, { network, waiting: 0, published_this_week: 0 });
  }
  for (const effect of effects) {
    for (const network of networksIn(effect)) {
      const counts = networks.get(network)!;
      if (effect.status === "pending") counts.waiting += 1;
      else if (effect.status === "completed" && effect.updatedAt >= weekAgo) {
        counts.published_this_week += 1;
      }
    }
  }
  return [...networks.values()];
}

async function postStatus(prisma: PrismaClient, spaceId: string, now: Date) {
  const weekAgo = new Date(now.getTime() - 7 * DAY_MS);
  const actions = POST_ACTIONS.map((entry) => entry.action);
  const [effects, next] = await Promise.all([
    prisma.externalEffect.findMany({
      where: {
        spaceId,
        OR: actions.flatMap((action) => [
          { kind: { endsWith: action } },
          { batchActions: { array_contains: [action] } },
        ]),
        AND: [
          { OR: [{ status: "pending" }, { status: "completed", updatedAt: { gte: weekAgo } }] },
        ],
      },
      select: { kind: true, status: true, batchActions: true, updatedAt: true },
      take: 500,
    }),
    // The content bot writes the posts; its next run is when the next ones are drafted.
    prisma.routine.findFirst({
      where: {
        spaceId,
        active: true,
        nextRunAt: { not: null },
        bot: { spawnKey: starterSpawnKey("content"), archivedAt: null },
      },
      orderBy: { nextRunAt: "asc" },
      select: { nextRunAt: true },
    }),
  ]);
  return {
    networks: postCounts(effects, weekAgo),
    next_draft_at: next?.nextRunAt?.toISOString() ?? null,
  };
}

/**
 * The Space's bot mail, or null while no bot in it has an address. Outreach is mail its bots sent
 * in the last 14 days; a thread counts as replied once mail came back on it.
 */
async function mailStatus(prisma: PrismaClient, spaceId: string, now: Date) {
  const address = await prisma.botEmailAddress.findFirst({
    where: { bot: { spaceId, archivedAt: null } },
    select: { name: true },
  });
  if (!address) return null;
  const since = new Date(now.getTime() - 14 * DAY_MS);
  const [sent, unread, inbox] = await Promise.all([
    prisma.botEmailMessage.findMany({
      where: { spaceId, sent: true, receivedAt: { gte: since } },
      orderBy: { receivedAt: "desc" },
      select: { subject: true, to: true, receivedAt: true, threadId: true },
      take: 1000,
    }),
    prisma.botEmailMessage.count({
      where: { spaceId, sent: false, readAt: null, archivedAt: null },
    }),
    prisma.botEmailMessage.findMany({
      where: { spaceId, sent: false, archivedAt: null },
      orderBy: { receivedAt: "desc" },
      select: { fromName: true, fromAddress: true, subject: true, receivedAt: true, readAt: true },
      take: RECENT,
    }),
  ]);
  const threads = [...new Set(sent.flatMap((message) => message.threadId ?? []))];
  const replies = threads.length
    ? await prisma.botEmailMessage.findMany({
        where: { spaceId, sent: false, threadId: { in: threads } },
        distinct: ["threadId"],
        select: { threadId: true },
      })
    : [];
  const replied = new Set(replies.map((reply) => reply.threadId));
  return {
    outreach: {
      sent: sent.length,
      threads: threads.length,
      replied: replied.size,
      recent: sent.slice(0, RECENT).map((message) => ({
        subject: message.subject,
        recipients: message.to.length,
        sent_at: message.receivedAt.toISOString(),
        replied: message.threadId !== null && replied.has(message.threadId),
      })),
    },
    inbox: {
      unread,
      recent: inbox.map((message) => ({
        from: message.fromName || message.fromAddress,
        subject: message.subject,
        received_at: message.receivedAt.toISOString(),
        read: message.readAt !== null,
      })),
    },
  };
}

/** What the Space's bots did on its growth channels: social posts and bot mail. */
export async function spaceGrowth(prisma: PrismaClient, spaceId: string, now = new Date()) {
  await requireSpace(prisma, spaceId);
  const [posts, mail] = await Promise.all([
    postStatus(prisma, spaceId, now),
    mailStatus(prisma, spaceId, now),
  ]);
  return { space_id: spaceId, posts, mail };
}
