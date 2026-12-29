// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import type { CollectionRecordNotifier } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { CollectionRecordValuesSchema } from "@rakazo/contracts";
import type { Prisma, PrismaClient, ThreadEvents } from "@rakazo/db";
import {
  boardRefKey,
  boardTicketKey,
  ensureSystemCollection,
  hubTicketKey,
  MIGRATED_BOARD_COLLECTION_KIND,
  MIGRATED_BOARD_FIELDS,
  MIGRATED_BOARD_VIEWS,
  readJsonColumn,
} from "@rakazo/db";

/**
 * The board of a provisioned Space: the shared Collection that boards of earlier releases were
 * copied into, so a Space keeps one board across that move. A ticket the project hub made is a
 * record there with a key naming the hub's id for it.
 */

/** Ticket references read as the brand's own. */
const REF_PREFIX = "AGT";
const HUB_KEY = hubTicketKey("");
const TICKET_KEY = boardTicketKey("");
const STATUSES = new Set(
  MIGRATED_BOARD_FIELDS.find((field) => field.id === "status")?.options?.map(({ id }) => id),
);
const text = (value: unknown) => (typeof value === "string" ? value : "");

export type HubTicket = {
  /** The id the ticket has had since it was made, also when an earlier release made it. */
  id: string;
  externalId: string;
  ref: string;
  title: string;
  status: string;
  assignee: string | null;
  comments: string;
  updatedAt: string;
};

export function ensureHubBoard(prisma: PrismaClient, actor: Actor) {
  return ensureSystemCollection(prisma, actor, {
    kind: MIGRATED_BOARD_COLLECTION_KIND,
    name: "Board",
    icon: "square-kanban",
    memberUserId: null,
    fields: MIGRATED_BOARD_FIELDS,
    views: MIGRATED_BOARD_VIEWS,
  });
}

type RecordRow = {
  id: string;
  values: unknown;
  updatedAt: Date;
  keys: { kind: string; value: string }[];
};

function toHubTicket(row: RecordRow): HubTicket | null {
  const source = (prefix: string) =>
    row.keys
      .find((key) => key.kind === "source" && key.value.startsWith(prefix))
      ?.value.slice(prefix.length);
  const externalId = source(HUB_KEY);
  if (!externalId) return null;
  const values = readJsonColumn(
    CollectionRecordValuesSchema,
    row.values,
    { table: "collection_records", column: "values", id: row.id },
    { fallback: {} },
  );
  return {
    id: source(TICKET_KEY) ?? row.id,
    externalId,
    ref: source(boardRefKey("")) ?? text(values.ticket_id),
    title: text(values.title),
    status: STATUSES.has(text(values.status)) ? text(values.status) : "todo",
    assignee: text(values.assignee).trim() || null,
    comments: text(values.comments),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const withKeys = { keys: { select: { kind: true, value: true } } } as const;

export async function findHubTicket(prisma: PrismaClient, spaceId: string, externalId: string) {
  const row = await prisma.collectionRecord.findFirst({
    where: { spaceId, keys: { some: { kind: "source", value: hubTicketKey(externalId) } } },
    include: withKeys,
  });
  return row && toHubTicket(row);
}

/** The ticket a changed record is, or null when the project hub did not make it. */
export async function hubTicketOfRecord(prisma: PrismaClient, spaceId: string, recordId: string) {
  const row = await prisma.collectionRecord.findFirst({
    where: { id: recordId, spaceId },
    include: withKeys,
  });
  return row && toHubTicket(row);
}

async function nextRef(tx: Prisma.TransactionClient, collectionId: string): Promise<string> {
  const [row] = await tx.$queryRaw<{ last: number }[]>`
    SELECT COALESCE(MAX(substring(value FROM '[0-9]+$')::int), 0)::int AS last
    FROM collection_record_keys
    WHERE "collectionId" = ${collectionId} AND kind = 'source'
      AND starts_with(value, ${boardRefKey(`${REF_PREFIX}-`)}) AND value ~ '-[0-9]{1,9}$'`;
  return `${REF_PREFIX}-${row!.last + 1}`;
}

/** Puts a ticket on the board once per hub id, and tells whoever follows the board. */
export async function createHubTicket(
  deps: {
    prisma: PrismaClient;
    events?: ThreadEvents;
    onRecordChange?: CollectionRecordNotifier;
  },
  actor: Actor,
  input: { externalId: string; title: string; description?: string; assignee: string },
): Promise<{ ticket: HubTicket; created: boolean }> {
  const { prisma } = deps;
  const { spaceId } = actor;
  const board = await ensureHubBoard(prisma, actor);
  const made = await prisma.$transaction(async (tx) => {
    // The board's row orders tickets made at once, so each gets its own number and a repeat waits.
    await tx.$queryRaw`SELECT id FROM collections WHERE id = ${board.id} FOR UPDATE`;
    const seen = await tx.collectionRecordKey.findFirst({
      where: { collectionId: board.id, kind: "source", value: hubTicketKey(input.externalId) },
      select: { id: true },
    });
    if (seen) return null;
    const ref = await nextRef(tx, board.id);
    // A board whose owner removed a column still takes tickets, without that column's value.
    const columns = new Set(board.fields.map((field) => field.id));
    const values = Object.fromEntries(
      Object.entries({
        ticket_id: ref,
        title: input.title,
        status: "todo",
        assignee: input.assignee,
        ...(input.description ? { description: input.description } : {}),
      }).filter(([id]) => columns.has(id)),
    );
    const record = await tx.collectionRecord.create({
      data: { spaceId, collectionId: board.id, values, createdByUserId: actor.userId },
      select: { id: true },
    });
    await tx.collectionRecordKey.createMany({
      data: [hubTicketKey(input.externalId), boardRefKey(ref)].map((value) => ({
        spaceId,
        collectionId: board.id,
        recordId: record.id,
        kind: "source",
        value,
      })),
    });
    return { id: record.id, values };
  });
  const ticket = await findHubTicket(prisma, spaceId, input.externalId);
  if (!ticket) throw new Error("The ticket was removed while it was being made");
  if (!made) return { ticket, created: false };
  await deps.events?.publishSpaceChange?.(spaceId, "collections");
  await deps.onRecordChange?.({
    spaceId,
    change: {
      collectionId: board.id,
      record: { ...made, archivedAt: null },
      previousValues: null,
    },
  });
  return { ticket, created: true };
}
