// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { oc } from "@orpc/contract";
import { z } from "zod";

const meetingId = z.string().min(1).max(128);

/** A piece of a meeting its owner said Humanic may use, word for word. */
const ApprovedExcerptSchema = z.object({
  id: z.string(),
  /** Its place in the transcript. */
  turn: z.number().int().nonnegative(),
  speaker: z.string(),
  text: z.string(),
});
export type ApprovedExcerpt = z.infer<typeof ApprovedExcerptSchema>;

export const MAX_EXCERPT_LENGTH = 4000;

export const approvedExcerptsRpc = {
  approvedExcerpts: {
    list: oc.input(z.object({ meetingId })).output(z.array(ApprovedExcerptSchema)),
    approve: oc
      .input(
        z.object({
          meetingId,
          turn: z.number().int().nonnegative(),
          /** All of the turn or one unbroken part of it. */
          text: z.string().trim().min(1).max(MAX_EXCERPT_LENGTH),
        }),
      )
      .output(z.void()),
    withdraw: oc.input(z.object({ id: z.string().min(1).max(128) })).output(z.void()),
  },
};
