// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { WAITING_ON_USER_RUN_STATUSES, WORKING_RUN_STATUSES } from "@rakazo/core";
import type { Prisma, PrismaClient } from "@rakazo/db";
import { ServiceError } from "./service-error.js";
import { starterBotKey } from "./service-starters.js";

/** How many of a Space's latest runs the activity read lists. */
const RECENT_RUNS = 20;

export async function requireSpace(prisma: PrismaClient, spaceId: string) {
  const space = await prisma.space.findUnique({ where: { id: spaceId }, select: { id: true } });
  if (!space) throw new ServiceError(404, "space_not_found");
}

const iso = (date: Date | null) => date?.toISOString() ?? null;

const routineSelect = {
  id: true,
  name: true,
  crons: true,
  timezone: true,
  active: true,
  nextRunAt: true,
  lastRunAt: true,
  bot: { select: { id: true, name: true, spawnKey: true } },
} as const;

type RoutineRow = Prisma.RoutineGetPayload<{ select: typeof routineSelect }>;

/** A routine as the hub shows it. `category` is the starter bot it belongs to, null for others. */
function routineView(row: RoutineRow) {
  return {
    id: row.id,
    name: row.name,
    bot: { id: row.bot.id, name: row.bot.name },
    category: starterBotKey(row.bot.spawnKey),
    active: row.active,
    schedule: row.crons,
    timezone: row.timezone,
    // Null while the routine is paused.
    next_run_at: iso(row.nextRunAt),
    last_run_at: iso(row.lastRunAt),
  };
}

/** The Space's routines, soonest first: what each runs on and when it runs next. */
export async function spaceRoutines(prisma: PrismaClient, spaceId: string) {
  await requireSpace(prisma, spaceId);
  const rows = await prisma.routine.findMany({
    where: { spaceId, bot: { archivedAt: null } },
    orderBy: [{ nextRunAt: { sort: "asc", nulls: "last" } }, { name: "asc" }],
    select: routineSelect,
  });
  return { space_id: spaceId, routines: rows.map(routineView) };
}

/** One of the Space's routines, or a 404 when the Space has no such routine. */
export async function spaceRoutine(prisma: PrismaClient, spaceId: string, routineId: string) {
  await requireSpace(prisma, spaceId);
  const row = await prisma.routine.findFirst({
    where: { id: routineId, spaceId, bot: { archivedAt: null } },
    select: routineSelect,
  });
  if (!row) throw new ServiceError(404, "routine_not_found");
  return routineView(row);
}

const working: readonly string[] = WORKING_RUN_STATUSES;
const waiting: readonly string[] = WAITING_ON_USER_RUN_STATUSES;

/** Every bot in the Space and whether it is working, waiting on the owner or idle, and the
 * Space's latest runs. */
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
  const [allBots, open, recent] = await Promise.all([
    prisma.bot.findMany({
      where: { spaceId, archivedAt: null },
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true, spawnKey: true },
    }),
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
  // Each bot's state comes from its oldest open run: a bot waiting on the owner while it also
  // works counts as working.
  const states = new Map<string, { state: "working" | "waiting_on_owner"; since: string }>();
  for (const run of open) {
    const state = working.includes(run.status) ? "working" : "waiting_on_owner";
    const seen = states.get(run.bot.id);
    if (!seen) states.set(run.bot.id, { state, since: run.createdAt.toISOString() });
    else if (state === "working") seen.state = "working";
  }
  return {
    space_id: spaceId,
    bots: allBots.map((bot) => ({
      bot: { id: bot.id, name: bot.name },
      category: starterBotKey(bot.spawnKey),
      ...(states.get(bot.id) ?? { state: "idle" as const, since: null }),
    })),
    recent: recent.map(view),
  };
}
