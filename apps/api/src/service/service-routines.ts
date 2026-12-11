// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { ORPCError } from "@orpc/server";
import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import * as z from "zod";
import { spaceRoutine } from "./service-dashboard.js";
import { ServiceError } from "./service-error.js";

/**
 * The app's own routine actions, done as the Space's owner, so a change from the hub is
 * scheduled, announced and checked exactly as one made in the app.
 */
export type RoutineActions = {
  update: (
    actor: Actor,
    input: { routineId: string; active?: boolean; crons?: string[] },
  ) => Promise<unknown>;
  runNow: (actor: Actor, routineId: string) => Promise<{ runId: string }>;
};

/** How often the CEO can check in, in hours. Each divides a day evenly. */
const CHECK_IN_HOURS = [1, 2, 3, 4, 6, 8, 12, 24] as const;

/** A check-in every `hours` hours, on the hour, in the routine's own timezone. */
function checkInCron(hours: (typeof CHECK_IN_HOURS)[number]): string {
  return hours === 24 ? "0 0 * * *" : `0 */${hours} * * *`;
}

const line = (max: number) => z.string().trim().min(1).max(max);

export const RoutineChangeInput = z
  .object({
    space_id: line(64),
    routine_id: line(64),
    active: z.boolean().optional(),
    check_in_hours: z.literal([...CHECK_IN_HOURS]).optional(),
  })
  .refine((input) => input.active !== undefined || input.check_in_hours !== undefined, {
    message: "Send active, check_in_hours or both.",
  });

export const RoutineWakeInput = z.object({ space_id: line(64), routine_id: line(64) });

/** What the app's refusal of a routine change means to the hub. */
function refusal(error: unknown): ServiceError | undefined {
  const kind =
    error instanceof ClientError
      ? error.kind
      : error instanceof ORPCError
        ? String(error.code)
        : undefined;
  if (kind === "NOT_FOUND" || kind === "FORBIDDEN") {
    return new ServiceError(404, "routine_not_found");
  }
  if (kind === "BAD_REQUEST" || kind === "CONFLICT") {
    return new ServiceError(409, "routine_change_refused");
  }
  return undefined;
}

async function act<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw refusal(error) ?? error;
  }
}

/** Turns a routine on or off, or sets how often the CEO's check-in runs. */
export async function changeRoutine(
  prisma: PrismaClient,
  actions: RoutineActions,
  actor: Actor,
  input: z.infer<typeof RoutineChangeInput>,
) {
  const routine = await spaceRoutine(prisma, input.space_id, input.routine_id);
  // Only the CEO's routines are check-ins; any other schedule stays the owner's to set in the app.
  if (input.check_in_hours !== undefined && routine.category !== "ceo") {
    throw new ServiceError(400, "not_a_ceo_routine");
  }
  await act(() =>
    actions.update(actor, {
      routineId: routine.id,
      ...(input.active === undefined ? {} : { active: input.active }),
      ...(input.check_in_hours === undefined ? {} : { crons: [checkInCron(input.check_in_hours)] }),
    }),
  );
  return spaceRoutine(prisma, input.space_id, routine.id);
}

/** Runs a routine now, as its run-now does in the app; its schedule is unchanged. */
export async function wakeRoutine(
  prisma: PrismaClient,
  actions: RoutineActions,
  actor: Actor,
  input: z.infer<typeof RoutineWakeInput>,
) {
  const routine = await spaceRoutine(prisma, input.space_id, input.routine_id);
  const run = await act(() => actions.runNow(actor, routine.id));
  return { routine_id: routine.id, run_id: run.runId };
}
