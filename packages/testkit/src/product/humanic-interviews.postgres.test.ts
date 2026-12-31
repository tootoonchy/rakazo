// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ApprovedExcerpt, Bot } from "@rakazo/contracts";
import { findBotTemplate } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { createDb } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sessionCookieHeader } from "../index.js";
import { asSystem } from "../system-db.js";

const secret = vi.hoisted(() => {
  // The brand is read once, when first imported, and the test setup already did as upstream.
  vi.resetModules();
  process.env.RAKAZO_BRAND = "humanic";
  process.env.MEETING_PROVIDER = "emulator";
  process.env.SERVICE_API_SECRET = "humanic-interviews-test-secret-0123456789";
  return process.env.SERVICE_API_SECRET;
});

type App = { request: (input: string, init?: RequestInit) => Response | Promise<Response> };
type Materials = { materials: Record<string, unknown>[]; next_after: string | null };

const hasDb = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const describeIntegration = hasDb ? describe : describe.skip;
const PRIVATE = "Our biggest client is leaving, keep that between us.";
const PUBLIC = "Most teams measure onboarding too late.";
const TURNS = [
  { speaker: "Expert", startMs: 0, text: `${PUBLIC} ${PRIVATE}` },
  { speaker: "Guest", startMs: 9000, text: "I would rather not be quoted." },
  { speaker: "Expert", startMs: 15000, text: "Start with the first week." },
];

describeIntegration("Humanic interviews", () => {
  let app: App;
  let db: PrismaClient;
  let stop: () => Promise<void>;
  let dataDir = "";
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  beforeAll(async () => {
    dataDir = mkdtempSync(path.join(tmpdir(), "rakazo-humanic-interviews-"));
    const { createApp } = await import("@rakazo/api/app");
    const handles = await createApp({
      databaseUrl: process.env.DATABASE_URL!,
      dataDir,
      sandboxProvider: "fake",
      agentRuntime: "scripted",
      wakeupDriver: "memory",
    });
    app = handles.app;
    db = asSystem(handles.prisma);
    stop = handles.stop;
  });

  afterAll(async () => {
    try {
      await stop?.();
    } finally {
      if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    }
  });

  it("shares only the exact words the expert approved, and takes them back", async () => {
    const expert = await account("expert");
    const meetingId = await meeting(expert);
    expect(await materials(expert.spaceId)).toEqual({ materials: [], next_after: null });

    const approve = (turn: number, text: string) =>
      raw(expert.cookie, "approvedExcerpts/approve", { meetingId, turn, text });
    expect((await approve(0, "Every team measures onboarding too late.")).status).toBe(400);
    expect((await approve(9, PUBLIC)).status).toBe(400);
    expect((await approve(0, PUBLIC)).status).toBe(200);
    // Someone else in the same meeting never agreed to be quoted.
    expect((await approve(1, TURNS[1]!.text)).status).toBe(400);
    expect((await approve(2, TURNS[2]!.text)).status).toBe(200);

    const shared = await materials(expert.spaceId);
    expect(shared.materials.map(({ speaker, text }) => [speaker, text])).toEqual([
      ["Expert", PUBLIC],
      ["Expert", TURNS[2]!.text],
    ]);
    expect(JSON.stringify(shared)).not.toContain("biggest client");
    expect(JSON.stringify(shared)).not.toContain("meet.example");
    const next = await materials(expert.spaceId, String(shared.materials[0]!.id));
    expect(next.materials.map(({ text }) => text)).toEqual([TURNS[2]!.text]);

    const mine = await rpc<ApprovedExcerpt[]>(expert.cookie, "approvedExcerpts/list", {
      meetingId,
    });
    await rpc(expert.cookie, "approvedExcerpts/withdraw", { id: mine[0]!.id });
    expect((await materials(expert.spaceId)).materials.map(({ text }) => text)).toEqual([
      TURNS[2]!.text,
    ]);
    await rpc(expert.cookie, "meetings/deleteTranscript", { id: meetingId });
    expect((await materials(expert.spaceId)).materials).toEqual([]);
  });

  it("keeps an expert's meeting and approvals from every other account", async () => {
    const [expert, sponsor] = [await account("private"), await account("sponsor")];
    const meetingId = await meeting(expert);
    await rpc(expert.cookie, "approvedExcerpts/approve", { meetingId, turn: 0, text: PUBLIC });
    const [mine] = await rpc<ApprovedExcerpt[]>(expert.cookie, "approvedExcerpts/list", {
      meetingId,
    });

    expect(await rpc(sponsor.cookie, "approvedExcerpts/list", { meetingId })).toEqual([]);
    expect((await raw(sponsor.cookie, "meetings/transcript", { id: meetingId })).status).toBe(404);
    const steal = { meetingId, turn: 0, text: PRIVATE };
    expect((await raw(sponsor.cookie, "approvedExcerpts/approve", steal)).status).toBe(404);
    await raw(sponsor.cookie, "approvedExcerpts/withdraw", { id: mine!.id });
    expect((await materials(expert.spaceId)).materials).toHaveLength(1);
    expect((await materials(sponsor.spaceId)).materials).toEqual([]);

    const open = await app.request(`/api/v1/service/materials?space_id=${expert.spaceId}`);
    expect(open.status).toBe(401);
  });

  it("stores approved words encrypted", async () => {
    const expert = await account("encrypted");
    const meetingId = await meeting(expert);
    const encrypted = createDb(process.env.DATABASE_URL!, { encryptContent: true });
    try {
      await asSystem(encrypted.prisma).approvedExcerpt.create({
        data: {
          spaceId: expert.spaceId,
          userId: expert.userId,
          meetingSessionId: meetingId,
          turn: 0,
          startMs: 0,
          speaker: "Expert",
          text: PUBLIC,
        },
      });
      const { rows } = await encrypted.pool.query(
        'SELECT * FROM approved_excerpts WHERE "meetingSessionId" = $1',
        [meetingId],
      );
      expect(rows).toHaveLength(1);
      expect(JSON.stringify(rows)).not.toContain(PUBLIC);
      expect(rows[0].speaker).not.toBe("Expert");
    } finally {
      await encrypted.prisma.$disconnect();
      await encrypted.pool.end();
    }
    expect((await materials(expert.spaceId)).materials.map(({ text }) => text)).toEqual([PUBLIC]);
  });

  it("sends no bot to a meeting until everyone in it agreed", async () => {
    const expert = await account("consent");
    const botId = (await fromTemplate(expert.cookie, "humanic-expert")).id;
    const join = { botId, url: "https://meet.google.com/abc-defg-hij", shareTranscript: true };
    expect((await raw(expert.cookie, "meetings/join", join)).status).toBe(400);
    expect(await db.meetingSession.count({ where: { spaceId: expert.spaceId } })).toBe(0);
    await rpc(expert.cookie, "meetings/join", { ...join, everyoneAgreed: true });
    expect(await db.meetingSession.count({ where: { spaceId: expert.spaceId } })).toBe(1);
  });

  it("never puts the brand's and the expert's agent in one account", async () => {
    const { cookie, spaceId } = await account("sides");
    const names = () => db.bot.findMany({ where: { spaceId }, select: { name: true } });
    const sides = ["Expert Assistant", "Sponsorship Manager"];
    expect((await names()).filter(({ name }) => sides.includes(name))).toEqual([]);

    const bot = await fromTemplate(cookie, "humanic-expert");
    const { id: templateId, version } = findBotTemplate("humanic-sponsor")!;
    const other = () => raw(cookie, "bots/createFromTemplate", { templateId, version });
    expect((await other()).status).toBe(409);
    await rpc(cookie, "bots/archive", { botId: bot.id });
    expect((await other()).status).toBe(409);
  });

  async function account(name: string) {
    const response = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://127.0.0.1:5173" },
      body: JSON.stringify({
        email: `humanic-${name}-${stamp}@rakazo.test`,
        password: "test-password-123",
        name: "Interview User",
      }),
    });
    expect(response.status).toBeLessThan(400);
    const cookie = sessionCookieHeader(response);
    const me = await rpc<{ userId: string; spaceId: string }>(cookie, "me");
    return { cookie, spaceId: me.spaceId, userId: me.userId };
  }

  async function fromTemplate(cookie: string, templateId: string) {
    const { version } = findBotTemplate(templateId)!;
    const made = await rpc<{ bot: Bot }>(cookie, "bots/createFromTemplate", {
      templateId,
      version,
    });
    return made.bot;
  }

  async function meeting(owner: { cookie: string; spaceId: string; userId: string }) {
    const bot = await fromTemplate(owner.cookie, "humanic-expert");
    const row = await db.meetingSession.create({
      data: {
        spaceId: owner.spaceId,
        userId: owner.userId,
        botId: bot.id,
        provider: "emulator",
        platform: "google_meet",
        status: "ready",
        meetingUrl: "https://meet.example/private",
        transcript: JSON.stringify(TURNS),
        closedAt: new Date(),
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    return row.id;
  }

  async function materials(spaceId: string, after?: string): Promise<Materials> {
    const query = new URLSearchParams({ space_id: spaceId, ...(after ? { after } : {}) });
    const response = await app.request(`/api/v1/service/materials?${query}`, {
      headers: { authorization: `Bearer ${secret}` },
    });
    expect(response.status).toBe(200);
    return (await response.json()) as Materials;
  }

  async function rpc<T>(cookie: string, proc: string, body: unknown = {}): Promise<T> {
    const response = await raw(cookie, proc, body);
    const text = await response.text();
    if (response.status >= 400) throw new Error(`${proc} ${response.status}: ${text}`);
    return (JSON.parse(text) as { json: T }).json;
  }

  async function raw(cookie: string, proc: string, body: unknown) {
    return app.request(`/rpc/${proc}`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie, origin: "http://127.0.0.1:5173" },
      body: JSON.stringify({ json: body }),
    });
  }
});
