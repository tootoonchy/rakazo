import type { ConnectorTool, OutgoingDraftDescriptor, ToolBatch } from "@rakazo/adapter-kit";

export const COMPOSIO_MULTI_EXECUTE_TOOL = "COMPOSIO_MULTI_EXECUTE_TOOL";
const outgoingDrafts: Readonly<Record<string, OutgoingDraftDescriptor>> = {
  GMAIL_SEND_EMAIL: {
    kind: "email",
    source: "Gmail",
    keys: { to: "recipient_email", cc: "cc", bcc: "bcc", subject: "subject", body: "body" },
    defaults: { user_id: "me", is_html: false },
    preservedKeys: ["thread_id"],
    recipientAlias: "to",
    singleRecipient: true,
  },
  OUTLOOK_SEND_EMAIL: {
    kind: "email",
    source: "Outlook",
    keys: { to: "to_email", cc: "cc", bcc: "bcc", subject: "subject", body: "body" },
    defaults: { user_id: "me", is_html: false, attachments: [] },
    recipientAlias: "to",
    singleRecipient: true,
  },
  SLACK_SEND_MESSAGE: {
    kind: "message",
    source: "Slack",
    keys: { to: "channel", body: "text" },
    preservedKeys: ["thread_ts"],
  },
  TWITTER_CREATION_OF_A_POST: {
    kind: "post",
    source: "X",
    keys: { body: "text", replyTo: "reply_in_reply_to_tweet_id" },
    postLink: "https://x.com/i/web/status/",
  },
};

/** Modified by Agental: the actions that publish a post, and the network each posts to. */
export const composioPostActions = Object.entries(outgoingDrafts).flatMap(([action, draft]) =>
  draft.kind === "post" ? [{ action, network: draft.source }] : [],
);

/**
 * Modified by Agental: the network of each post one call makes, read from its request. A batch
 * names one action per item, so two posts in one batch count twice.
 */
export function composioPostNetworks(kind: string, request: unknown): string[] {
  const network = (action: unknown) =>
    composioPostActions.find((post) => post.action === action)?.network;
  if (kind.endsWith(COMPOSIO_MULTI_EXECUTE_TOOL)) {
    const items = (request as Record<string, unknown> | null)?.[COMPOSIO_BATCH.items];
    if (!Array.isArray(items)) return [];
    return items.flatMap((item) => {
      const found =
        item && typeof item === "object"
          ? network((item as Record<string, unknown>)[COMPOSIO_BATCH.action])
          : undefined;
      return found ? [found] : [];
    });
  }
  const post = composioPostActions.find((entry) => kind.endsWith(entry.action));
  return post ? [post.network] : [];
}

const COMPOSIO_BATCH: ToolBatch = {
  items: "tools",
  action: "tool_slug",
  arguments: "arguments",
};

export function composioOutgoingDraft(toolName: string): OutgoingDraftDescriptor | undefined {
  return Object.hasOwn(outgoingDrafts, toolName) ? outgoingDrafts[toolName] : undefined;
}

/**
 * Composio runs every action through one batch tool, naming each in `tools[].tool_slug`, whether
 * its tools come from a Composio session or a Composio MCP server.
 */
export function composioToolBatch(toolName: string): ToolBatch | undefined {
  return toolName === COMPOSIO_MULTI_EXECUTE_TOOL ? COMPOSIO_BATCH : undefined;
}

export function composioSessionToolBatch(toolName: string): ToolBatch | undefined {
  const batch = composioToolBatch(toolName);
  return batch && { ...batch, outgoingDrafts };
}

export function composioMcpToolFields(
  name: string,
  endpoint: string | null | undefined,
): Pick<ConnectorTool, "batch" | "outgoingDraft"> {
  const url = endpoint && URL.canParse(endpoint) ? new URL(endpoint) : undefined;
  const knownEndpoint =
    (url?.origin === "https://connect.composio.dev" && url.pathname === "/mcp") ||
    (url?.origin === "https://app.composio.dev" &&
      /^\/tool_router\/v3\/trs_[a-zA-Z0-9_-]+\/mcp$/.test(url.pathname));
  return knownEndpoint
    ? { batch: composioSessionToolBatch(name), outgoingDraft: composioOutgoingDraft(name) }
    : { batch: composioToolBatch(name) };
}
