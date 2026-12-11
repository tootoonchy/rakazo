// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import {
  composioPostActions,
  composioPostNetworks,
} from "../providers/integration/composio/composio-batch.js";

/** Connector actions that publish a post, with the network each posts to, for counting posts. */
export const POST_ACTIONS: readonly { action: string; network: string }[] = composioPostActions;

/** The network of each post one recorded call makes, from its kind and request. */
export const postNetworks: (kind: string, request: unknown) => string[] = composioPostNetworks;
