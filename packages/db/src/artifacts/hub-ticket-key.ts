// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).

const PREFIX = "hub_ticket:";

/** The record key that ties a ticket to the id the project hub knows it by. */
export const hubTicketKey = (externalId: string) => ({
  kind: "source" as const,
  value: `${PREFIX}${externalId}`,
});

/**
 * The "source" keys only the server writes, so a save neither adds nor removes them: the hub's, and
 * the one that says an old board's ticket was copied, without which it would be copied again.
 */
export const SERVER_KEY_PREFIXES = [PREFIX, "board_ticket:"];
export const isServerKey = (key: { kind: string; value: string }) =>
  key.kind === "source" && SERVER_KEY_PREFIXES.some((prefix) => key.value.startsWith(prefix));
