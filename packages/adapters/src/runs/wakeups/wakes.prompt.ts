export function purchaseWakePrompt(purchaseId: string, status: string): string {
  return `Purchase ${purchaseId} is ${status}. Use purchase_status to continue.`;
}

export function mediaVideoWakePrompt(jobId: string, completed: boolean): string {
  return completed
    ? `Video job ${jobId} finished and is attached to the chat.`
    : `Video job ${jobId} failed. Do not resubmit unless the user asks.`;
}

export function cloudAgentWakePrompt(agentId: string, status: string): string {
  return `Cloud agent ${agentId} is ${status}. Use cloud_agent_status to inspect its result.`;
}

/** Appended to a cloud agent's task when the bot asks it to open a pull request. */
export const CLOUD_AGENT_OPEN_PR = "When you finish, open a pull request with your changes.";

export function phoneCallWakePrompt(callId: string, toLabel: string, reason: string): string {
  return `Your phone call ${callId} to ${toLabel} ended (${reason}). Read it with read_phone_call, then tell the user the outcome and any next steps.`;
}

/** Modified by Agental: starts a bot on a board record it was given (see `board-records.ts`). */
export function boardRecordWakePrompt(input: {
  collectionId: string;
  recordId: string;
  ref: string;
}): string {
  return `Work on ${input.ref ? `ticket ${input.ref}` : "the ticket"}: record ${input.recordId} in the Board collection ${input.collectionId}. Read it with collections. Save progress with save_collection: update its status, and add each note to the end of its comments, keeping what is there, as "[YYYY-MM-DD HH:MM] your name: note" in UTC with a blank line between notes. Use ask or approval cards when user input is needed.`;
}
