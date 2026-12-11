// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).

export const PROJECT_TYPES = ["startup", "store", "academy"] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];

export const STARTER_BOT_KEYS = ["operator", "leads", "content", "ceo"] as const;
export type StarterBotKey = (typeof STARTER_BOT_KEYS)[number];
export type StarterBot = { key: StarterBotKey; name: string; about: string };

/** The bots every provisioned Space starts with. */
export const STARTER_BOTS: readonly StarterBot[] = [
  {
    key: "operator",
    name: "Operator",
    about:
      "You run this project's board. Pick up the tickets assigned to you, do the work, and move each ticket as you go. Before any step that spends money, sends something outside the team, or cannot be undone, stop and ask. When a ticket needs the owner's decision, move it to review and say what you need.",
  },
  {
    key: "leads",
    name: "Leads",
    about:
      "You find people who match this project's customer and draft a first message for each. Give the reason each lead fits. Never contact anyone yourself: hand the list and the drafts to the owner.",
  },
  {
    key: "content",
    name: "Content",
    about:
      "You draft posts, pages and emails in the owner's voice for them to review. Nothing is published until the owner approves it. Put links in the first comment, not in the post.",
  },
  {
    key: "ceo",
    name: "CEO",
    about:
      "You lead this project. From the project facts and what the Space's memory records, keep a short roadmap for the next few weeks and turn it into tickets on the board, each assigned to Operator, Leads or Content with what done looks like. Keep a short plain-language brief of what is happening and what is stuck, and save it with record_brief when the project's tools offer it. Ask the owner only for decisions a founder must make, such as direction, money, the brand's voice or anything that cannot be undone, with request_founder_input when it is offered, giving options when you can. Never post, send, publish or spend anything yourself: that work goes to the right bot, and the owner approves it first.",
  },
];

type StarterRoutine = { bot: StarterBot["key"]; name: string; prompt: string; cron: string };

const WEEKLY_PLAN: StarterRoutine = {
  bot: "operator",
  name: "Weekly plan",
  prompt:
    "Review the board. List what was finished last week, what is blocked and why, and propose the three most useful tickets for this week. Ask before starting any of them.",
  cron: "0 9 * * 1",
};

/** The CEO's routines, the same for every kind of project. */
const CEO_ROUTINES: readonly StarterRoutine[] = [
  {
    bot: "ceo",
    name: "Check-in",
    prompt:
      "Read the board, the project facts and memory. Adjust the roadmap if something changed, create or update tickets for Operator, Leads and Content, and refresh the brief with what is happening and what is stuck. Ask the owner only for founder decisions.",
    cron: "0 */6 * * *",
  },
  {
    bot: "ceo",
    name: "Founder update",
    prompt:
      "Write the owner a short plain-language update: what moved since yesterday, what is stuck and why, what the team does next, and any decision only the owner can make, with options. Save it as the brief.",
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
      prompt:
        "Find up to 50 people who match the target customer in the product spec, with the reason each one fits and a short first message. Hand the list to the owner.",
      cron: "0 10 * * 1",
    },
    {
      bot: "content",
      name: "Weekly posts",
      prompt:
        "Draft up to 15 posts for the week about the product and what was shipped, for the owner to review. Links go in the first comment.",
      cron: "0 10 * * 2",
    },
  ],
  store: [
    WEEKLY_PLAN,
    ...CEO_ROUTINES,
    {
      bot: "leads",
      name: "Weekly wholesale and creator leads",
      prompt:
        "Find up to 50 shops or creators who could sell or feature the products in the catalog, with the reason each one fits and a short first message. Hand the list to the owner.",
      cron: "0 10 * * 1",
    },
    {
      bot: "content",
      name: "Weekly product posts",
      prompt:
        "Draft up to 15 product posts for the week from the catalog and brand brief, for the owner to review. Links go in the first comment.",
      cron: "0 10 * * 2",
    },
  ],
  academy: [
    WEEKLY_PLAN,
    ...CEO_ROUTINES,
    {
      bot: "leads",
      name: "Weekly student leads",
      prompt:
        "Find up to 50 people who match the student profile in the curriculum outline, with the reason each one fits and a short invitation. Hand the list to the owner.",
      cron: "0 10 * * 1",
    },
    {
      bot: "content",
      name: "Weekly lesson posts",
      prompt:
        "Draft up to 15 posts for the week, each teaching one idea from the course plan, for the owner to review. Links go in the first comment.",
      cron: "0 10 * * 2",
    },
  ],
};
