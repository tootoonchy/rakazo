// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { createHash, createHmac } from "node:crypto";
import type { CollectionRecordNotice, CollectionRecordNotifier } from "@rakazo/adapters";
import { retry } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { runAsSystem } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import { hubTicketOfRecord } from "./hub-board.js";

/** The system that owns the projects this server's Spaces were provisioned for. */
type ProjectHub = { url: string; secret: string; fetch?: typeof fetch };

const TIMEOUT_MS = 10_000;
const RECENT_COMMENTS = 5;

/** "t=<unix seconds>,v1=<hex HMAC-SHA256(secret, t + "." + body)>", the header the hub checks. */
export function signHubBody(secret: string, body: string, unixSeconds: number): string {
  const mac = createHmac("sha256", secret).update(`${unixSeconds}.${body}`).digest("hex");
  return `t=${unixSeconds},v1=${mac}`;
}

/**
 * What a project's Space presents to the hub's tools: "<project id>.<hex HMAC-SHA256(secret,
 * "tools:" + project id)>". Both sides can make it and neither stores it; one project's token
 * opens no other project.
 */
export function projectToolsToken(secret: string, projectId: string): string {
  return `${projectId}.${createHmac("sha256", secret).update(`tools:${projectId}`).digest("hex")}`;
}

async function post(hub: ProjectHub, payload: unknown): Promise<void> {
  const body = JSON.stringify(payload);
  const response = await (hub.fetch ?? fetch)(hub.url, {
    method: "POST",
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: {
      "content-type": "application/json",
      "x-agental-signature": signHubBody(hub.secret, body, Math.floor(Date.now() / 1000)),
    },
  });
  // The body is not read: a status is all a delivery needs, and it is all that is logged.
  if (!response.ok) throw new Error(`project hub answered ${response.status}`);
}

type HubComment = { id: string; author: string; by_bot: boolean; body: string; at: string };

/**
 * The notes in a board record's comments, which are one text: "[YYYY-MM-DD HH:MM] Author: note",
 * apart by blank lines. Words outside that form belong to the note before them, or stand alone as
 * a note without an author. The id is made from the note, so the same note always has the same one.
 */
export function boardComments(
  ticket: { id: string; comments: string; updatedAt: string },
  botNames: ReadonlySet<string>,
): HubComment[] {
  return ticket.comments
    .split(/\n\s*\n(?=\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}\] )/)
    .map((note) => note.trim())
    .filter(Boolean)
    .map((note) => {
      const [, day, time, author = "", body = note] =
        /^\[(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})\] ([^:\n]{1,120}): ([\s\S]*)$/.exec(note) ?? [];
      const at = new Date(`${day}T${time}:00.000Z`);
      return {
        id: createHash("sha256").update(`${ticket.id}\n${note}`).digest("hex").slice(0, 24),
        author,
        by_bot: botNames.has(author),
        body: body.slice(0, 4000),
        at: Number.isNaN(at.getTime()) ? ticket.updatedAt : at.toISOString(),
      };
    });
}

const COMPLETED = new Set(["done", "closed"]);

/** What the hub is told about a ticket it created: where it stands and the last few comments. */
async function ticketEvent(prisma: PrismaClient, { spaceId, change }: CollectionRecordNotice) {
  const ticket = await hubTicketOfRecord(prisma, spaceId, change.record.id);
  if (!ticket) return null;
  const bots = await prisma.bot.findMany({ where: { spaceId }, select: { name: true } });
  return {
    type: "ticket.updated" as const,
    space_id: spaceId,
    external_id: ticket.externalId,
    ref: ticket.ref,
    title: ticket.title,
    status: ticket.status,
    assignee: ticket.assignee,
    updated_at: ticket.updatedAt,
    // A record keeps no time of completion, so a finished ticket reports its last change.
    completed_at: COMPLETED.has(ticket.status) ? ticket.updatedAt : null,
    comments: boardComments(ticket, new Set(bots.map((bot) => bot.name))).slice(-RECENT_COMMENTS),
  };
}

/**
 * The hub that provisioned a Space: another hub's Spaces carry its slug prefix; the rest belong to
 * the default hub. A Space of a hub with no ticket address gets nothing sent.
 */
async function hubForSpace(
  deps: { prisma: PrismaClient; hub?: ProjectHub; hubs?: { prefix: string; hub: ProjectHub }[] },
  spaceId: string,
): Promise<ProjectHub | null> {
  if (!deps.hubs?.length) return deps.hub ?? null;
  const space = await deps.prisma.space.findUnique({
    where: { id: spaceId },
    select: { organization: { select: { slug: true } } },
  });
  const slug = space?.organization.slug ?? "";
  if (slug.startsWith("hub-")) return deps.hubs.find((h) => slug.startsWith(h.prefix))?.hub ?? null;
  return deps.hub ?? null;
}

/**
 * Tells the hub when a ticket it created changes. The ticket change itself never waits on the
 * hub or fails because of it: delivery is tried a few times after the change is done, and the
 * hub can always read a ticket's current state from the service API instead.
 */
export function forwardTicketChanges(
  notify: CollectionRecordNotifier,
  deps: { prisma: PrismaClient; hub?: ProjectHub; hubs?: { prefix: string; hub: ProjectHub }[] },
): CollectionRecordNotifier {
  return async (notice) => {
    await notify(notice);
    void bestEffort(
      "project hub ticket event",
      (async () => {
        const found = await runAsSystem("project hub ticket event", async () => {
          const hub = await hubForSpace(deps, notice.spaceId);
          return hub ? { hub, event: await ticketEvent(deps.prisma, notice) } : null;
        });
        if (found?.event) {
          const { hub, event } = found;
          await retry(() => post(hub, event), { attempts: 4, retryable: () => true });
        }
      })(),
    );
  };
}
