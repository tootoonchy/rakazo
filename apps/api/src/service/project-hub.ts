// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { createHmac } from "node:crypto";
import type { TicketChange, TicketChangeNotifier } from "@rakazo/adapters";
import { retry } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { readHubTicket, runAsSystem } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";

/** The system that owns the projects this server's Spaces were provisioned for. */
type ProjectHub = { url: string; secret: string; fetch?: typeof fetch };

const TIMEOUT_MS = 10_000;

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

const STATUSES = new Set(["todo", "doing", "review", "blocked", "done", "closed"]);

/**
 * What the hub is told about a ticket it created: where it stands, and the note this change added.
 * People and bots edit a ticket as they like, so its text is cut to what the hub takes and a
 * status the hub does not know is not sent.
 */
async function ticketEvent(prisma: PrismaClient, change: TicketChange) {
  const ticket = await readHubTicket(prisma, change.spaceId, change.recordId);
  if (!ticket || !STATUSES.has(ticket.status)) return null;
  const updatedAt = ticket.updatedAt.toISOString();
  const { comment } = change;
  return {
    type: "ticket.updated" as const,
    space_id: change.spaceId,
    external_id: ticket.externalId,
    ref: ticket.ref.slice(0, 40),
    title: ticket.title.slice(0, 400),
    status: ticket.status,
    assignee: ticket.assignee?.slice(0, 120) ?? null,
    updated_at: updatedAt,
    completed_at: ticket.status === "done" || ticket.status === "closed" ? updatedAt : null,
    comments: comment
      ? [
          {
            id: comment.id,
            author: comment.author.slice(0, 120),
            by_bot: comment.byBot,
            body: comment.body.slice(0, 4000),
            at: updatedAt,
          },
        ]
      : [],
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
export function forwardTicketChanges(deps: {
  prisma: PrismaClient;
  hub?: ProjectHub;
  hubs?: { prefix: string; hub: ProjectHub }[];
}): TicketChangeNotifier {
  return async (change) => {
    void bestEffort(
      "project hub ticket event",
      (async () => {
        const found = await runAsSystem("project hub ticket event", async () => {
          const hub = await hubForSpace(deps, change.spaceId);
          return hub ? { hub, event: await ticketEvent(deps.prisma, change) } : null;
        });
        if (found?.event) {
          const { hub, event } = found;
          await retry(() => post(hub, event), { attempts: 4, retryable: () => true });
        }
      })(),
    );
  };
}
