// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { STARTER_BOT_INSTRUCTIONS, STARTER_ROUTINE_PROMPTS } from "./service-starters.prompt.js";

export const PROJECT_TYPES = ["startup", "store", "academy"] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];

export const STARTER_BOT_KEYS = ["operator", "leads", "content", "ceo"] as const;
export type StarterBotKey = (typeof STARTER_BOT_KEYS)[number];
export type StarterBot = { key: StarterBotKey; name: string; about: string };

/** How a starter bot is marked in its Space, so provisioning twice finds it. */
export const starterSpawnKey = (key: StarterBotKey) => `service:${key}`;

/** Which starter bot a bot is, from its mark; null for a bot the owner made. */
export function starterBotKey(spawnKey: string | null): StarterBotKey | null {
  return STARTER_BOT_KEYS.find((key) => starterSpawnKey(key) === spawnKey) ?? null;
}

/** The bots every provisioned Space starts with. */
export const STARTER_BOTS: readonly StarterBot[] = [
  {
    key: "operator",
    name: "Operator",
    about: STARTER_BOT_INSTRUCTIONS.operator,
  },
  {
    key: "leads",
    name: "Leads",
    about: STARTER_BOT_INSTRUCTIONS.leads,
  },
  {
    key: "content",
    name: "Content",
    about: STARTER_BOT_INSTRUCTIONS.content,
  },
  {
    key: "ceo",
    name: "CEO",
    about: STARTER_BOT_INSTRUCTIONS.ceo,
  },
];

type StarterRoutine = { bot: StarterBot["key"]; name: string; prompt: string; cron: string };

const WEEKLY_PLAN: StarterRoutine = {
  bot: "operator",
  name: "Weekly plan",
  prompt: STARTER_ROUTINE_PROMPTS.weeklyPlan,
  cron: "0 9 * * 1",
};

/** The CEO's routines, the same for every kind of project. */
const CEO_ROUTINES: readonly StarterRoutine[] = [
  {
    bot: "ceo",
    name: "Check-in",
    prompt: STARTER_ROUTINE_PROMPTS.ceoCheckIn,
    cron: "0 */6 * * *",
  },
  {
    bot: "ceo",
    name: "Founder update",
    prompt: STARTER_ROUTINE_PROMPTS.founderUpdate,
    cron: "0 8 * * *",
  },
];

/** Starter routines per project type. Each is created paused: the owner switches it on. */
export const STARTER_ROUTINES: Record<ProjectType, readonly StarterRoutine[]> = {
  startup: [
    WEEKLY_PLAN,
    ...CEO_ROUTINES,
    {
      bot: "leads",
      name: "Weekly leads",
      prompt: STARTER_ROUTINE_PROMPTS.startupLeads,
      cron: "0 10 * * 1",
    },
    {
      bot: "content",
      name: "Weekly posts",
      prompt: STARTER_ROUTINE_PROMPTS.startupPosts,
      cron: "0 10 * * 2",
    },
  ],
  store: [
    WEEKLY_PLAN,
    ...CEO_ROUTINES,
    {
      bot: "leads",
      name: "Weekly wholesale and creator leads",
      prompt: STARTER_ROUTINE_PROMPTS.storeLeads,
      cron: "0 10 * * 1",
    },
    {
      bot: "content",
      name: "Weekly product posts",
      prompt: STARTER_ROUTINE_PROMPTS.storePosts,
      cron: "0 10 * * 2",
    },
  ],
  academy: [
    WEEKLY_PLAN,
    ...CEO_ROUTINES,
    {
      bot: "leads",
      name: "Weekly student leads",
      prompt: STARTER_ROUTINE_PROMPTS.academyLeads,
      cron: "0 10 * * 1",
    },
    {
      bot: "content",
      name: "Weekly lesson posts",
      prompt: STARTER_ROUTINE_PROMPTS.academyPosts,
      cron: "0 10 * * 2",
    },
  ],
};
