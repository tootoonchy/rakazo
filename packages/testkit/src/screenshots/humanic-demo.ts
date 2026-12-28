import { writeFileSync } from "node:fs";
import type { MessageBlock } from "@rakazo/contracts";
import { createDb, createThreadMessage } from "@rakazo/db";
import { startIosScreenshotBackend } from "./ios-screenshot-backend.js";
import { ensurePlan, ensureUser, rpc } from "./ios-screenshot-seed.js";

process.env.BETTER_AUTH_SECRET = "onboarding-gallery-auth-secret-32";
process.env.ENCRYPTION_KEY = "onboarding-gallery-enc-key-32-chr";
process.env.SCREEN_PROXY_SECRET = "onboarding-gallery-screen-sec-32";
const b = await startIosScreenshotBackend({
  root: process.cwd(),
  serverUrl: "postgres://rakazo:rakazo@127.0.0.1:54318/postgres",
  port: 3112,
  webOrigin: "http://127.0.0.1:5182",
  dataDir: "/tmp/work/data",
});
const u = await ensureUser(b.apiUrl, "demo@example.com", "demo-password-1234", "Sam Rivera");
const h = u.headers;
const call = <T>(p: string, body: unknown = {}) => rpc<T>(b.apiUrl, h, p, body);
type Bot = { id: string; name: string; threadId: string };
const me = await call<{ userId: string; spaceId: string }>("me");
const db = createDb(b.databaseUrl, { applicationName: "demo" });
const p = db.prisma;
await ensurePlan({
  apiUrl: b.apiUrl,
  headers: h,
  prisma: p,
  complete: b.completeCheckout,
  userId: me.userId,
  trial: false,
});
await p.signupSurvey.upsert({
  where: { userId: me.userId },
  create: { userId: me.userId, use: "work" },
  update: {},
});
// A second person right after signing up, exactly as the product leaves them.
const fresh = await ensureUser(b.apiUrl, "fresh@example.com", "demo-password-1234", "Alex Kim");
const freshMe = await rpc<{ userId: string }>(b.apiUrl, fresh.headers, "me", {});
await ensurePlan({
  apiUrl: b.apiUrl,
  headers: fresh.headers,
  prisma: p,
  complete: b.completeCheckout,
  userId: freshMe.userId,
  trial: true,
});
await p.signupSurvey.create({ data: { userId: freshMe.userId, use: "work" } });
await rpc(b.apiUrl, fresh.headers, "onboarding/firstBot", {});
const freshBots = await rpc<Bot[]>(b.apiUrl, fresh.headers, "bots/list", {});
console.log(
  "CHECKLIST",
  JSON.stringify(await rpc(b.apiUrl, fresh.headers, "onboarding/checklist", {})),
);
console.log("NEW ACCOUNT", freshBots.map((bot) => bot.name).join(", "));

await call("onboarding/firstBot");
const bots: Record<string, Bot> = Object.fromEntries(
  (await call<Bot[]>("bots/list")).map((bot) => [bot.name, bot]),
);
const group = await call<Bot>("groups/create", {
  name: "Episode 12",
  botIds: ["Podcast Producer", "Social Media Manager", "Guest Booker"].map(
    (name) => bots[name]!.id,
  ),
});
await p.message.deleteMany({ where: { threadId: bots.Chief!.threadId } });

const user = (threadId: string, text: string) =>
  createThreadMessage(p, { threadId, role: "user", blocks: [{ kind: "text", text }] });
const say = (bot: Bot, blocks: MessageBlock[], threadId = bot.threadId) =>
  createThreadMessage(p, { threadId, role: "bot", botId: bot.id, blocks });
const C = bots.Chief!,
  P = bots["Podcast Producer"]!,
  M = bots["Social Media Manager"]!,
  R = bots.Researcher!,
  N = bots["News Editor"]!,
  B = bots["Brand Strategist"]!,
  S = bots["AEO & SEO Specialist"]!,
  W = bots["Article Writer"]!,
  G = bots["Guest Booker"]!;

// Sample content only: made-up people, episodes and numbers.
const text = (value: string): MessageBlock[] => [{ kind: "text", text: value }];
await say(G, text("Three guests fit the pricing topic. The invites are drafted."));
await say(W, text("The article from episode 11 is ready. Six quotes, all checked."));
await user(S.threadId, "What should I answer next?");
await say(S, text("People ask how much a new clinic should charge. You are not cited there yet."));
await user(B.threadId, "Does the new bio sound like me?");
await say(B, text("Almost. Two lines sound like an advert, so I rewrote them."));
await say(N, text("Three stories today. One is worth your take."));
await user(R.threadId, "What should I know about Thursday's guest?");
await say(R, text("The brief is ready. Four sources and one claim I could not confirm."));
await user(M.threadId, "Make posts from episode 11.");
await say(M, text("Five drafts are ready. Each one links to the episode."));
await user(P.threadId, "What should episode 12 be about?");
await say(P, text("Pricing your first offer. Listeners asked about it four times."));
await user(group.threadId, "Episode 12 comes out Thursday. What is left?");
await say(P, text("The show notes are done. I need your yes on the title."), group.threadId);
await say(M, text("Five posts are drafted. Each uses a quote from the recording."), group.threadId);
await say(
  G,
  text("The guest confirmed. Two things are left, the title and the first post."),
  group.threadId,
);

await user(C.threadId, "Good morning. What needs me this week?");
await say(
  C,
  text(
    [
      "Three things need you. The rest is moving.",
      "",
      "**Needs you**",
      "",
      "1. Record three answers about pricing",
      "2. Pick a title for episode 12",
      "3. Approve the invite to Thursday's guest",
      "",
      "| Work | Who | Due |",
      "| --- | --- | --- |",
      "| Show notes for episode 12 | Podcast Producer | Wed |",
      "| Five posts from the episode | Social Media Manager | Thu |",
      "| Article on pricing | Article Writer | Fri |",
    ].join("\n"),
  ),
);
await user(C.threadId, "Go with the title about the first price. Can you invite the guest?");
await say(C, [
  { kind: "text", text: "The title is set. Here is the invite, written by Guest Booker." },
  {
    kind: "ask",
    approvalEffectId: "demo-mail",
    text: "Send this invite to the guest?",
    detail:
      "Your talk on empty hours stayed with me. Would you answer one question on my show: what did you charge your first client, and why? It takes about ten minutes, and you can record it whenever suits you.",
    detailFormat: "text",
    status: "pending",
    actions: [
      { id: "allow", label: "Send" },
      { id: "deny", label: "Don't send" },
    ],
  },
]);

const routines: [Bot, string, string, string][] = [
  [C, "Weekly brief", "Write this week's brief.", "0 8 * * 1"],
  [C, "Evening wrap-up", "List what got done today and what is stuck.", "0 18 * * 1-5"],
];
for (const [bot, name, prompt, cron] of routines)
  await call("routines/create", {
    botId: bot.id,
    name,
    prompt,
    crons: [cron],
    timezone: "America/Los_Angeles",
    active: true,
    notify: true,
  });

const tickets: [string, string, Bot][] = [
  ["Pick a photo for episode 12", "todo", B],
  ["Find a guest for episode 13", "todo", G],
  ["Answer the question about no-shows", "todo", S],
  ["Write show notes for episode 12", "doing", P],
  ["Draft five posts from the episode", "doing", M],
  ["Research Thursday's guest", "doing", R],
  ["Article on pricing a first offer", "review", W],
  ["One-page brand guide", "review", B],
  ["Weekly visibility review", "done", S],
  ["News brief for Monday", "done", N],
  ["Publish show notes for episode 11", "done", P],
];
const tasks = await call<{ id: string }>("collections/create", {
  name: "Tasks",
  icon: "square-kanban",
  fields: [
    { id: "title", name: "Task", type: "text", primary: true, required: true },
    { id: "agent", name: "Agent", type: "text" },
    {
      id: "status",
      name: "Status",
      type: "select",
      options: [
        { id: "todo", label: "To do" },
        { id: "doing", label: "In progress" },
        { id: "review", label: "Your review" },
        { id: "done", label: "Done" },
      ],
    },
  ],
  views: [
    { id: "board", name: "Board", type: "board", groupByFieldId: "status" },
    { id: "table", name: "Table", type: "table" },
  ],
});
for (const [title, status, bot] of tickets)
  await call("collections/records/save", {
    collectionId: tasks.id,
    values: { title, status, agent: bot.name },
  });
for (const [scope, bot, path, content] of [
  [
    "user",
    null,
    "show.md",
    "# The show\n\n- Ten-minute answers for people who run small clinics.\n- Posts are friendly and short.\n",
  ],
  ["bot", C.id, "preferences.md", "# Preferences\n\n- Briefs stay under 15 lines.\n"],
] as const)
  await p.memoryDocument.create({
    data: { scope, botId: bot, path, content, spaceId: me.spaceId, userId: me.userId },
  });
writeFileSync(
  "/tmp/work/ids.json",
  JSON.stringify({
    chief: C.id,
    group: group.id,
    bots: Object.fromEntries(Object.entries(bots).map(([k, v]) => [k, v.id])),
  }),
);
console.log("READY");
process.on("SIGTERM", async () => {
  await b.stop();
  process.exit(0);
});
