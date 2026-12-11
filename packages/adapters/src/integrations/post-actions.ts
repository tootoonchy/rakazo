// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { CATALOG_APPROVAL_TOOL } from "@rakazo/contracts";
import {
  boundDirectApprovalDetails,
  catalogApprovalDetails,
  catalogApprovalInnerArgs,
} from "../approvals/approval-effect.js";
import {
  composioPostActions,
  composioPostNetworks,
} from "../providers/integration/composio/composio-batch.js";

/** Connector actions that publish a post, with the network each posts to, for counting posts. */
export const POST_ACTIONS: readonly { action: string; network: string }[] = composioPostActions;

/**
 * The network of each post one recorded call makes, from its kind and request. A call made through
 * the catalog or a bound connection keeps its arguments inside an approval envelope.
 */
export function postNetworks(kind: string, request: unknown): string[] {
  const catalog = catalogApprovalDetails(request, CATALOG_APPROVAL_TOOL);
  const args = catalog
    ? catalogApprovalInnerArgs(catalog)
    : (boundDirectApprovalDetails(request, CATALOG_APPROVAL_TOOL)?.args ?? request);
  return composioPostNetworks(kind, args);
}
