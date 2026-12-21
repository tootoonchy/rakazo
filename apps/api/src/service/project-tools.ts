// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import type { PrismaClient } from "@rakazo/db";

/** The slug of the MCP server that connects a project's Space to its hub's tools (tasks, decisions, Canvas). */
export const PROJECT_TOOLS_SLUG = "project";

/**
 * Lets a bot use its Space's project tools, when the Space was made for a project and has them.
 * The approval setting of the server's owner still decides whether a call needs asking first.
 */
export async function linkProjectTools(prisma: PrismaClient, spaceId: string, botId: string) {
  const server = await prisma.mcpServer.findFirst({
    where: { spaceId, slug: PROJECT_TOOLS_SLUG, userId: { not: null } },
    orderBy: { createdAt: "asc" },
    select: { id: true, userId: true },
  });
  if (!server?.userId) return false;
  await prisma.botMcpServer.upsert({
    where: { botId_serverId_userId: { botId, serverId: server.id, userId: server.userId } },
    create: { spaceId, userId: server.userId, botId, serverId: server.id },
    update: {},
  });
  return true;
}
