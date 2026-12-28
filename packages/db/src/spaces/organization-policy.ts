import type { OrganizationPolicy } from "@rakazo/contracts";
import { recordAuditEventInTransaction } from "../account/audit-events.js";
import type { PrismaClient } from "../database/client.js";
import { cachedRead } from "../database/read-cache.js";
import { lockOrganizationMembers, requireOrganizationManager } from "./organization-members.js";

export const organizationPolicySelect = {
  allowGuests: true,
  allowPersonalMcp: true,
  allowCustomApis: true,
  allowPersonalPlugins: true,
  allowPersonalModels: true,
  allowNeverAsk: true,
  allowPermanentApprovals: true,
} as const satisfies Record<keyof OrganizationPolicy, true>;

export type OrganizationDb = Pick<PrismaClient, "space"> &
  Partial<Pick<PrismaClient, "$queryRaw" | "$connect">>;

type SpaceOrganization = OrganizationPolicy & { id: string; metadata: string | null };

/**
 * The organization a Space belongs to: its policy, and the text the project context is read from.
 * Modified by Agental: one read serves both, so a turn does not query the same row twice.
 */
export async function organizationForSpace(
  db: OrganizationDb,
  spaceId: string,
): Promise<SpaceOrganization> {
  return cachedRead(db, `organizationForSpace:${spaceId}`, async () => {
    if (typeof db.$queryRaw === "function" && typeof db.$connect === "function") {
      const rows = await db.$queryRaw<SpaceOrganization[]>`
        SELECT
          o.id,
          o.metadata,
          o."allowGuests",
          o."allowPersonalMcp",
          o."allowCustomApis",
          o."allowPersonalPlugins",
          o."allowPersonalModels",
          o."allowNeverAsk",
          o."allowPermanentApprovals"
        FROM spaces s
        JOIN organization o ON o.id = s."organizationId"
        WHERE s.id = ${spaceId}
        LIMIT 1
      `;
      if (rows[0]) return rows[0];
    }
    const { organization } = await db.space.findUniqueOrThrow({
      where: { id: spaceId },
      select: {
        organization: { select: { ...organizationPolicySelect, id: true, metadata: true } },
      },
    });
    return organization;
  });
}

export async function organizationPolicyForSpace(
  db: OrganizationDb,
  spaceId: string,
): Promise<OrganizationPolicy> {
  const { id: _id, metadata: _metadata, ...policy } = await organizationForSpace(db, spaceId);
  return policy;
}

export async function setOrganizationPolicy(
  prisma: PrismaClient,
  input: {
    userId: string;
    organizationId: string;
    key: keyof OrganizationPolicy;
    allowed: boolean;
  },
) {
  const { organizationId, userId, key, allowed } = input;
  return prisma.$transaction(async (tx) => {
    await lockOrganizationMembers(tx, organizationId);
    await requireOrganizationManager(tx, organizationId, userId);
    const changed = await tx.organization.updateMany({
      where: { id: organizationId, [key]: !allowed },
      data: { [key]: allowed },
    });
    if (!changed.count) return false;
    await recordAuditEventInTransaction(tx, {
      action: "organization.policy.changed",
      actor: { type: "user", id: userId },
      organizationId,
      target: { type: "organization", id: organizationId },
      metadata: { key, allowed },
    });
    return true;
  });
}
