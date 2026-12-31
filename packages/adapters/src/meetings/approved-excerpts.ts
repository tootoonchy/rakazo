// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import type { Actor, ApprovedExcerpt } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { readMeetingTurns } from "./meeting-transcript.js";

/**
 * What leaves a Space for Humanic. A meeting is private to the member who sent the bot; only a
 * piece that member approves is stored here, and only these rows are readable through the service
 * API. Bots have no tool for this: approving is always a person's click.
 */
const FEED_PAGE = 100;

type Db = Pick<PrismaClient, "approvedExcerpt">;

export function listApprovedExcerpts(
  prisma: Db,
  actor: Actor,
  meetingId: string,
): Promise<ApprovedExcerpt[]> {
  return prisma.approvedExcerpt.findMany({
    where: { spaceId: actor.spaceId, userId: actor.userId, meetingSessionId: meetingId },
    select: { id: true, turn: true, speaker: true, text: true },
    orderBy: { turn: "asc" },
  });
}

export async function approveExcerpt(
  prisma: PrismaClient,
  actor: Actor,
  input: { meetingId: string; turn: number; text: string },
): Promise<void> {
  const owner = { spaceId: actor.spaceId, userId: actor.userId };
  await prisma.$transaction(async (tx) => {
    // Waits for a delete of the same transcript, which takes its approved pieces with it.
    await tx.$queryRaw`SELECT id FROM meeting_sessions WHERE id = ${input.meetingId} FOR UPDATE`;
    const meeting = await tx.meetingSession.findFirst({
      where: { id: input.meetingId, ...owner, status: "ready" },
      select: { id: true, transcript: true },
    });
    if (meeting?.transcript == null)
      throw new ClientError("NOT_FOUND", "The meeting transcript is unavailable.");
    const turn = readMeetingTurns(meeting.id, meeting.transcript)[input.turn];
    if (!turn?.text.includes(input.text))
      throw new ClientError("BAD_REQUEST", "Approve the exact words from the transcript.");
    // One voice per meeting: the others in it have not agreed to be quoted.
    const other = await tx.approvedExcerpt.findFirst({
      where: { meetingSessionId: meeting.id, turn: { not: input.turn } },
      select: { speaker: true },
    });
    if (other && other.speaker !== turn.speaker)
      throw new ClientError(
        "BAD_REQUEST",
        "You can only approve your own words. Withdraw the other speaker’s pieces first.",
      );
    // Approving a turn again replaces it, under a new id so whoever read the old one sees it go.
    await tx.approvedExcerpt.deleteMany({
      where: { meetingSessionId: meeting.id, turn: input.turn },
    });
    await tx.approvedExcerpt.create({
      data: {
        ...owner,
        meetingSessionId: meeting.id,
        turn: input.turn,
        startMs: turn.startMs,
        speaker: turn.speaker,
        text: input.text,
      },
    });
  });
}

export async function withdrawExcerpt(prisma: Db, actor: Actor, id: string): Promise<void> {
  await prisma.approvedExcerpt.deleteMany({
    where: { id, spaceId: actor.spaceId, userId: actor.userId },
  });
}

/**
 * One page of a Space's approved pieces, for Humanic. A piece missing from a full read was
 * withdrawn. It says nothing else about the meeting: not the link, the attendees or the rest of
 * the talk.
 */
export async function approvedExcerptFeed(prisma: Db, spaceId: string, after?: string) {
  const rows = await prisma.approvedExcerpt.findMany({
    where: { spaceId, ...(after ? { id: { gt: after } } : {}) },
    select: {
      id: true,
      speaker: true,
      text: true,
      startMs: true,
      createdAt: true,
      meetingSession: { select: { id: true, createdAt: true } },
    },
    orderBy: { id: "asc" },
    take: FEED_PAGE + 1,
  });
  const page = rows.slice(0, FEED_PAGE);
  return {
    materials: page.map((row) => ({
      id: row.id,
      speaker: row.speaker,
      text: row.text,
      meeting_id: row.meetingSession.id,
      recorded_on: row.meetingSession.createdAt.toISOString().slice(0, 10),
      at_ms: row.startMs,
      approved_at: row.createdAt.toISOString(),
    })),
    next_after: rows.length > FEED_PAGE ? page.at(-1)!.id : null,
  };
}
