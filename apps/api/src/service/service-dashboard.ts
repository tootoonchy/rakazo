// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { WAITING_ON_USER_RUN_STATUSES, WORKING_RUN_STATUSES } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { ServiceError } from "./service-error.js";

/** How many of a Space's latest runs the activity read lists. */
const RECENT_RUNS = 20;

async function requireSpace(prisma: PrismaClient, spaceId: string) {
  const space = await prisma.space.findUnique({ where: { id: spaceId }, select: { id: true } });
  if (!space) throw new ServiceError(404, "space_not_found");
}

const iso = (date: Date | null) => date?.toISOString() ?? null;

/** The Space's routines, soonest first: what each runs on and when it runs next. */
export async function spaceRoutines(prisma: PrismaClient, spaceId: string) {
  await requireSpace(prisma, spaceId);
  const rows = await prisma.routine.findMany({
    where: { spaceId, bot: { archivedAt: null } },
    orderBy: [{ nextRunAt: { sort: "asc", nulls: "last" } }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      crons: true,
      timezone: true,
      active: true,
      nextRunAt: true,
      lastRunAt: true,
      bot: { select: { id: true, name: true } },
    },
  });
  return {
    space_id: spaceId,
    routines: rows.map((row) => ({
      id: row.id,
      name: row.name,
      bot: { id: row.bot.id, name: row.bot.name },
      active: row.active,
      schedule: row.crons,
      timezone: row.timezone,
      // Null while the routine is paused.
      next_run_at: iso(row.nextRunAt),
      last_run_at: iso(row.lastRunAt),
    })),
  };
}

const working: readonly string[] = WORKING_RUN_STATUSES;
const waiting: readonly string[] = WAITING_ON_USER_RUN_STATUSES;

/** Which bots are working now or waiting on the owner, and the Space's latest runs. */
export async function spaceActivity(prisma: PrismaClient, spaceId: string) {
  await requireSpace(prisma, spaceId);
  const select = {
    id: true,
    status: true,
    trigger: true,
    createdAt: true,
    startedAt: true,
    completedAt: true,
    bot: { select: { id: true, name: true } },
    routine: { select: { name: true } },
  } as const;
  const [open, recent] = await Promise.all([
    prisma.run.findMany({
      where: { spaceId, status: { in: [...working, ...waiting] } },
      orderBy: { createdAt: "asc" },
      select,
    }),
    prisma.run.findMany({
      where: { spaceId },
      orderBy: { createdAt: "desc" },
      take: RECENT_RUNS,
      select,
    }),
  ]);
  const view = (run: (typeof recent)[number]) => ({
    run_id: run.id,
    bot: { id: run.bot.id, name: run.bot.name },
    status: run.status,
    trigger: run.trigger,
    routine: run.routine?.name ?? null,
    created_at: run.createdAt.toISOString(),
    started_at: iso(run.startedAt),
    completed_at: iso(run.completedAt),
  });
  // One entry per bot, by its oldest open run: a bot waiting on the owner while it also works
  // counts as working.
  const bots = new Map<
    string,
    { bot: { id: string; name: string }; state: string; since: string }
  >();
  for (const run of open) {
    const state = working.includes(run.status) ? "working" : "waiting_on_owner";
    const seen = bots.get(run.bot.id);
    if (!seen) {
      bots.set(run.bot.id, {
        bot: { id: run.bot.id, name: run.bot.name },
        state,
        since: run.createdAt.toISOString(),
      });
    } else if (state === "working") seen.state = "working";
  }
  return { space_id: spaceId, now: [...bots.values()], recent: recent.map(view) };
}
