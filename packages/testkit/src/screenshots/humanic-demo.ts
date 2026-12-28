import { writeFileSync } from "node:fs";
import type { MessageBlock } from "@rakazo/contracts";
import { allocateTicketNumber, createDb, createThreadMessage, ensureBoard } from "@rakazo/db";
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
for (const bot of await call<Bot[]>("bots/list"))
  await call("bots/remove", { botId: bot.id, deleteMemories: false });
await call("spaces/update", { spaceId: me.spaceId, name: "Northside Coffee" }).catch((e) =>
  console.log("space", String(e)),
);

const team = [
  ["Chief of Staff", "Keeps the week on track and the other bots coordinated"],
  ["Content Marketer", "Drafts posts, articles and newsletters in your voice"],
  ["Sales Rep", "Finds warm leads and prepares every follow-up"],
  ["Researcher", "Reads the market and cites every source"],
  ["Product Manager", "Turns feedback into a short, clear plan"],
  ["Customer Support", "Answers customers and flags what needs you"],
  ["Bookkeeper", "Sorts receipts and prepares the month-end numbers"],
] as const;
const bots: Record<string, Bot> = {};
for (const [name, description] of team)
  bots[name] = await call<Bot>("bots/create", {
    name,
    description,
    instructions: description,
    notifyOnFinish: true,
  });
const group = await call<Bot>("groups/create", {
  name: "Launch team",
  botIds: [bots["Chief of Staff"].id, bots["Content Marketer"].id, bots["Sales Rep"].id],
});

const user = (threadId: string, text: string) =>
  createThreadMessage(p, { threadId, role: "user", blocks: [{ kind: "text", text }] });
const say = (bot: Bot, blocks: MessageBlock[], threadId = bot.threadId) =>
  createThreadMessage(p, { threadId, role: "bot", botId: bot.id, blocks });
const C = bots["Chief of Staff"],
  M = bots["Content Marketer"],
  S = bots["Sales Rep"],
  R = bots["Researcher"],
  P = bots["Product Manager"],
  Q = bots["Customer Support"],
  K = bots["Bookkeeper"];

await say(K, [{ kind: "text", text: "42 receipts sorted. Three have no category yet." }]);
await say(P, [{ kind: "text", text: "The pricing page plan is ready to review." }]);
await user(Q.threadId, "Anything urgent today?");
await say(Q, [
  {
    kind: "text",
    text: "Two refund requests are waiting for your yes. Everything else is answered.",
  },
]);
await user(R.threadId, "Which cafes nearby sell wholesale beans?");
await say(R, [
  { kind: "text", text: "I found 14 within five miles. Nine list a wholesale price online." },
]);
await user(S.threadId, "Who should I follow up with this week?");
await say(S, [{ kind: "text", text: "12 warm leads. I drafted a note for each of the top five." }]);
await user(M.threadId, "Draft three posts for the winter blend.");
await say(M, [
  { kind: "text", text: "Three drafts are ready: a story, a tip and a customer quote." },
]);
await user(group.threadId, "The winter blend goes on sale Thursday. What is left?");
await say(
  M,
  [{ kind: "text", text: "The announcement is written. I need one photo of the new bag." }],
  group.threadId,
);
await say(
  S,
  [{ kind: "text", text: "Five wholesale buyers asked for samples. I have their addresses." }],
  group.threadId,
);
await say(
  C,
  [
    {
      kind: "text",
      text: "Two things are left, the photo and your yes on the price. I put both on the board.",
    },
  ],
  group.threadId,
);

await user(C.threadId, "Good morning. What needs me this week?");
await say(C, [
  {
    kind: "text",
    text: [
      "Three things need you. The rest is moving.",
      "",
      "**Needs you**",
      "",
      "1. Approve the winter blend price",
      "2. Pick a photo for Thursday's post",
      "3. Say yes or no to two refunds",
      "",
      "| Work | Who | Due |",
      "| --- | --- | --- |",
      "| Winter blend announcement | Content Marketer | Wed |",
      "| Follow up with 12 leads | Sales Rep | Thu |",
      "| Month-end numbers | Bookkeeper | Fri |",
    ].join("\n"),
  },
]);
await user(C.threadId, "Keep the price at $18. Can you tell the wholesale list?");
await say(C, [
  {
    kind: "text",
    text: "Done, the price is set to $18. Here is the email. It goes to 24 people on the wholesale list.",
  },
  {
    kind: "ask",
    approvalEffectId: "demo-mail",
    text: "Send this email to the wholesale list?",
    detail:
      "The winter blend is here. It is $18 a bag and ships from Thursday. Reply with how many you would like and I will hold them for you.",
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

await p.user.update({ where: { id: me.userId }, data: { labs: ["board"] } });
const board = await ensureBoard(p, me.spaceId);
const tickets: [string, string, Bot][] = [
  ["Pick a photo for Thursday's post", "todo", M],
  ["Compare three shipping rates", "todo", R],
  ["Reply to the farmers market", "todo", S],
  ["Follow up with 12 warm leads", "doing", S],
  ["Write the winter blend announcement", "doing", M],
  ["Month-end numbers", "doing", K],
  ["Pricing page plan", "review", P],
  ["Two refund requests", "review", Q],
  ["Set the winter blend price", "done", C],
  ["List wholesale cafes nearby", "done", R],
  ["Update the opening hours", "done", Q],
];
for (const [title, status, bot] of tickets)
  await p.$transaction(async (tx) => {
    await tx.ticket.create({
      data: {
        boardId: board.id,
        spaceId: me.spaceId,
        number: await allocateTicketNumber(tx, board.id),
        title,
        status: status as never,
        assigneeBotId: bot.id,
        createdByUserId: me.userId,
        completedAt: status === "done" ? new Date() : null,
      },
    });
  });
for (const [scope, bot, path, content] of [
  [
    "user",
    null,
    "business.md",
    "# Northside Coffee\n\n- A small roaster with one cafe and 24 wholesale customers.\n- Posts are friendly and short.\n",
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
