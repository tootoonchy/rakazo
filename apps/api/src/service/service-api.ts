// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { randomBytes } from "node:crypto";
import type { MemoryStore, SecretRecord } from "@rakazo/adapter-kit";
import type { TicketChangeNotifier } from "@rakazo/adapters";
import { createTicket, premiumModelOutputUsd } from "@rakazo/adapters";
import type { ServiceSignInScreen } from "@rakazo/auth";
import {
  createServiceSignInToken,
  SERVICE_SIGN_IN_PATH,
  SERVICE_SIGN_IN_SCREENS,
} from "@rakazo/auth";
import type { Actor, Bot, McpServerConfigInput as McpServerConfig } from "@rakazo/contracts";
import { CreateRoutineInput, creditAlertLevel, McpServerConfigInput } from "@rakazo/contracts";
import { hasValidBearerToken } from "@rakazo/core/node/secrets-guard";
import type { Prisma, PrismaClient } from "@rakazo/db";
import {
  COMPUTER_USAGE_PROVIDER,
  createOrganizationWithDefaultSpace,
  creditsUsedSinceAdded,
  dailyCreditCapMicros,
  dailyCreditCapStatus,
  ensureBoard,
  runAsSystem,
  setDailyCreditCap,
  setPremiumModels,
  setProjectContext,
} from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import type { Context, Hono } from "hono";
import * as z from "zod";
import { routineRowData } from "../routines/routines.js";
import { projectToolsToken } from "./project-hub.js";
import { PROJECT_TOOLS_SLUG } from "./project-tools.js";
import { spaceActivity, spaceRoutines } from "./service-dashboard.js";
import { ServiceError } from "./service-error.js";
import { spaceGrowth } from "./service-growth.js";
import type { RoutineActions } from "./service-routines.js";
import {
  changeRoutine,
  RoutineChangeInput,
  RoutineWakeInput,
  wakeRoutine,
} from "./service-routines.js";
import type { ProjectType, StarterBotKey } from "./service-starters.js";
import {
  PROJECT_TYPES,
  STARTER_BOT_KEYS,
  STARTER_BOTS,
  STARTER_ROUTINES,
  starterSpawnKey,
} from "./service-starters.js";

/**
 * The service API: how the system that owns the projects (the "project hub") sets up and drives
 * the Spaces here. Server to server only, every call carrying `SERVICE_API_SECRET` as a bearer
 * token. One project is one organization with its default Space; everything is safe to repeat.
 *
 *   POST /api/v1/service/spaces         provision a project's Space, bots and routines
 *   POST /api/v1/service/project        say what the project is and where it stands, for its bots
 *   POST /api/v1/service/sign-in-links  a one-minute, one-time link that signs the owner in
 *   POST /api/v1/service/tickets        put a task on the board, assigned to a bot
 *   GET  /api/v1/service/tickets        where a ticket stands
 *   POST /api/v1/service/memory         write a note every bot in the Space can read
 *   GET  /api/v1/service/usage          real cost and credits charged per project, for a month
 *   GET  /api/v1/service/credits        the credits a project's Space has left, and its daily cap
 *   POST /api/v1/service/credits        set the Space's own daily cap and its premium models opt-in
 *   GET  /api/v1/service/routines       the Space's routines: schedule and next run
 *   POST /api/v1/service/routines       turn a routine on or off, or set the CEO's check-in hours
 *   POST /api/v1/service/routines/wake  run a routine now
 *   GET  /api/v1/service/activity       each bot working, waiting on the owner or idle; recent runs
 *   GET  /api/v1/service/growth         posts on X and the bots' mail: waiting, sent, replies
 */
export const SERVICE_API_PATH = "/api/v1/service";
const MAX_BODY_BYTES = 256 * 1024;
/** Board prefix for provisioned Spaces, so ticket references read as the brand's own. */
const TICKET_PREFIX = "AGT";

export type ServiceApiDeps = {
  prisma: PrismaClient;
  /** The default hub's secret (the first project hub, agental.com). Also signs sign-in links. */
  secret: string;
  /**
   * More hubs on the same deployment, each with its own secret. A hub only ever reaches the
   * Spaces it provisioned: their organization slugs carry the hub's prefix.
   */
  hubs?: { id: string; secret: string; projectTools?: { url: string; secret: string } }[];
  /** The auth server's public address, where a sign-in link is opened. */
  authUrl: string;
  createBot: (
    actor: Actor,
    input: {
      name: string;
      description: string;
      instructions: string;
      notifyOnFinish: boolean;
      spawnKey?: string;
    },
  ) => Promise<Bot>;
  onTicketChange?: TicketChangeNotifier;
  memory: MemoryStore;
  /**
   * Whether an owner can buy credits in the app: the two conditions a credit purchase checks
   * before it opens a checkout (a payments provider that sells credits, and a deployment model).
   */
  topUps?: boolean;
  /** The app's routine actions; without them the routines can be read but not changed. */
  routines?: RoutineActions;
  /**
   * The hub's tools for bots (tasks, decisions, briefs, founder questions), when it offers them. Each
   * provisioned Space is connected to them with a token for its own project.
   */
  projectTools?: {
    url: string;
    secret: string;
    prepare: (actor: Actor, input: McpServerConfig) => Promise<StoredCredential>;
    insert: (
      tx: Prisma.TransactionClient,
      actor: Actor,
      input: McpServerConfig,
      stored: StoredCredential,
    ) => Promise<{ id: string }>;
    /** Checks the new connection in the background so its state shows in settings. */
    announce: (serverId: string, actor: Actor) => Promise<void>;
  };
};
type StoredCredential = SecretRecord | null;

/** The connection's fixed name in a Space, so provisioning twice makes one. */

const externalId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const line = (max: number) => z.string().trim().min(1).max(max);
const botKey = z.enum(STARTER_BOT_KEYS);

const ProvisionInput = z.object({
  external_project_id: externalId,
  project_type: z.enum(PROJECT_TYPES),
  email: z.string().trim().toLowerCase().email().max(254),
  name: line(120).optional(),
  project_name: line(120),
  project_phase: line(40).optional(),
  plan: line(40).optional(),
});
const ProjectInput = z.object({
  space_id: line(64),
  project_type: z.enum(PROJECT_TYPES),
  project_name: line(120),
  /** Left out keeps the stored phase; null removes it. */
  project_phase: line(40).nullable().optional(),
});
const SignInLinkInput = z.object({
  space_id: line(64),
  email: z.string().trim().toLowerCase(),
  /** A settings screen to show on arrival, such as the one where credits are bought. */
  open: z.enum(SERVICE_SIGN_IN_SCREENS).optional(),
});
const TicketInput = z.object({
  space_id: line(64),
  external_id: externalId,
  title: line(200),
  description: z.string().max(20_000).optional(),
  assignee: botKey.default("operator"),
});
const DailyCapInput = z
  .object({
    space_id: line(64),
    // Whole cents, up to $10,000 a day. Null follows the deployment's default.
    daily_cap_cents: z.number().int().min(1).max(1_000_000).nullable().optional(),
    // Whether the Space's credits may pay for premium models.
    premium_models: z.boolean().optional(),
  })
  // A setting left out is not changed, so a call must name at least one.
  .refine((input) => input.daily_cap_cents !== undefined || input.premium_models !== undefined, {
    path: ["daily_cap_cents"],
  });
const MemoryInput = z.object({
  space_id: line(64),
  path: z.string().regex(/^[a-z0-9][a-z0-9/_-]{0,118}\.md$/),
  content: z.string().min(1).max(60_000),
});

/** The hub a call came from: its slug prefix and its tools for bots. */
type Hub = { prefix: string; projectTools?: { url: string; secret: string } };
/** The default hub's Spaces are "project-<id>"; another hub's are "hub-<hub>-project-<id>". */
export const hubPrefix = (hubId?: string) => (hubId ? `hub-${hubId}-project-` : "project-");
const projectSlug = (hub: Hub, id: string) => `${hub.prefix}${id.toLowerCase()}`;

/**
 * Refuses a Space that another hub provisioned, as if it did not exist. Another hub reaches only
 * its own "hub-<hub>-project-" Spaces; the default hub keeps the reach it always had, minus those.
 */
async function assertHubSpace(prisma: PrismaClient, hub: Hub, spaceId: string) {
  const org = await prisma.organization.findUnique({
    where: { id: spaceId },
    select: { slug: true },
  });
  const slug = org?.slug ?? "";
  const owned = hub.prefix === hubPrefix() ? !slug.startsWith("hub-") : slug.startsWith(hub.prefix);
  if (!org || !owned) throw new ServiceError(404, "space_not_found");
}
const newId = () => randomBytes(16).toString("hex");

/** The Space's owner, as the actor work in the Space is done for. */
async function spaceOwner(prisma: PrismaClient, spaceId: string): Promise<Actor> {
  const member = await prisma.member.findFirst({
    where: { organizationId: spaceId, role: "owner" },
    orderBy: { createdAt: "asc" },
    include: { user: { select: { id: true, email: true } } },
  });
  if (!member) throw new ServiceError(404, "space_not_found");
  return {
    userId: member.user.id,
    spaceId,
    email: member.user.email,
    isDeploymentOwner: false,
  };
}

async function starterBots(prisma: PrismaClient, spaceId: string) {
  const rows = await prisma.bot.findMany({
    where: { spaceId, spawnKey: { in: STARTER_BOTS.map((bot) => starterSpawnKey(bot.key)) } },
    select: { id: true, spawnKey: true },
  });
  return Object.fromEntries(
    STARTER_BOTS.map((bot) => [
      bot.key,
      rows.find((row) => row.spawnKey === starterSpawnKey(bot.key))?.id ?? null,
    ]),
  ) as Record<StarterBotKey, string | null>;
}

function signInUrl(
  deps: ServiceApiDeps,
  userId: string,
  spaceId: string,
  open?: ServiceSignInScreen,
): string {
  const token = createServiceSignInToken(deps.secret, userId, spaceId, undefined, open);
  return `${deps.authUrl}/api/auth${SERVICE_SIGN_IN_PATH}?token=${encodeURIComponent(token)}`;
}

async function provision(deps: ServiceApiDeps, input: z.infer<typeof ProvisionInput>, hub: Hub) {
  const { prisma } = deps;
  const user =
    (await prisma.user.findFirst({ where: { email: input.email }, select: { id: true } })) ??
    (await prisma.user.create({
      // The hub has already verified this address: the person is signed in there.
      data: {
        id: newId(),
        email: input.email,
        name: input.name ?? input.email,
        emailVerified: true,
      },
      select: { id: true },
    }));
  const slug = projectSlug(hub, input.external_project_id);
  const existing = await prisma.organization.findUnique({ where: { slug }, select: { id: true } });
  const spaceId = await createOrganizationWithDefaultSpace(prisma, {
    userId: user.id,
    orgId: newId(),
    name: input.project_name,
    slug,
  });
  const actor: Actor = { userId: user.id, spaceId, email: input.email, isDeploymentOwner: false };

  // Ask before anything that changes something: the owner approves each such step.
  await prisma.actionAutoReviewPreference.upsert({
    where: { spaceId_userId: { spaceId, userId: user.id } },
    create: { spaceId, userId: user.id, enabled: false, skipApprovals: false },
    update: {},
  });

  const board = await ensureBoard(prisma, spaceId);
  if (
    board.ticketPrefix !== TICKET_PREFIX &&
    !(await prisma.ticket.count({ where: { spaceId } }))
  ) {
    await prisma.board.update({ where: { id: board.id }, data: { ticketPrefix: TICKET_PREFIX } });
  }

  const bots: Record<string, string> = {};
  for (const starter of STARTER_BOTS) {
    // Idempotent on the spawn key. No intro run is started: nothing runs until the owner asks.
    const bot = await deps.createBot(actor, {
      name: starter.name,
      description: "",
      instructions: starter.about,
      notifyOnFinish: true,
      spawnKey: starterSpawnKey(starter.key),
    });
    bots[starter.key] = bot.id;
  }

  await describeProject(prisma, { ...input, space_id: spaceId });
  await seedRoutines(prisma, actor, input.project_type, bots);
  await connectProjectTools(deps, hub, actor, input.external_project_id, Object.values(bots));
  return {
    space_id: spaceId,
    user_id: user.id,
    created: !existing,
    bots,
    sign_in_url: signInUrl(deps, user.id, spaceId),
  };
}

/** Records what the project is, which every bot of its Spaces is told on each turn. */
async function describeProject(
  prisma: PrismaClient,
  input: {
    space_id: string;
    project_type: ProjectType;
    project_name: string;
    project_phase?: string | null | undefined;
  },
) {
  const space = await prisma.space.findUnique({
    where: { id: input.space_id },
    select: { organizationId: true },
  });
  if (!space) throw new ServiceError(404, "space_not_found");
  const project = await setProjectContext(prisma, space.organizationId, {
    type: input.project_type,
    name: input.project_name,
    phase: input.project_phase,
  });
  return { space_id: input.space_id, project: { ...project, phase: project.phase ?? null } };
}

/**
 * Connects the Space to the hub's tools and lets every starter bot use them. The owner's approval
 * setting still decides whether a bot may call one without asking.
 */
async function connectProjectTools(
  deps: ServiceApiDeps,
  hub: Hub,
  actor: Actor,
  projectId: string,
  botIds: string[],
) {
  const hubTools = hub.projectTools;
  if (!hubTools || !deps.projectTools) return;
  const tools = { ...deps.projectTools, ...hubTools };
  const { prisma } = deps;
  const where = { spaceId: actor.spaceId, userId: actor.userId, slug: PROJECT_TOOLS_SLUG };
  let server = await prisma.mcpServer.findFirst({ where, select: { id: true } });
  if (!server) {
    const config = McpServerConfigInput.parse({
      slug: PROJECT_TOOLS_SLUG,
      name: "Project",
      description: "Suggest tasks, record decisions and briefs, and ask the owner to decide.",
      transport: "streamable_http",
      endpoint: tools.url,
      headers: { authorization: `Bearer ${projectToolsToken(tools.secret, projectId)}` },
    });
    const stored = await tools.prepare(actor, config);
    server = await prisma.$transaction((tx) => tools.insert(tx, actor, config, stored));
    const created = server.id;
    void bestEffort("project tools check", tools.announce(created, actor));
  }
  for (const botId of botIds) {
    await prisma.botMcpServer.upsert({
      where: { botId_serverId_userId: { botId, serverId: server.id, userId: actor.userId } },
      create: { spaceId: actor.spaceId, userId: actor.userId, botId, serverId: server.id },
      update: {},
    });
  }
}

/** Each starter routine once per bot, paused: a schedule only starts when the owner turns it on. */
async function seedRoutines(
  prisma: PrismaClient,
  actor: Actor,
  type: ProjectType,
  bots: Record<string, string>,
) {
  for (const routine of STARTER_ROUTINES[type]) {
    const botId = bots[routine.bot];
    if (!botId) continue;
    const seen = await prisma.routine.findFirst({
      where: { spaceId: actor.spaceId, botId, name: routine.name },
      select: { id: true },
    });
    if (seen) continue;
    const input = CreateRoutineInput.parse({
      botId,
      name: routine.name,
      prompt: routine.prompt,
      crons: [routine.cron],
      active: false,
    });
    await prisma.routine.create({ data: routineRowData(actor, input, null) });
  }
}

async function upsertTicket(deps: ServiceApiDeps, input: z.infer<typeof TicketInput>) {
  const { prisma } = deps;
  const actor = await spaceOwner(prisma, input.space_id);
  const where = { spaceId: input.space_id, externalId: input.external_id };
  const found = await prisma.ticket.findFirst({ where, include: { board: true } });
  if (found) return { ...ticketView(found, found.board.ticketPrefix), created: false };
  const botId = (await starterBots(prisma, input.space_id))[input.assignee];
  if (!botId) throw new ServiceError(409, "bot_not_provisioned");
  const result = await createTicket(
    { prisma, onTicketChange: deps.onTicketChange },
    {
      spaceId: input.space_id,
      userId: actor.userId,
      title: input.title,
      description: input.description,
      ownerBotId: botId,
      externalId: input.external_id,
    },
  );
  if ("error" in result) throw new ServiceError(400, "invalid_ticket");
  const row = await prisma.ticket.findFirstOrThrow({ where, include: { board: true } });
  return { ...ticketView(row, row.board.ticketPrefix), created: true };
}

function ticketView(
  row: { id: string; number: number; status: string; title: string; updatedAt: Date },
  prefix: string,
) {
  return {
    ticket_id: row.id,
    ref: `${prefix}-${row.number}`,
    status: row.status,
    title: row.title,
    updated_at: row.updatedAt.toISOString(),
  };
}

async function readTicket(deps: ServiceApiDeps, spaceId: string, external: string) {
  const row = await deps.prisma.ticket.findFirst({
    where: { spaceId, externalId: external },
    include: { board: true },
  });
  if (!row) throw new ServiceError(404, "ticket_not_found");
  return ticketView(row, row.board.ticketPrefix);
}

async function writeMemory(deps: ServiceApiDeps, input: z.infer<typeof MemoryInput>) {
  const actor = await spaceOwner(deps.prisma, input.space_id);
  const current = await deps.prisma.memoryDocument.findFirst({
    where: { spaceId: actor.spaceId, userId: actor.userId, scope: "user", path: input.path },
    select: { revision: true },
  });
  await deps.memory.commit(
    {
      scope: "user",
      path: input.path,
      content: input.content,
      expectedRevision: current?.revision,
    },
    {
      operationId: newId(),
      traceId: newId(),
      spaceId: actor.spaceId,
      userId: actor.userId,
      signal: AbortSignal.timeout(30_000),
    },
  );
  return { ok: true as const, path: input.path };
}

/**
 * Per provisioned project, for one calendar month (UTC): what the model calls really cost, what
 * was taken from credits for them, and what was paid in. Read from the settled credit entries,
 * joined to the usage each one paid for, so a guest's usage counts for the organization that
 * paid. Computer time taken from credits is reported beside it, its real cost read from each
 * entry's own receipt. Paid services record a customer price, not a cost, so only what was taken
 * for them is reported.
 */
async function usageReport(prisma: PrismaClient, month: string, hub: Hub) {
  const from = new Date(`${month}-01T00:00:00.000Z`);
  const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
  const rows = await prisma.$queryRaw<
    {
      slug: string;
      name: string;
      cost: number | null;
      charged: number | null;
      computerCost: number | null;
      computerCharged: number | null;
      servicesCharged: number | null;
      paid: number | null;
    }[]
  >`
    SELECT o.slug, o.name,
      (SELECT SUM(u."costUsd") FROM model_credit_entries e JOIN usage_records u ON u."callId" = e."callId"
        WHERE e."organizationId" = o.id AND e.pending = false AND u.provider <> 'services'
          AND e."createdAt" >= ${from} AND e."createdAt" < ${to})::float8 AS cost,
      (SELECT -SUM(e."amountMicros") / 1e6 FROM model_credit_entries e JOIN usage_records u ON u."callId" = e."callId"
        WHERE e."organizationId" = o.id AND e.pending = false AND u.provider <> 'services'
          AND e."createdAt" >= ${from} AND e."createdAt" < ${to})::float8 AS charged,
      (SELECT SUM((e.usage->>'costUsd')::float8) FROM model_credit_entries e
        WHERE e."organizationId" = o.id AND e.pending = false AND e.provider = ${COMPUTER_USAGE_PROVIDER}
          AND e."createdAt" >= ${from} AND e."createdAt" < ${to})::float8 AS "computerCost",
      (SELECT -SUM(e."amountMicros") / 1e6 FROM model_credit_entries e
        WHERE e."organizationId" = o.id AND e.pending = false AND e.provider = ${COMPUTER_USAGE_PROVIDER}
          AND e."createdAt" >= ${from} AND e."createdAt" < ${to})::float8 AS "computerCharged",
      (SELECT -SUM(e."amountMicros") / 1e6 FROM model_credit_entries e
        WHERE e."organizationId" = o.id AND e.pending = false AND e.provider = 'services'
          AND e."createdAt" >= ${from} AND e."createdAt" < ${to})::float8 AS "servicesCharged",
      (SELECT SUM(e."amountMicros") / 1e6 FROM model_credit_entries e
        WHERE e."organizationId" = o.id AND e.source LIKE 'purchase:%'
          AND e."createdAt" >= ${from} AND e."createdAt" < ${to})::float8 AS paid
    FROM organization o WHERE starts_with(o.slug, ${hub.prefix}) ORDER BY o.slug`;
  return {
    month,
    projects: rows.map((row) => ({
      external_project_id: row.slug.slice(hub.prefix.length),
      name: row.name,
      cost_usd: row.cost ?? 0,
      charged_usd: row.charged ?? 0,
      computer_cost_usd: row.computerCost ?? 0,
      computer_charged_usd: row.computerCharged ?? 0,
      services_charged_usd: row.servicesCharged ?? 0,
      credits_granted_usd: row.paid ?? 0,
    })),
  };
}

/**
 * The credits a Space's organization has left, in dollars. `has_account` is false for a Space
 * that has never been on credits, so the hub can tell "none yet" from "used up".
 */
async function creditsLeft(prisma: PrismaClient, spaceId: string, topUps: boolean) {
  const space = await prisma.space.findUnique({
    where: { id: spaceId },
    select: { organizationId: true },
  });
  if (!space) throw new ServiceError(404, "space_not_found");
  const account = await prisma.modelCreditAccount.findUnique({
    where: { organizationId: space.organizationId },
    select: { balanceMicros: true, premiumModels: true },
  });
  const daily = await dailyCreditCapStatus(prisma, space.organizationId, dailyCreditCapMicros());
  const balanceUsd = usd(account?.balanceMicros ?? 0n);
  const usedUsd = usd((await creditsUsedSinceAdded(prisma, space.organizationId)).usedMicros);
  return {
    space_id: spaceId,
    has_account: Boolean(account),
    balance_usd: balanceUsd,
    // What work has taken since credits were last added, and the alert level that reaches:
    // 50, 80 or 100 (nothing left), or null below the first.
    used_usd: usedUsd,
    alert_level: account ? creditAlertLevel(balanceUsd, usedUsd) : null,
    // Whether an owner can buy credits in the app; false until this deployment takes payments.
    top_up_available: topUps,
    // Null means no daily cap. `daily_cap_own` tells the Space's own cap from the default.
    daily_cap_usd: daily.capMicros === null ? null : usd(daily.capMicros),
    daily_cap_own: daily.own,
    used_today_usd: usd(daily.usedMicros),
    // Whether these credits may pay for a premium model, and the output price (dollars per
    // million tokens) from which a model is premium. Null means no model is premium.
    premium_models: account?.premiumModels === true,
    premium_model_output_usd: premiumModelOutputUsd(),
  };
}

const usd = (micros: bigint) => Number(micros) / 1_000_000;

/**
 * Sets the Space's own daily cap in cents (null returns it to the deployment's default) and
 * whether its credits may pay for premium models. A setting left out is not changed.
 */
async function setDailyCap(
  prisma: PrismaClient,
  input: z.infer<typeof DailyCapInput>,
  topUps: boolean,
) {
  const space = await prisma.space.findUnique({
    where: { id: input.space_id },
    select: { organizationId: true },
  });
  if (!space) throw new ServiceError(404, "space_not_found");
  if (input.daily_cap_cents !== undefined)
    await setDailyCreditCap(
      prisma,
      space.organizationId,
      input.daily_cap_cents === null ? null : BigInt(input.daily_cap_cents) * 10_000n,
    );
  if (input.premium_models !== undefined)
    await setPremiumModels(prisma, space.organizationId, input.premium_models);
  return creditsLeft(prisma, input.space_id, topUps);
}

async function signInLink(deps: ServiceApiDeps, input: z.infer<typeof SignInLinkInput>) {
  // Only someone who belongs to the Space gets a link into it.
  const member = await deps.prisma.member.findFirst({
    where: { organizationId: input.space_id, user: { email: input.email } },
    select: { userId: true },
  });
  if (!member) throw new ServiceError(404, "member_not_found");
  return { sign_in_url: signInUrl(deps, member.userId, input.space_id, input.open) };
}

export function mountServiceApi(app: Hono, deps: ServiceApiDeps) {
  const defaultTools = deps.projectTools?.url
    ? { url: deps.projectTools.url, secret: deps.projectTools.secret }
    : undefined;
  const hubs: { secret: string; hub: Hub }[] = [
    {
      secret: deps.secret,
      hub: { prefix: hubPrefix(), ...(defaultTools ? { projectTools: defaultTools } : {}) },
    },
    ...(deps.hubs ?? []).map((h) => ({
      secret: h.secret,
      hub: { prefix: hubPrefix(h.id), ...(h.projectTools ? { projectTools: h.projectTools } : {}) },
    })),
  ];
  /**
   * Checks the bearer secret (which picks the hub), reads a bounded JSON body, refuses a Space of
   * another hub, and runs the work outside any tenant.
   */
  const handle =
    <S extends z.ZodType>(schema: S, work: (input: z.infer<S>, hub: Hub) => Promise<unknown>) =>
    async (c: Context) => {
      const hub = hubs.find((h) =>
        hasValidBearerToken(c.req.header("authorization"), h.secret),
      )?.hub;
      if (!hub) {
        return c.json({ error: "unauthorized" }, 401);
      }
      const text = c.req.method === "GET" ? JSON.stringify(c.req.query()) : await c.req.text();
      if (text.length > MAX_BODY_BYTES) return c.json({ error: "too_large" }, 413);
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        return c.json({ error: "invalid_json" }, 400);
      }
      const parsed = schema.safeParse(body);
      if (!parsed.success) {
        return c.json(
          { error: "invalid_payload", field: parsed.error.issues[0]?.path.join(".") },
          400,
        );
      }
      try {
        const input = parsed.data as z.infer<S> & { space_id?: unknown };
        return c.json(
          await runAsSystem("service api", async () => {
            if (typeof input.space_id === "string")
              await assertHubSpace(deps.prisma, hub, input.space_id);
            return work(input, hub);
          }),
        );
      } catch (error) {
        if (error instanceof ServiceError) return c.json({ error: error.code }, error.status);
        throw error;
      }
    };

  app.post(
    `${SERVICE_API_PATH}/spaces`,
    handle(ProvisionInput, (input, hub) => provision(deps, input, hub)),
  );
  app.post(
    `${SERVICE_API_PATH}/project`,
    handle(ProjectInput, (input) => describeProject(deps.prisma, input)),
  );
  app.post(
    `${SERVICE_API_PATH}/sign-in-links`,
    handle(SignInLinkInput, (input) => signInLink(deps, input)),
  );
  app.post(
    `${SERVICE_API_PATH}/tickets`,
    handle(TicketInput, (input) => upsertTicket(deps, input)),
  );
  app.get(
    `${SERVICE_API_PATH}/tickets`,
    handle(z.object({ space_id: line(64), external_id: externalId }), (input) =>
      readTicket(deps, input.space_id, input.external_id),
    ),
  );
  app.post(
    `${SERVICE_API_PATH}/memory`,
    handle(MemoryInput, (input) => writeMemory(deps, input)),
  );
  app.get(
    `${SERVICE_API_PATH}/usage`,
    handle(z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }), (input, hub) =>
      usageReport(deps.prisma, input.month, hub),
    ),
  );
  app.get(
    `${SERVICE_API_PATH}/credits`,
    handle(z.object({ space_id: line(64) }), (input) =>
      creditsLeft(deps.prisma, input.space_id, deps.topUps ?? false),
    ),
  );
  app.post(
    `${SERVICE_API_PATH}/credits`,
    handle(DailyCapInput, (input) => setDailyCap(deps.prisma, input, deps.topUps ?? false)),
  );
  app.get(
    `${SERVICE_API_PATH}/routines`,
    handle(z.object({ space_id: line(64) }), (input) => spaceRoutines(deps.prisma, input.space_id)),
  );
  const routines = deps.routines;
  if (routines) {
    app.post(
      `${SERVICE_API_PATH}/routines`,
      handle(RoutineChangeInput, async (input) =>
        changeRoutine(deps.prisma, routines, await spaceOwner(deps.prisma, input.space_id), input),
      ),
    );
    app.post(
      `${SERVICE_API_PATH}/routines/wake`,
      handle(RoutineWakeInput, async (input) =>
        wakeRoutine(deps.prisma, routines, await spaceOwner(deps.prisma, input.space_id), input),
      ),
    );
  }
  app.get(
    `${SERVICE_API_PATH}/activity`,
    handle(z.object({ space_id: line(64) }), (input) => spaceActivity(deps.prisma, input.space_id)),
  );
  app.get(
    `${SERVICE_API_PATH}/growth`,
    handle(z.object({ space_id: line(64) }), (input) => spaceGrowth(deps.prisma, input.space_id)),
  );
}
