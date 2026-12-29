// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { createRouterClient } from "@orpc/server";
import type { JobPublisher, MemoryStore } from "@rakazo/adapter-kit";
import type { CollectionRecordNotifier } from "@rakazo/adapters";
import { createBoardAssigneeWaker } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import type { Pool, PrismaClient, ThreadEvents } from "@rakazo/db";
import { migrateBoardsExclusively } from "@rakazo/db";
import type { Hono } from "hono";
import type { AppEnv } from "../env.js";
import type { createRouter } from "../router.js";
import type { RouterContext } from "../routes/context.js";
import { forwardTicketChanges } from "./project-hub.js";
import { hubPrefix, mountServiceApi } from "./service-api.js";
import type { RoutineActions } from "./service-routines.js";

type AppRouter = ReturnType<typeof createRouter>;

/** The app's routine procedures, called in process as the given member. */
export function routineActions(router: AppRouter): RoutineActions {
  const as = (actor: Actor) => createRouterClient(router, { context: { actor } }).routines;
  return {
    update: (actor, input) => as(actor).update(input),
    runNow: (actor, routineId) => as(actor).testRun({ routineId }),
  };
}

/**
 * Who follows the board where a project hub drives the Spaces: a bot starts on a record it is
 * given, and the hub hears how its tickets move. Without the service API nothing follows it.
 */
export function hubRecordChanges(
  prisma: PrismaClient,
  jobs: JobPublisher,
  env: Pick<AppEnv, "serviceApi" | "projectHub" | "serviceHubs">,
): CollectionRecordNotifier | undefined {
  if (!env.serviceApi) return undefined;
  const wake = createBoardAssigneeWaker({ prisma, jobs });
  const hubs = (env.serviceHubs ?? []).flatMap((h) =>
    h.url && h.hubSecret
      ? [{ prefix: hubPrefix(h.id), hub: { url: h.url, secret: h.hubSecret } }]
      : [],
  );
  if (!env.projectHub && !hubs.length) return wake;
  return forwardTicketChanges(wake, {
    prisma,
    ...(env.projectHub ? { hub: env.projectHub } : {}),
    ...(hubs.length ? { hubs } : {}),
  });
}

/** Mounts the service API when `SERVICE_API_SECRET` is set; without it the routes do not exist. */
export async function mountService(
  app: Hono,
  env: Pick<AppEnv, "serviceApi" | "authUrl" | "projectHub" | "serviceHubs">,
  routing: { context: RouterContext; router: AppRouter },
  deps: {
    prisma: PrismaClient;
    /** Absent when the caller supplied its own database client. */
    pool?: Pool;
    onRecordChange?: CollectionRecordNotifier;
    events: ThreadEvents;
    memory: MemoryStore;
    topUps: boolean;
  },
): Promise<void> {
  if (!env.serviceApi) return;
  // The hub asks for its tickets as soon as this answers, so boards of an earlier release come first.
  if (deps.pool) await migrateBoardsExclusively(deps.pool, deps.prisma);
  const routerContext = routing.context;
  const hubs = (env.serviceHubs ?? []).map((h) => ({
    id: h.id,
    secret: h.secret,
    ...(h.toolsUrl && h.hubSecret
      ? { projectTools: { url: h.toolsUrl, secret: h.hubSecret } }
      : {}),
  }));
  const anyTools = Boolean(env.projectHub?.toolsUrl) || hubs.some((h) => h.projectTools);
  mountServiceApi(app, {
    prisma: deps.prisma,
    secret: env.serviceApi.secret,
    authUrl: env.authUrl,
    createBot: routerContext.repos.createBot,
    onRecordChange: deps.onRecordChange,
    events: deps.events,
    memory: deps.memory,
    topUps: deps.topUps,
    routines: routineActions(routing.router),
    ...(hubs.length ? { hubs } : {}),
    ...(anyTools
      ? {
          projectTools: {
            // The default hub's tools; another hub's come with it above. Empty when only other hubs have tools.
            url: env.projectHub?.toolsUrl ?? "",
            secret: env.projectHub?.toolsUrl ? env.projectHub.secret : "",
            prepare: routerContext.prepareMcpServer,
            insert: routerContext.insertMcpServer,
            announce: async (serverId, actor) => {
              const row = await deps.prisma.mcpServer.findUnique({ where: { id: serverId } });
              if (row) await routerContext.announceMcpServer(row, actor);
            },
          },
        }
      : {}),
  });
}
