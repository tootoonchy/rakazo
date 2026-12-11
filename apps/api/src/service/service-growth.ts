// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { POST_ACTIONS } from "@rakazo/adapters";
import type { PrismaClient } from "@rakazo/db";
import { requireSpace } from "./service-dashboard.js";
import { starterSpawnKey } from "./service-starters.js";

const DAY_MS = 86_400_000;
const RECENT = 5;

const PAGE = 500;

type PostEffect = {
  id: string;
  kind: string;
  status: string;
  batchActions: unknown;
  result: unknown;
  updatedAt: Date;
};

/** A connector call that failed, even in part, finishes with `{ error }` as its result. */
const failed = (result: unknown) =>
  result === null || typeof result !== "object" || "error" in result;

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
      else if (
        effect.status === "completed" &&
        effect.updatedAt >= weekAgo &&
        !failed(effect.result)
      ) {
        counts.published_this_week += 1;
      }
    }
  }
  return [...networks.values()];
}

async function postStatus(prisma: PrismaClient, spaceId: string, now: Date) {
  const weekAgo = new Date(now.getTime() - 7 * DAY_MS);
  const actions = POST_ACTIONS.map((entry) => entry.action);
  const where = {
    spaceId,
    OR: actions.flatMap((action) => [
      { kind: { endsWith: action } },
      { batchActions: { array_contains: [action] } },
    ]),
    AND: [{ OR: [{ status: "pending" }, { status: "completed", updatedAt: { gte: weekAgo } }] }],
  };
  // Every matching effect counts, so read them a page at a time.
  const readEffects = async () => {
    const effects: PostEffect[] = [];
    for (;;) {
      const page = await prisma.externalEffect.findMany({
        where,
        orderBy: { id: "asc" },
        select: {
          id: true,
          kind: true,
          status: true,
          batchActions: true,
          result: true,
          updatedAt: true,
        },
        take: PAGE,
        ...(effects.length ? { cursor: { id: effects.at(-1)!.id }, skip: 1 } : {}),
      });
      effects.push(...page);
      if (page.length < PAGE) return effects;
    }
  };
  const [effects, next] = await Promise.all([
    readEffects(),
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
  const sentWhere = { spaceId, sent: true, receivedAt: { gte: since } };
  const [sentCount, firstSent, recentSent, unread, inbox] = await Promise.all([
    prisma.botEmailMessage.count({ where: sentWhere }),
    // When each thread's first outreach in the window went out.
    prisma.botEmailMessage.groupBy({
      by: ["threadId"],
      where: { ...sentWhere, threadId: { not: null } },
      _min: { receivedAt: true },
    }),
    prisma.botEmailMessage.findMany({
      where: sentWhere,
      orderBy: { receivedAt: "desc" },
      select: { subject: true, to: true, receivedAt: true, threadId: true },
      take: RECENT,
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
  const threads = new Map(firstSent.map((row) => [row.threadId!, row._min.receivedAt!]));
  // A reply is mail that came in on the thread after the bots' outreach, not mail they answered.
  const lastIn = threads.size
    ? await prisma.botEmailMessage.groupBy({
        by: ["threadId"],
        where: { spaceId, sent: false, threadId: { in: [...threads.keys()] } },
        _max: { receivedAt: true },
      })
    : [];
  const replied = new Set(
    lastIn.flatMap((row) => {
      const out = threads.get(row.threadId!);
      return out && row._max.receivedAt && row._max.receivedAt > out ? [row.threadId!] : [];
    }),
  );
  return {
    outreach: {
      sent: sentCount,
      threads: threads.size,
      replied: replied.size,
      recent: recentSent.map((message) => ({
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
