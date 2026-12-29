// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { randomUUID } from "node:crypto";
import { createAuth, createServiceSignInToken, SERVICE_SIGN_IN_PATH } from "@rakazo/auth";
import { asSystem, createDb, createOrganizationWithDefaultSpace } from "@rakazo/db";
import { expect, it } from "vitest";

const databaseUrl = process.env.VERIFY_DATABASE === "1" ? process.env.DATABASE_URL : undefined;

it.skipIf(!databaseUrl)(
  "gives one session for a sign-in link opened many times at once",
  async () => {
    const { prisma, pool } = createDb(databaseUrl!);
    const system = asSystem(prisma);
    const id = `sign-in-${randomUUID()}`;
    const origin = "http://127.0.0.1:5173";
    const secret = "test-service-secret-0123456789abcdef";
    const auth = createAuth(prisma, {
      secret: "sign-in-test-secret-with-over-32-characters",
      baseURL: origin,
      webOrigin: origin,
      signupsEnabled: "false",
      signupAllowlist: "",
      serviceSignInSecret: secret,
    });
    try {
      await system.user.create({
        data: { id, name: "Owner", email: `${id}@example.test`, emailVerified: true },
      });
      await createOrganizationWithDefaultSpace(system, {
        userId: id,
        orgId: id,
        name: "Kettle",
        slug: `project-${id}`,
      });
      const token = createServiceSignInToken(secret, id);
      const url = `${origin}/api/auth${SERVICE_SIGN_IN_PATH}?token=${encodeURIComponent(token)}`;
      const open = async () => (await auth.handler(new Request(url))).headers.get("location");
      const landed = await Promise.all(Array.from({ length: 8 }, open));
      expect(landed.filter((location) => location === `${origin}/sign-in`)).toHaveLength(7);
      expect(await system.session.count({ where: { userId: id } })).toBe(1);
    } finally {
      await system.organization.deleteMany({ where: { id } });
      await system.user.deleteMany({ where: { id } });
      await prisma.$disconnect();
      await pool.end();
    }
  },
);
