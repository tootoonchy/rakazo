// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import type { JobPublisher } from "@rakazo/adapter-kit";
import type { CollectionRecordChange, PrismaClient } from "@rakazo/db";
import { MIGRATED_BOARD_COLLECTION_KIND } from "@rakazo/db";
import { wakeRun } from "../runs/wakeups/wake-run.js";
import { boardRecordWakePrompt } from "../runs/wakeups/wakes.prompt.js";

/** A shared record that was created or changed, and the bot that did it, if one did. */
export type CollectionRecordNotice = {
  spaceId: string;
  botId?: string | null;
  change: Pick<CollectionRecordChange, "collectionId" | "previousValues"> & {
    record: Pick<CollectionRecordChange["record"], "id" | "values" | "archivedAt">;
  };
};
export type CollectionRecordNotifier = (notice: CollectionRecordNotice) => Promise<void>;

const FINISHED = new Set<unknown>(["done", "closed"]);
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/**
 * A board record names its assignee, and the project hub's bots work by assignment: the bot a
 * record is newly given to starts on it, without a chat message. Its own changes never wake it.
 */
export function createBoardAssigneeWaker(deps: {
  prisma: PrismaClient;
  jobs: JobPublisher;
}): CollectionRecordNotifier {
  return async ({ spaceId, botId, change }) => {
    const { values } = change.record;
    const assignee = text(values.assignee);
    if (!assignee || assignee === text(change.previousValues?.assignee)) return;
    if (change.record.archivedAt || FINISHED.has(values.status)) return;
    const board = await deps.prisma.collection.findFirst({
      where: { id: change.collectionId, spaceId, kind: MIGRATED_BOARD_COLLECTION_KIND },
      select: { id: true },
    });
    if (!board) return;
    const bot = await deps.prisma.bot.findFirst({
      where: {
        spaceId,
        name: { equals: assignee, mode: "insensitive" },
        archivedAt: null,
        thread: { isNot: null },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, userId: true, thread: { select: { id: true } } },
    });
    if (!bot?.thread || bot.id === botId) return;
    const run = await deps.prisma.run.create({
      data: {
        spaceId,
        botId: bot.id,
        threadId: bot.thread.id,
        userId: bot.userId,
        prompt: boardRecordWakePrompt({
          collectionId: change.collectionId,
          recordId: change.record.id,
          ref: text(values.ticket_id),
        }),
        status: "queued",
        trigger: "tickets",
      },
      select: { id: true },
    });
    await wakeRun(deps.jobs, run.id);
  };
}
