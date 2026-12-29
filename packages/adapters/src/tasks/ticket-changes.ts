// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { createHash } from "node:crypto";
import type { JobPublisher } from "@rakazo/adapter-kit";
import type { CollectionRecordChange, PrismaClient } from "@rakazo/db";
import { MIGRATED_BOARD_COLLECTION_KIND, spacePaused } from "@rakazo/db";
import { wakeRun } from "../runs/wakeups/wake-run.js";
import { ticketWakePrompt } from "../runs/wakeups/wakes.prompt.js";
import { linkedChatThread } from "../threads/linked-chat-thread.js";

/** A ticket that changed, and the note the change added to it. */
export type TicketChange = {
  spaceId: string;
  recordId: string;
  comment?: { id: string; author: string; byBot: boolean; body: string };
};
export type TicketChangeNotifier = (change: TicketChange) => Promise<void>;

const CLOSED = new Set(["done", "closed"]);
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** What was added to a ticket's comments; all of them when the old ones were rewritten. */
function addedComment(before: string, after: string): string {
  if (after === before) return "";
  return (after.startsWith(before) ? after.slice(before.length) : after).trim();
}

/** Starts the bot a ticket was given to, in its owner's chat, without posting a message there. */
export async function wakeTicketAssignee(
  deps: { prisma: PrismaClient; jobs: JobPublisher },
  input: {
    spaceId: string;
    userId: string;
    botId: string;
    ticket: { ref: string; collectionId: string; recordId: string };
  },
): Promise<void> {
  const { spaceId, userId, botId } = input;
  if (await spacePaused(deps.prisma, spaceId)) return;
  const chat = await linkedChatThread(deps.prisma, { spaceId, userId, botId });
  if (!chat) return;
  const run = await deps.prisma.run.create({
    data: {
      spaceId,
      botId,
      threadId: chat.id,
      userId,
      prompt: ticketWakePrompt(input.ticket),
      trigger: "tickets",
      status: "queued",
    },
    select: { id: true },
  });
  await wakeRun(deps.jobs, run.id);
}

/**
 * What a change to the Space's board sets off: a ticket newly given to a bot of the person's
 * wakes it, unless it gave itself the ticket, and the project hub hears of the change.
 */
export async function ticketRecordsChanged(
  deps: { prisma: PrismaClient; jobs: JobPublisher; onTicketChange?: TicketChangeNotifier },
  sender: { spaceId: string; botId?: string | null; botName: string; userId: string },
  changes: readonly CollectionRecordChange[],
): Promise<void> {
  const { spaceId, userId } = sender;
  for (const change of changes) {
    if (change.collectionKind !== MIGRATED_BOARD_COLLECTION_KIND || change.memberUserId) continue;
    const { record, collectionId } = change;
    const before = change.previousValues ?? {};
    const assignee = text(record.values.assignee);
    if (
      assignee &&
      assignee.toLowerCase() !== text(before.assignee).toLowerCase() &&
      !CLOSED.has(text(record.values.status))
    ) {
      const bot = await deps.prisma.bot.findFirst({
        where: {
          spaceId,
          userId,
          archivedAt: null,
          name: { equals: assignee, mode: "insensitive" },
        },
        orderBy: { createdAt: "asc" },
        select: { id: true },
      });
      if (bot && bot.id !== sender.botId)
        await wakeTicketAssignee(deps, {
          spaceId,
          userId,
          botId: bot.id,
          ticket: {
            ref: text(record.values.ticket_id) || text(record.values.title),
            collectionId,
            recordId: record.id,
          },
        });
    }
    const comments = text(record.values.comments);
    const body = addedComment(text(before.comments), comments);
    await deps.onTicketChange?.({
      spaceId,
      recordId: record.id,
      ...(body
        ? {
            comment: {
              id: createHash("sha256")
                .update(JSON.stringify([record.id, comments]))
                .digest("hex")
                .slice(0, 32),
              author: sender.botName,
              byBot: Boolean(sender.botId),
              body,
            },
          }
        : {}),
    });
  }
}
