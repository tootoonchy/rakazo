// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).

const PREFIX = "hub_ticket:";

/** The record key that ties a ticket to the id the project hub knows it by. */
export const hubTicketKey = (externalId: string) => ({
  kind: "source" as const,
  value: `${PREFIX}${externalId}`,
});

/** Whether a key is the hub's, which only the server writes: a save neither adds nor removes it. */
export const isHubTicketKey = (key: { kind: string; value: string }) =>
  key.kind === "source" && key.value.startsWith(PREFIX);
