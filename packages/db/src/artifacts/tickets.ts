// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { loadSpaceContentKeys } from "../encryption/content-encryption.js";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import type { CollectionActor } from "./collections.js";
import { ensureSystemCollection, readRecordValues } from "./collections.js";
import { hubTicketKey } from "./hub-ticket-key.js";
import {
  MIGRATED_BOARD_COLLECTION_KIND,
  MIGRATED_BOARD_FIELDS,
  MIGRATED_BOARD_VIEWS,
} from "./migrate-boards-to-collections.js";

/** A ticket of the Space's board: a record of the collection its Kanban board moved into. */
export type Ticket = {
  recordId: string;
  collectionId: string;
  ref: string;
  title: string;
  status: string;
  assignee: string | null;
  updatedAt: Date;
};

const text = (value: unknown) => (typeof value === "string" ? value : "");

function toTicket(record: {
  id: string;
  collectionId: string;
  values: unknown;
  updatedAt: Date;
}): Ticket {
  const values = readRecordValues(record.id, record.values);
  return {
    recordId: record.id,
    collectionId: record.collectionId,
    ref: text(values.ticket_id),
    title: text(values.title),
    status: text(values.status),
    assignee: text(values.assignee) || null,
    updatedAt: record.updatedAt,
  };
}

/** The Space's board, made when it has none. */
export function ensureTicketBoard(prisma: PrismaClient, actor: CollectionActor) {
  return ensureSystemCollection(prisma, actor, {
    kind: MIGRATED_BOARD_COLLECTION_KIND,
    name: "Board",
    icon: "square-kanban",
    memberUserId: null,
    fields: MIGRATED_BOARD_FIELDS,
    views: MIGRATED_BOARD_VIEWS,
  });
}

/** The ticket the project hub knows by `externalId`, or null. */
export async function findHubTicket(
  prisma: Pick<PrismaClient, "collectionRecord">,
  spaceId: string,
  externalId: string,
): Promise<Ticket | null> {
  const record = await prisma.collectionRecord.findFirst({
    where: { spaceId, keys: { some: hubTicketKey(externalId) } },
  });
  return record && toTicket(record);
}

/** Puts a ticket of the project hub's on the board once; a repeat answers the first one. */
export async function createHubTicket(
  prisma: PrismaClient,
  actor: CollectionActor,
  input: {
    externalId: string;
    refPrefix: string;
    title: string;
    description?: string | undefined;
    assignee: string;
  },
): Promise<{ ticket: Ticket; created: boolean }> {
  const { id: collectionId } = await ensureTicketBoard(prisma, actor);
  const { spaceId } = actor;
  await loadSpaceContentKeys(prisma, spaceId);
  return prisma.$transaction(async (tx) => {
    // One at a time, so two tickets never get the same number.
    await tx.$queryRaw`SELECT "id" FROM "collections" WHERE "id" = ${collectionId} FOR UPDATE`;
    const found = await findHubTicket(tx, spaceId, input.externalId);
    if (found) return { ticket: found, created: false };
    // Read rather than counted: values may be encrypted, and an imported board can have gaps.
    const taken = await tx.collectionRecord.findMany({
      where: { spaceId, collectionId },
      select: { id: true, values: true },
    });
    const last = taken.reduce((highest, row) => {
      const ref = text(readRecordValues(row.id, row.values).ticket_id);
      return Math.max(highest, Number(/-(\d{1,9})$/.exec(ref)?.[1] ?? 0));
    }, 0);
    const values: Prisma.InputJsonObject = {
      ticket_id: `${input.refPrefix}-${last + 1}`,
      title: input.title,
      status: "todo",
      assignee: input.assignee,
      ...(input.description ? { description: input.description } : {}),
    };
    const record = await tx.collectionRecord.create({
      data: { spaceId, collectionId, values, createdByUserId: actor.userId },
    });
    await tx.collectionRecordKey.create({
      data: { spaceId, collectionId, recordId: record.id, ...hubTicketKey(input.externalId) },
    });
    return { ticket: toTicket(record), created: true };
  });
}

/** A ticket with the id the project hub knows it by, or null when the hub did not create it. */
export async function readHubTicket(
  prisma: PrismaClient,
  spaceId: string,
  recordId: string,
): Promise<(Ticket & { externalId: string }) | null> {
  const record = await prisma.collectionRecord.findFirst({
    where: { id: recordId, spaceId },
    include: { keys: { where: { kind: "source", value: { startsWith: hubTicketKey("").value } } } },
  });
  const key = record?.keys[0];
  if (!record || !key) return null;
  return { ...toTicket(record), externalId: key.value.slice(hubTicketKey("").value.length) };
}
